import Foundation

/// Errores que la interfaz sabe explicar. Los textos del servidor ya vienen en
/// español y orientados a la persona, así que se muestran tal cual.
enum BardoError: LocalizedError {
    case offline
    case sessionEnded
    case cancelled
    /// Respuesta de error del servidor. `detail` lleva lo que no es texto:
    /// cuánto esperar antes de reintentar y el JSON completo (por ejemplo, el
    /// documento actual en un 409 «conflict»).
    case server(status: Int, code: String, message: String, detail: ServerErrorDetail? = nil)
    case unexpected

    var errorDescription: String? {
        switch self {
        case .offline:
            "No pudimos conectar con Bardo. Revisa tu conexión e inténtalo de nuevo."
        case .sessionEnded:
            "Tu sesión terminó. Vuelve a iniciar sesión con Discord."
        case .cancelled:
            "Cancelaste el inicio de sesión."
        case .server(_, _, let message, _):
            message
        case .unexpected:
            "Algo salió mal en Bardo. Inténtalo de nuevo."
        }
    }

    /// Código del servidor («conflict», «channel_forbidden»…).
    var code: String? {
        if case .server(_, let code, _, _) = self { return code }
        return nil
    }

    /// Estado HTTP de una respuesta de error.
    var status: Int? {
        if case .server(let status, _, _, _) = self { return status }
        return nil
    }

    /// Texto del servidor, ya pensado para la persona.
    var message: String? {
        if case .server(_, _, let message, _) = self { return message }
        return nil
    }

    /// Segundos que pide esperar el servidor (cabecera Retry-After o `retryAfterMs`).
    var retryAfter: TimeInterval? {
        if case .server(_, _, _, let detail) = self { return detail?.retryAfter }
        return nil
    }

    /// JSON completo de la respuesta de error.
    var payload: Data? {
        if case .server(_, _, _, let detail) = self { return detail?.payload }
        return nil
    }

    /// Lee un campo del JSON de error, como `document` en un 409 de Documentos.
    func payloadValue<T: Decodable>(_ key: String, as type: T.Type = T.self) -> T? {
        guard let payload,
              let object = try? JSONSerialization.jsonObject(with: payload) as? [String: Any],
              let value = object[key], !(value is NSNull),
              let data = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed]) else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }
}

extension BardoError: Equatable {
    /// Dos errores del servidor son iguales si tienen el mismo estado, código y
    /// texto: el detalle (espera y JSON) es información adicional.
    static func == (lhs: BardoError, rhs: BardoError) -> Bool {
        switch (lhs, rhs) {
        case (.offline, .offline), (.sessionEnded, .sessionEnded), (.cancelled, .cancelled), (.unexpected, .unexpected):
            true
        case let (.server(s1, c1, m1, _), .server(s2, c2, m2, _)):
            s1 == s2 && c1 == c2 && m1 == m2
        default:
            false
        }
    }
}

/// Lo que acompaña a un error del servidor además del texto.
struct ServerErrorDetail: Hashable, Sendable {
    /// Segundos que pide esperar el servidor antes de reintentar.
    var retryAfter: TimeInterval?
    /// Cuerpo JSON tal como llegó.
    var payload: Data?
}

extension Error {
    /// Cualquier error como uno que la interfaz sabe explicar.
    var asBardoError: BardoError { (self as? BardoError) ?? .unexpected }
}

/// Cuerpo de error de la API de Bardo: {error, message, retryAfterMs}.
struct ServerErrorBody: Decodable {
    let error: String?
    let message: String?
    let error_description: String?
    var retryAfterMs: Double? = nil
}

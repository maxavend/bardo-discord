import Foundation

/// Reglas comunes de HTTP: cómo se lee una respuesta, cómo se arma un error del
/// servidor y qué fallas de red cuentan como «sin conexión».
enum BardoHTTP {
    /// Decodifica una respuesta 2xx o lanza el error del servidor con su texto.
    static func decode<T: Decodable>(_ data: Data, _ response: HTTPURLResponse) throws -> T {
        try check(data, response)
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw BardoError.unexpected
        }
    }

    /// Deja pasar una respuesta 2xx; si no, lanza el error del servidor.
    static func check(_ data: Data, _ response: HTTPURLResponse) throws {
        guard (200..<300).contains(response.statusCode) else {
            throw failure(data, response)
        }
    }

    /// Error del servidor a partir de su cuerpo {error, message, retryAfterMs}
    /// y de la cabecera Retry-After.
    static func failure(_ data: Data, _ response: HTTPURLResponse) -> BardoError {
        let body = try? JSONDecoder().decode(ServerErrorBody.self, from: data)
        let retryAfter = retryAfter(header: response.value(forHTTPHeaderField: "Retry-After"))
            ?? body?.retryAfterMs.map { max(0, $0 / 1000) }
        let isJSON = (try? JSONSerialization.jsonObject(with: data)) != nil
        return .server(
            status: response.statusCode,
            code: body?.error ?? "http_\(response.statusCode)",
            message: body?.message ?? body?.error_description ?? BardoError.unexpected.errorDescription!,
            detail: ServerErrorDetail(retryAfter: retryAfter, payload: isJSON ? data : nil)
        )
    }

    /// Retry-After en segundos o como fecha HTTP.
    static func retryAfter(header: String?, now: Date = .now) -> TimeInterval? {
        guard let raw = header?.trimmingCharacters(in: .whitespaces), !raw.isEmpty else { return nil }
        if let seconds = TimeInterval(raw) { return max(0, seconds) }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "GMT")
        formatter.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        guard let date = formatter.date(from: raw) else { return nil }
        return max(0, date.timeIntervalSince(now))
    }

    /// Fallas de red que significan «sin conexión» (y se pueden reintentar).
    static let offlineCodes: Set<URLError.Code> = [
        .notConnectedToInternet, .networkConnectionLost, .timedOut,
        .cannotConnectToHost, .cannotFindHost, .dnsLookupFailed, .dataNotAllowed,
    ]

    /// Un BardoError ya armado pasa tal cual. Las fallas de `offlineCodes` son
    /// `.offline`; el resto del transporte (TLS, cancelaciones…) también se
    /// explica como falta de conexión, como hasta ahora.
    static func transportError(_ error: Error) -> BardoError {
        if let bardo = error as? BardoError { return bardo }
        if let url = error as? URLError, offlineCodes.contains(url.code) { return .offline }
        return .offline
    }
}

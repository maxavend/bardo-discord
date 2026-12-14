import Foundation

/// Cuándo y cuánto esperar antes de repetir una llamada. Solo se reintenta lo
/// pasajero: sin conexión, 429, 503 y otros 5xx. Nunca 400/401/403/404/409/413/422:
/// esos dependen de lo que se envió o de permisos, y repetirlos no cambia nada.
/// (El 401 tiene su propio camino: se pide un token de canal nuevo una vez.)
struct RetryPolicy: Sendable {
    /// Intentos en total, contando el primero.
    var maxAttempts: Int
    var baseDelay: TimeInterval = 1
    var maxDelay: TimeInterval = 30
    /// Si se repite cuando no se sabe si el servidor alcanzó a recibir la
    /// llamada (sin conexión a mitad de camino, 5xx). Un POST que crea algo no
    /// debe repetirse a ciegas: podría quedar duplicado.
    var retriesAmbiguousFailures = true

    /// Llamadas que la persona está esperando: hasta 3 intentos (1 s, 2 s…).
    static let interactive = RetryPolicy(maxAttempts: 3)
    /// Altas (POST): solo se repiten los rechazos claros (429, 503).
    static let interactiveCreate = RetryPolicy(maxAttempts: 3, retriesAmbiguousFailures: false)
    /// Sin reintentos.
    static let none = RetryPolicy(maxAttempts: 1)

    /// Política por defecto según el método: GET, PUT, PATCH y DELETE se pueden repetir.
    static func `default`(for method: String) -> RetryPolicy {
        method.uppercased() == "POST" ? .interactiveCreate : .interactive
    }

    /// Estados que nunca se reintentan.
    static let permanentStatuses: Set<Int> = [400, 401, 403, 404, 409, 413, 422]

    /// Si vale la pena otro intento después de `error` en el intento `attempt` (desde 1).
    func shouldRetry(_ error: BardoError, attempt: Int) -> Bool {
        guard attempt < maxAttempts else { return false }
        switch error {
        case .offline:
            return retriesAmbiguousFailures
        case .server(let status, _, _, _):
            if Self.permanentStatuses.contains(status) { return false }
            if status == 429 || status == 503 { return true }
            return (500...599).contains(status) && retriesAmbiguousFailures
        default:
            return false
        }
    }

    /// Espera antes del intento `attempt + 1`: lo que pida el servidor o, si no,
    /// 1 s, 2 s, 4 s… con un poco de azar, nunca más de `maxDelay`.
    func delay(after error: BardoError, attempt: Int) -> TimeInterval {
        if let requested = error.retryAfter {
            return min(maxDelay, max(0, requested))
        }
        let exponential = baseDelay * pow(2, Double(max(0, attempt - 1)))
        let jittered = exponential * Double.random(in: 1...1.25)
        return min(maxDelay, jittered)
    }

    /// Ejecuta `work` con reintentos. Si la tarea se cancela, deja de intentar.
    func run<T>(_ work: () async throws -> T) async throws -> T {
        var attempt = 1
        while true {
            do {
                return try await work()
            } catch {
                let failure = error.asBardoError
                guard !Task.isCancelled, shouldRetry(failure, attempt: attempt) else { throw error }
                // Cancelada durante la espera: se informa el error real, no la cancelación.
                do {
                    try await Task.sleep(for: .seconds(delay(after: failure, attempt: attempt)))
                } catch {
                    throw failure
                }
                attempt += 1
            }
        }
    }
}

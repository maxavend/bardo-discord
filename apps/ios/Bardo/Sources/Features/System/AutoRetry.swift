import SwiftUI

/// Reintentos automáticos que ve la persona (con cuenta regresiva), para lo
/// pasajero: Discord no responde (503 discord_unavailable), demasiadas
/// solicitudes (429) o el servidor falla un momento. Sin conexión no se cuenta
/// el tiempo: se espera a que vuelva la red.
enum AutoRetry {
    /// Intentos automáticos seguidos antes de dejarlo en manos de la persona.
    static let maxAttempts = 4
    static let minimumDelay: TimeInterval = 2
    static let maximumDelay: TimeInterval = 60

    /// Espera antes del intento automático `attempt` (desde 1), o nil si no corresponde.
    static func delay(for error: BardoError, attempt: Int) -> TimeInterval? {
        guard attempt >= 1, attempt <= maxAttempts, isTransient(error) else { return nil }
        let requested = error.retryAfter ?? (minimumDelay * pow(2, Double(attempt - 1)))
        return min(maximumDelay, max(minimumDelay, requested))
    }

    static func isTransient(_ error: BardoError) -> Bool {
        guard let status = error.status else { return false }
        return status == 429 || status == 502 || status == 503 || status == 504
    }

    /// Error de red: hay que esperar a que vuelva la conexión.
    static func waitsForNetwork(_ error: BardoError) -> Bool {
        error == .offline
    }
}

/// «Volviendo a intentar en 12 s…», que se actualiza cada segundo.
struct RetryCountdown: View {
    let until: Date

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let seconds = max(0, Int(until.timeIntervalSince(context.date).rounded(.up)))
            Text(seconds > 0 ? "Volviendo a intentar en \(seconds) s…" : "Volviendo a intentar…")
                .monospacedDigit()
                .contentTransition(.numericText(countsDown: true))
        }
        .font(.footnote)
        .foregroundStyle(.secondary)
        .accessibilityAddTraits(.updatesFrequently)
    }
}

/// Línea de estado de la conexión: sin red se muestra lo último guardado.
struct OfflineStatusLine: View {
    var detail: String = "Mostrando lo último guardado"

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "wifi.slash")
                .accessibilityHidden(true)
            Text("Sin conexión")
                .fontWeight(.semibold)
            Text("· \(detail)")
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
        .font(.footnote)
        .padding(.horizontal, 16)
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Sin conexión. \(detail).")
    }
}

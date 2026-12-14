import ActivityKit
import AppIntents
import Foundation

/// Actividad en vivo de una grabación de voz (pantalla bloqueada y Dynamic
/// Island). Se compila en la app y en la extensión de widgets: la app la
/// inicia y actualiza; la extensión la dibuja con botones de pausa y detener.
nonisolated struct RecordingActivityAttributes: ActivityAttributes, Sendable {
    struct ContentState: Codable, Hashable, Sendable {
        /// Inicio efectivo de la grabación, descontando las pausas, para `Text(timerInterval:)`.
        var startDate: Date
        var isPaused: Bool
        /// Duración grabada al pausar.
        var elapsedWhenPaused: TimeInterval?
        /// Nivel del micrófono entre 0 y 1.
        var level: Double
    }

    var noteID: String
    /// Nombre de la nota («Nota de voz»).
    var name: String
    /// «Micrófono», «AirPods Pro»…
    var sourcesLabel: String = "Micrófono"
}

// MARK: Órdenes desde fuera de la app

/// Puente entre las App Intents (Siri, Atajos, botón de Acción, Centro de
/// control y los botones de la actividad en vivo) y la grabadora de la app.
/// La app registra `handler` al arrancar; lo que llegue antes queda en espera.
@MainActor
final class VoiceRecordingCommands {
    static let shared = VoiceRecordingCommands()

    enum Command: Sendable, Equatable {
        case start
        case togglePause
        case stop
    }

    var handler: ((Command) -> Void)? {
        didSet { flush() }
    }

    private var pending: [Command] = []

    func send(_ command: Command) {
        if let handler {
            handler(command)
        } else {
            pending.append(command)
        }
    }

    /// Deja la orden en espera aunque haya quien la atienda (por ejemplo, sin sesión abierta).
    func enqueue(_ command: Command) {
        if !pending.contains(command) { pending.append(command) }
    }

    /// Lo que quedó en espera (por ejemplo, hasta que se abre la sesión).
    func takePending() -> [Command] {
        defer { pending = [] }
        return pending
    }

    private func flush() {
        guard let handler, !pending.isEmpty else { return }
        let queued = pending
        pending = []
        queued.forEach(handler)
    }
}

/// «Grabar nota de voz»: abre Bardo y empieza a grabar enseguida. Sirve para
/// Siri, Atajos, el botón de Acción y el control del Centro de control.
nonisolated struct StartVoiceRecordingIntent: AudioRecordingIntent {
    static var title: LocalizedStringResource { "Grabar nota de voz" }
    static var description: IntentDescription { IntentDescription("Empieza a grabar una nota de voz en Bardo. El audio queda en este dispositivo.") }
    static var supportedModes: IntentModes { .foreground(.immediate) }

    init() {}

    func perform() async throws -> some IntentResult {
        await VoiceRecordingCommands.shared.send(.start)
        return .result()
    }
}

/// Botón de la actividad en vivo: pausa o reanuda sin abrir la app.
nonisolated struct ToggleVoiceRecordingPauseIntent: LiveActivityIntent {
    static var title: LocalizedStringResource { "Pausar o reanudar la grabación" }
    static var isDiscoverable: Bool { false }

    init() {}

    func perform() async throws -> some IntentResult {
        await VoiceRecordingCommands.shared.send(.togglePause)
        return .result()
    }
}

/// Botón de la actividad en vivo: detiene y abre Bardo para revisar la grabación.
nonisolated struct StopVoiceRecordingIntent: LiveActivityIntent {
    static var title: LocalizedStringResource { "Detener la grabación" }
    static var isDiscoverable: Bool { false }
    static var supportedModes: IntentModes { .foreground(.immediate) }

    init() {}

    func perform() async throws -> some IntentResult {
        await VoiceRecordingCommands.shared.send(.stop)
        return .result()
    }
}

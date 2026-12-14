import ActivityKit
import Foundation

/// Actividad en vivo de una reunión en curso (pantalla bloqueada y Dynamic
/// Island). Se compila en la app y en la extensión de widgets: la app la
/// inicia y actualiza en cada transición; la extensión solo la dibuja. El reloj
/// corre solo en el sistema (`Text(timerInterval:)`), sin actualizar cada segundo.
nonisolated struct MeetingActivityAttributes: ActivityAttributes, Sendable {
    /// Lo que cambia mientras la reunión avanza.
    struct ContentState: Codable, Hashable, Sendable {
        /// Bloque de la agenda en curso («Revisión de diseño»), o nil en un descanso o antes de empezar.
        var blockTitle: String?
        /// Tema en curso dentro del bloque.
        var pointTitle: String?
        /// running | paused | completed (como `MeetingLiveState.status`).
        var phase: String
        /// Fin previsto del bloque actual (con sus extensiones), para `Text(timerInterval:)`.
        var endDate: Date?
        /// Segundos que quedaban al pausar (con la reunión en pausa no corre el reloj).
        var remainingWhenPaused: TimeInterval?
        var isBreak: Bool = false
        /// Inicio efectivo del bloque (sin pausas): el reloj de «Sin límite».
        var blockStartDate: Date? = nil
        /// Segundos del bloque al pausar.
        var elapsedWhenPaused: TimeInterval? = nil
        /// El bloque sigue sin límite de tiempo.
        var isUnlimited: Bool = false
        /// Grabando el audio del tema desde (punto rojo en la isla).
        var recordingSince: Date? = nil
        var isRecordingPaused: Bool = false
        /// Temas tratados o saltados sobre el total (0…1).
        var progress: Double? = nil
        /// Resumen final («Duró 52 min · 3 acuerdos») al terminar.
        var summary: String? = nil

        var isPaused: Bool { phase == "paused" }
        var isCompleted: Bool { phase == "completed" }
        var isRecording: Bool { recordingSince != nil }
    }

    /// Lo que no cambia: de qué reunión se trata.
    var meetingID: String
    var title: String
    /// «#diseño · Estudio Norte».
    var channelLabel: String
}

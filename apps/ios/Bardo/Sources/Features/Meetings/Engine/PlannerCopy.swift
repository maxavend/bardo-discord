import Foundation

/// Port de activity-app/src/planner/copy-tokens.js: el vocabulario de
/// Reuniones (reunión, bloque, tema, acuerdo) y sus etiquetas.
nonisolated enum PlannerCopy {
    static let startMeeting = "Iniciar reunión"
    static let needsBlock = "Agrega al menos un bloque"
    static let breakTitle = "Descanso"
    static let facilitatorLabel = "Facilita"

    static func pluralize(_ count: Int, _ singular: String, _ plural: String) -> String {
        let number = abs(count)
        return "\(number) \(number == 1 ? singular : plural)"
    }

    static func minutesLabel(_ minutes: Int) -> String { pluralize(minutes, "minuto", "minutos") }
    static func blocksCountLabel(_ count: Int) -> String { pluralize(count, "bloque", "bloques") }
    static func topicsCountLabel(_ count: Int) -> String { pluralize(count, "tema", "temas") }
    static func participantsCountLabel(_ count: Int) -> String { pluralize(count, "participante", "participantes") }
    static func recordingsCountLabel(_ count: Int) -> String { pluralize(count, "grabación", "grabaciones") }
    static func agreementsCountLabel(_ count: Int) -> String { pluralize(count, "acuerdo", "acuerdos") }

    /// «Facilita Ana» / «Facilitan Ana, Bruno»; vacío sin personas.
    static func facilitatorsText(_ host: String?, separator: String = " ") -> String {
        let names = (host ?? "").split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        guard !names.isEmpty else { return "" }
        return "\(names.count > 1 ? "Facilitan" : "Facilita")\(separator)\(names.joined(separator: ", "))"
    }

    /// Estado en vivo → etiqueta.
    static func liveStatusLabel(_ status: String?) -> String {
        switch status {
        case "running": "En curso"
        case "paused": "En pausa"
        case "interrupted": "Interrumpida"
        case "completed": "Terminada"
        default: "Programada"
        }
    }

    /// Estado de la reunión guardada → etiqueta.
    static func eventStatusLabel(_ status: String?) -> String {
        switch status {
        case "completed", "finished": "Terminada"
        case "in_progress", "live": "En curso"
        default: "Programada"
        }
    }

    /// «45 min», «1 h», «1 h 30 min».
    static func formatMeetingDuration(_ minutes: Double) -> String {
        let total = max(0, Int(PlannerClock.jsRound(minutes.isFinite ? minutes : 0)))
        let hours = total / 60, rest = total % 60
        if hours == 0 { return "\(rest) min" }
        return rest > 0 ? "\(hours) h \(rest) min" : "\(hours) h"
    }

    /// «empieza en 12 min», «empieza ahora», «debía empezar hace 8 min».
    static func upcomingStartLabel(_ minutesUntilStart: Int) -> String {
        if minutesUntilStart > 1 { return "empieza en \(minutesUntilStart) min" }
        if minutesUntilStart >= -1 { return "empieza ahora" }
        return "debía empezar hace \(abs(minutesUntilStart)) min"
    }
}

import Foundation

/// Port de activity-app/src/planner/time-engine.js: duraciones, descansos,
/// agenda calculada y horario planificado. Funciones puras.
nonisolated enum TimeEngine {
    // MARK: Duraciones

    /// parseSmartDuration: «3h», «1h 30m», «45m», «1.5h», «90» → minutos.
    static func parseSmartDuration(_ input: PlannerJSON?) -> Int? {
        switch input {
        case nil, .null?:
            return nil
        case .number(let value)?:
            return value.isFinite && value > 0 ? Int(PlannerClock.jsRound(value)) : nil
        case .string(let text)?:
            return parseSmartDuration(text)
        case .bool(let value)?:
            return parseSmartDuration(value ? "true" : "false")
        default:
            return nil
        }
    }

    static func parseSmartDuration(_ input: String) -> Int? {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !text.isEmpty else { return nil }
        if let match = text.wholeMatch(of: #/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hora|horas)\s*(?:y\s*)?(\d+)?\s*(?:m|min|mins|minuto|minutos)?/#) {
            let hours = Double(match.1) ?? 0
            let minutes = match.2.flatMap { Double($0) } ?? 0
            return Int(PlannerClock.jsRound(hours * 60 + minutes))
        }
        if let match = text.wholeMatch(of: #/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hora|horas)/#) {
            return Int(PlannerClock.jsRound((Double(match.1) ?? 0) * 60))
        }
        if let match = text.wholeMatch(of: #/(\d+)\s*(?:m|min|mins|minuto|minutos)?/#) {
            return Int(match.1)
        }
        // parseFloat: el número del principio, si lo hay.
        if let match = text.prefixMatch(of: #/[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/#),
           let value = Double(match.0), value.isFinite, value > 0 {
            return Int(PlannerClock.jsRound(value))
        }
        return nil
    }

    /// formatSmartDuration: «45 min», «2 horas (120 min)», «1h 30m (90 min)».
    static func formatSmartDuration(_ minutes: Double) -> String {
        guard minutes > 0 else { return "0 min" }
        let m = Int(PlannerClock.jsRound(minutes))
        if m < 60 { return "\(m) min" }
        let hours = m / 60, rest = m % 60
        if rest == 0 { return "\(hours) \(hours == 1 ? "hora" : "horas") (\(m) min)" }
        return "\(hours)h \(rest)m (\(m) min)"
    }

    /// formatShortDuration: «45m», «2h», «1h 30m».
    static func formatShortDuration(_ minutes: Double) -> String {
        guard minutes > 0 else { return "0m" }
        let m = Int(PlannerClock.jsRound(minutes))
        if m < 60 { return "\(m)m" }
        let hours = m / 60, rest = m % 60
        return rest == 0 ? "\(hours)h" : "\(hours)h \(rest)m"
    }

    /// clockToMinutes: «10:30» → 630 (vacío: «17:45», como la web).
    static func clockToMinutes(_ value: String?) -> Int {
        var raw = (value ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if raw.isEmpty { raw = "17:45" }
        let parts = raw.split(separator: ":", omittingEmptySubsequences: false).map { Double($0.trimmingCharacters(in: .whitespaces)) }
        let hour = parts.first.flatMap { $0 }.map { $0.isFinite ? $0 : 0 } ?? 0
        let minute = parts.count > 1 ? (parts[1] ?? 0) : 0
        return Int(hour * 60 + minute)
    }

    /// minutesToClock: 1470 → «00:30»; da la vuelta al día.
    static func minutesToClock(_ total: Double) -> String {
        let rounded = Int(PlannerClock.jsRound(total.isFinite ? total : 0))
        let normalized = ((rounded % 1440) + 1440) % 1440
        return String(format: "%02d:%02d", normalized / 60, normalized % 60)
    }

    // MARK: Bloques

    private static let legacyBreakTitles: Set<String> = ["break", "descanso", "pausa"]

    /// Un bloque es descanso solo si lo dice (`type: 'break'`). El título no
    /// convierte un bloque con tipo; la heurística vale solo para bloques
    /// antiguos sin `type`.
    static func isBreakBlock(_ block: MeetingBlock?) -> Bool {
        guard let block else { return false }
        if let type = block.type, !type.isEmpty { return type == "break" }
        if block.isBreak == true { return true }
        let title = (block.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return legacyBreakTitles.contains(title)
    }

    /// Duración «Otra…»: minutos enteros de 1 a 480; si no, nil.
    static let customDurationMaxMinutes = 480
    static func parseCustomDurationMinutes(_ value: String) -> Int? {
        let text = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, text.allSatisfy({ $0.isASCII && $0.isNumber }), let minutes = Int(text) else { return nil }
        return (1...customDurationMaxMinutes).contains(minutes) ? minutes : nil
    }

    static let blockDurationPresets = [5, 10, 15, 20, 25, 30, 45, 60, 90, 120]
    static let breakDurationPresets = [5, 10, 15, 20, 25, 30, 45, 60]

    /// Duración efectiva de un bloque: la guardada o 30 min (10 si es descanso).
    static func effectiveDuration(_ block: MeetingBlock) -> Int {
        let source = (block.raw["durationMinutes"].flatMap { $0.isNull ? nil : $0 }) ?? block.manualDuration
        return parseSmartDuration(source) ?? (isBreakBlock(block) ? 10 : 30)
    }

    /// computePlannerTimes: cada bloque con tipo, duración y campos completos.
    /// Los descansos nunca llevan temas, acuerdos ni personas.
    static func computeBlock(_ block: MeetingBlock) -> MeetingBlock {
        let pause = isBreakBlock(block)
        var computed = block
        computed.raw["durationMinutes"] = .number(Double(effectiveDuration(block)))
        computed.raw["type"] = .string(pause ? "break" : (plannerNonEmpty(block.type) ?? "block"))
        computed.raw["isBreak"] = .bool(pause)
        if pause {
            computed.raw["subpoints"] = .array([])
            computed.raw["decisions"] = .array([])
            computed.raw["leader"] = .string("")
            computed.raw["participants"] = .string("")
            computed.raw["introDesc"] = .string("")
        } else {
            computed.subpoints = (block.subpoints ?? []).map { point in
                var next = point
                if next.title == nil { next.raw["title"] = .string("") }
                if next.presenter == nil { next.raw["presenter"] = .string("") }
                if plannerNonEmpty(next.status) == nil { next.raw["status"] = .string("pending") }
                return next
            }
            if block.raw["decisions"]?.arrayValue == nil { computed.raw["decisions"] = .array([]) }
            if block.leader == nil { computed.raw["leader"] = .string("") }
            if block.participants == nil { computed.raw["participants"] = .string("") }
            if block.introDesc == nil { computed.raw["introDesc"] = .string("") }
        }
        return computed
    }

    static func computePlannerTimes(_ meeting: Meeting) -> Meeting {
        var computed = meeting
        computed.blocks = (meeting.blocks ?? []).map(computeBlock)
        return computed
    }

    /// totalCalculatedDuration de la agenda calculada.
    static func totalCalculatedDuration(_ meeting: Meeting) -> Int {
        (meeting.blocks ?? []).reduce(0) { $0 + effectiveDuration($1) }
    }

    // MARK: Horario

    struct Schedule: Hashable {
        var blocksMinutes: Int
        var targetMinutes: Int
        var plannedMinutes: Int
        var freeMinutes: Int
        var overMinutes: Int
        /// «HH:MM» de término planificado.
        var plannedEnd: String
        /// «HH:MM» estimado con las extensiones en vivo.
        var estimatedEnd: String
    }

    /// getPlannedSchedule: lo reservado (`targetDuration`) y la suma de los
    /// bloques; el término es inicio + máx(reservado, bloques), y en vivo las
    /// extensiones lo empujan.
    static func plannedSchedule(_ meeting: Meeting, live: MeetingLiveState? = nil) -> Schedule {
        let blocksTotal = (meeting.blocks ?? []).reduce(0.0) { total, block in
            let minutes = block.double("durationMinutes") ?? 0
            return total + (minutes.isFinite ? minutes : 0)
        }
        let blocksMinutes = Int(blocksTotal.rounded())
        let rawTarget = meeting.targetDuration ?? 0
        let target = rawTarget > 0 ? Int(PlannerClock.jsRound(rawTarget)) : 0
        let planned = max(target, blocksMinutes)
        let extensions = (live?.blockExtensions ?? [:]).values.reduce(0.0) { $0 + $1.extensionMinutes }
        let estimated = max(Double(target), Double(blocksMinutes) + extensions)
        return Schedule(
            blocksMinutes: blocksMinutes,
            targetMinutes: target,
            plannedMinutes: planned,
            freeMinutes: max(0, target - blocksMinutes),
            overMinutes: target > 0 ? max(0, blocksMinutes - target) : 0,
            plannedEnd: meetingClockAfter(meeting, minutes: Double(planned)),
            estimatedEnd: meetingClockAfter(meeting, minutes: estimated)
        )
    }

    /// Hora de pared tras `minutes` reales, contando un cambio de hora en medio.
    static func meetingClockAfter(_ meeting: Meeting, minutes: Double) -> String {
        if let instant = PlannerClock.parse(meeting.scheduledAt), let zone = MeetingTime.zone(meeting.timeZone) {
            return MeetingTime.civil(instant + minutes * 60_000, zone).startTime
        }
        let start = plannerNonEmpty(meeting.startTime) ?? "10:00"
        return minutesToClock(Double(clockToMinutes(start)) + minutes)
    }

    /// Reunión más larga que se acepta cuando el término es más temprano en el reloj.
    static let maxOvernightMinutes = 12 * 60

    /// durationUntil: minutos entre el inicio y un término elegido. Un término
    /// más temprano se lee como pasar la medianoche solo si da 12 h o menos;
    /// si no, es casi seguro un error de a.m./p.m. y devuelve nil.
    static func durationUntil(startTime: String?, endTime: String, meeting: Meeting) -> Double? {
        if let scheduledAt = meeting.scheduledAt, let timeZone = meeting.timeZone, let start = PlannerClock.parse(scheduledAt) {
            if case .success(let sameDay) = MeetingTime.resolve(date: meeting.date, startTime: endTime, timeZone: timeZone),
               let next = sameDay.instants.compactMap(PlannerClock.parse).first(where: { $0 > start }) {
                return (next - start) / 60_000
            }
            if let startTime, endTime >= startTime { return nil }
            guard let date = meeting.date, let tomorrow = PlannerClock.nextDay(date),
                  case .success(let overnight) = MeetingTime.resolve(date: tomorrow, startTime: endTime, timeZone: timeZone),
                  let end = PlannerClock.parse(overnight.scheduledAt) else { return nil }
            let duration = (end - start) / 60_000
            return duration > 0 && duration <= Double(maxOvernightMinutes) ? duration : nil
        }
        let diff = clockToMinutes(endTime) - clockToMinutes(plannerNonEmpty(startTime) ?? "10:00")
        if diff > 0 { return Double(diff) }
        if diff == 0 { return nil }
        let overnight = diff + 24 * 60
        return overnight <= maxOvernightMinutes ? Double(overnight) : nil
    }

    /// formatSpokenDuration: «45 min», «2 h 45 min», «3 d 4 h».
    static func formatSpokenDuration(_ totalMinutes: Double) -> String {
        let minutes = max(0, Int(PlannerClock.jsRound(totalMinutes.isFinite ? totalMinutes : 0)))
        if minutes < 60 { return "\(minutes) min" }
        if minutes < 1440 {
            let hours = minutes / 60, rest = minutes % 60
            return rest > 0 ? "\(hours) h \(rest) min" : "\(hours) h"
        }
        let days = minutes / 1440, hours = (minutes % 1440) / 60
        return hours > 0 ? "\(days) d \(hours) h" : "\(days) d"
    }

    /// La reunión «quedó abierta»: su tiempo supera con creces lo planificado.
    static func wasMeetingLeftOpen(actualMinutes: Double, plannedMinutes: Double) -> Bool {
        let planned = max(0, plannedMinutes.isFinite ? plannedMinutes : 0)
        return actualMinutes > max(planned * 3, planned + 180, 12 * 60)
    }
}

import Foundation

// Port de src/meeting-time.js (compartido por el Worker y la web). Los campos
// civiles de una reunión (date, startTime) están en la zona de la reunión;
// scheduledAt es el instante UTC que les corresponde.

/// Instantes en milisegundos como la web (Date.now(), Date.parse, toISOString).
nonisolated enum PlannerClock {
    /// `Math.round` de JavaScript: la mitad redondea hacia +∞ (−2.5 → −2).
    static func jsRound(_ value: Double) -> Double { (value + 0.5).rounded(.down) }

    static func ms(_ date: Date) -> Double { (date.timeIntervalSince1970 * 1000).rounded() }
    static func date(_ ms: Double) -> Date { Date(timeIntervalSince1970: ms / 1000) }
    static var nowMs: Double { ms(Date()) }

    private static let utc: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }()

    /// `new Date(ms).toISOString()`: «2026-10-08T13:00:00.000Z».
    static func iso(_ ms: Double) -> String {
        let whole = (ms / 1000).rounded(.down)
        let millis = Int(ms - whole * 1000)
        let parts = utc.dateComponents([.year, .month, .day, .hour, .minute, .second], from: Date(timeIntervalSince1970: whole))
        return String(format: "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ",
                      parts.year ?? 0, parts.month ?? 0, parts.day ?? 0,
                      parts.hour ?? 0, parts.minute ?? 0, parts.second ?? 0, millis)
    }

    /// `Date.parse` de un ISO con zona («…Z» o «…-03:00»), con o sin milisegundos.
    static func parse(_ value: String?) -> Double? {
        guard let value, !value.isEmpty else { return nil }
        let pattern = #/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?)?(Z|[+-]\d{2}:?\d{2})?$/#
        guard let match = value.wholeMatch(of: pattern),
              let year = Int(match.1), let month = Int(match.2), let day = Int(match.3) else { return nil }
        let hour = match.4.flatMap { Int($0) } ?? 0
        let minute = match.5.flatMap { Int($0) } ?? 0
        let second = match.6.flatMap { Int($0) } ?? 0
        var millis = 0.0
        if let fraction = match.7 {
            let digits = String(fraction.prefix(3)).padding(toLength: 3, withPad: "0", startingAt: 0)
            millis = Double(digits) ?? 0
        }
        guard (1...12).contains(month), (1...31).contains(day), hour < 25, minute < 60, second < 61,
              let base = utc.date(from: DateComponents(year: year, month: month, day: day, hour: hour, minute: minute, second: second)) else { return nil }
        var offset = 0.0
        if let zone = match.8, zone != "Z" {
            let sign: Double = zone.hasPrefix("-") ? -1 : 1
            let digits = zone.dropFirst().replacingOccurrences(of: ":", with: "")
            guard digits.count == 4, let hh = Double(digits.prefix(2)), let mm = Double(digits.suffix(2)) else { return nil }
            offset = sign * (hh * 60 + mm) * 60_000
        } else if match.8 == nil, match.4 != nil {
            // Sin zona y con hora: JavaScript la lee en la zona local.
            offset = Double(TimeZone.current.secondsFromGMT(for: base)) * 1000
        }
        return base.timeIntervalSince1970 * 1000 + millis - offset
    }

    /// «YYYY-MM-DD» en UTC (`toISOString().slice(0, 10)`).
    static func utcDay(_ ms: Double) -> String { String(iso(ms).prefix(10)) }

    /// Día civil siguiente de «YYYY-MM-DD».
    static func nextDay(_ day: String) -> String? {
        guard let start = parse(day + "T00:00Z") else { return nil }
        return utcDay(start + 86_400_000)
    }
}

/// Fecha y hora civiles de un instante en una zona.
nonisolated struct CivilTime: Hashable, Sendable {
    /// «YYYY-MM-DD».
    var date: String
    /// «HH:MM».
    var startTime: String
}

/// Resultado de `MeetingTime.resolve`: la zona canónica, el instante elegido y
/// todos los instantes posibles (dos si la hora se repite por un cambio de hora).
nonisolated struct ResolvedMeetingTime: Hashable, Sendable {
    var timeZone: String
    var scheduledAt: String
    var instants: [String]

    var isRepeated: Bool { instants.count > 1 }
}

nonisolated enum MeetingTime {
    static let invalidMessage = "Escribe una fecha válida y una hora en formato HH:MM."
    static let invalidZoneMessage = "Elige una zona horaria válida para la reunión."
    static let foreignInstantMessage = "El instante no corresponde a la fecha, la hora y la zona de esta reunión."

    /// Zona válida («America/Santiago»), o nil (canonicalMeetingZone).
    static func canonicalZone(_ timeZone: String?) -> String? {
        guard let timeZone, !timeZone.isEmpty, timeZone.count <= 64,
              !timeZone.hasPrefix("+"), !timeZone.hasPrefix("-") else { return nil }
        // Intl acepta mayúsculas y minúsculas distintas («america/santiago»).
        let exact = TimeZone(identifier: timeZone)
        let folded = exact == nil
            ? TimeZone.knownTimeZoneIdentifiers.first { $0.caseInsensitiveCompare(timeZone) == .orderedSame }.flatMap(TimeZone.init(identifier:))
            : nil
        guard let zone = exact ?? folded else { return nil }
        // Alias de UTC: la web (Intl) los resuelve a «UTC».
        if ["UTC", "Etc/UTC", "GMT", "Etc/GMT", "Etc/UCT", "UCT", "Zulu"].contains(timeZone) { return "UTC" }
        return legacyLinks[zone.identifier] ?? zone.identifier
    }

    /// Enlaces antiguos que Intl (ICU) reemplaza por su zona canónica; Foundation
    /// los deja tal cual. Los más usados, verificados con Node.
    private static let legacyLinks: [String: String] = [
        "US/Eastern": "America/New_York", "US/Central": "America/Chicago", "US/Mountain": "America/Denver",
        "US/Pacific": "America/Los_Angeles", "US/Alaska": "America/Anchorage", "US/Hawaii": "Pacific/Honolulu",
        "US/Arizona": "America/Phoenix", "America/Argentina/Buenos_Aires": "America/Buenos_Aires",
        "Chile/Continental": "America/Santiago", "Asia/Kolkata": "Asia/Calcutta", "Brazil/East": "America/Sao_Paulo",
        "Mexico/General": "America/Mexico_City", "Canada/Eastern": "America/Toronto", "GB": "Europe/London",
    ]

    static func zone(_ identifier: String?) -> TimeZone? {
        guard let identifier, let canonical = canonicalZone(identifier) else { return nil }
        return TimeZone(identifier: canonical == "UTC" ? "UTC" : canonical)
    }

    /// civilMeetingTime(instant, timeZone).
    static func civil(_ ms: Double, _ timeZone: TimeZone) -> CivilTime {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let parts = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: PlannerClock.date(ms))
        return CivilTime(
            date: String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0),
            startTime: String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
        )
    }

    static func civil(_ ms: Double, zone identifier: String) -> CivilTime? {
        zone(identifier).map { civil(ms, $0) }
    }

    /// resolveMeetingTime(date, startTime, timeZone, preferredInstant): el
    /// instante (o los dos, en una hora repetida) de una fecha y hora civiles.
    /// En un salto de hora no hay ninguno y devuelve el error de la web.
    static func resolve(date: String?, startTime: String?, timeZone: String?, preferred: String? = nil) -> Result<ResolvedMeetingTime, MeetingTimeError> {
        guard let date, let startTime,
              date.wholeMatch(of: #/\d{4}-\d{2}-\d{2}/#) != nil,
              startTime.wholeMatch(of: #/\d{2}:\d{2}/#) != nil else { return .failure(MeetingTimeError(invalidMessage)) }
        let civilText = "\(date)T\(startTime)"
        guard let naive = PlannerClock.parse("\(civilText):00Z"),
              PlannerClock.iso(naive).prefix(16) == civilText else { return .failure(MeetingTimeError(invalidMessage)) }
        guard let canonical = canonicalZone(timeZone), let zone = zone(canonical) else {
            return .failure(MeetingTimeError(invalidZoneMessage))
        }
        // Junto a un cambio de hora los desfases de cada lado difieren: cada
        // candidato se verifica contra el reloj de pared. Un salto no deja
        // ninguno y una hora repetida deja dos.
        var candidates = Set<String>()
        for hours in [-36.0, 0, 36] {
            let sample = naive + hours * 3_600_000
            let wall = civil(sample, zone)
            guard let wallMs = PlannerClock.parse("\(wall.date)T\(wall.startTime):00Z") else { continue }
            let offset = wallMs - sample
            let candidate = naive - offset
            let actual = civil(candidate, zone)
            if actual.date == date && actual.startTime == startTime {
                candidates.insert(PlannerClock.iso(candidate))
            }
        }
        let instants = candidates.sorted()
        guard var scheduledAt = instants.first else {
            return .failure(MeetingTimeError("Las \(startTime) no existen el \(date) en \(canonical) por el cambio de hora. Elige otro horario."))
        }
        if let preferred {
            let shape = #/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})/#
            guard preferred.wholeMatch(of: shape) != nil, let parsed = PlannerClock.parse(preferred),
                  instants.contains(PlannerClock.iso(parsed)) else {
                return .failure(MeetingTimeError(foreignInstantMessage))
            }
            scheduledAt = PlannerClock.iso(parsed)
        }
        return .success(ResolvedMeetingTime(timeZone: canonical, scheduledAt: scheduledAt, instants: instants))
    }

    /// «America/Santiago» → «Santiago».
    static func zoneCity(_ zone: String) -> String {
        (zone.split(separator: "/").last.map(String.init) ?? zone).replacingOccurrences(of: "_", with: " ")
    }

    /// Desfase como `timeZoneName: 'shortOffset'` en es-CL: «GMT-3», «GMT+5:30», «GMT+0».
    static func shortOffset(_ timeZone: TimeZone, at ms: Double) -> String {
        let seconds = timeZone.secondsFromGMT(for: PlannerClock.date(ms))
        guard seconds != 0 else { return "GMT+0" }
        let sign = seconds < 0 ? "-" : "+"
        let total = abs(seconds) / 60
        let hours = total / 60, minutes = total % 60
        return minutes == 0 ? "GMT\(sign)\(hours)" : "GMT\(sign)\(hours):\(String(format: "%02d", minutes))"
    }

    /// meetingZoneLabel: «Santiago», o con el desfase en una hora repetida
    /// («Santiago GMT-3»); sin zona confirmada, «zona sin confirmar».
    static func zoneLabel(date: String?, startTime: String?, timeZone: String?, scheduledAt: String?) -> String {
        guard let timeZone, let scheduledAt, let zone = zone(timeZone) else { return "zona sin confirmar" }
        var label = zoneCity(timeZone)
        if case .success(let resolved) = resolve(date: date, startTime: startTime, timeZone: timeZone), resolved.isRepeated,
           let instant = PlannerClock.parse(scheduledAt) {
            label += " " + shortOffset(zone, at: instant)
        }
        return label
    }

    static func zoneLabel(_ meeting: Meeting) -> String {
        zoneLabel(date: meeting.date, startTime: meeting.startTime, timeZone: meeting.timeZone, scheduledAt: meeting.scheduledAt)
    }

    /// «Santiago · GMT-3» (settings-client.js, describeTimeZone).
    static func describe(_ identifier: String, at ms: Double = PlannerClock.nowMs) -> String {
        let city = zoneCity(identifier)
        guard let zone = zone(identifier) else { return city }
        return "\(city) · \(shortOffset(zone, at: ms))"
    }

    /// «8 oct» como `{day: 'numeric', month: 'short'}` en es-CL.
    static func shortDay(_ ms: Double, _ timeZone: TimeZone) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "es_CL")
        formatter.timeZone = timeZone
        formatter.dateFormat = "d MMM"
        return formatter.string(from: PlannerClock.date(ms)).replacingOccurrences(of: ".", with: "")
    }

    private static func convertedClock(_ instant: Double, zone identifier: String, meetingDate: String?) -> String? {
        guard let zone = zone(identifier) else { return nil }
        let local = civil(instant, zone)
        let day = local.date != meetingDate ? shortDay(instant, zone) : ""
        let label = zoneLabel(date: local.date, startTime: local.startTime, timeZone: identifier, scheduledAt: PlannerClock.iso(instant))
        return "\(local.startTime) \(label)\(day.isEmpty ? "" : " (\(day))")"
    }

    /// meetingTimeLabel: la hora en la zona de la reunión y, si difieren, en la
    /// del espacio y en la de quien la mira. «10:00–11:00 Santiago · 09:00 Lima».
    static func timeLabel(_ meeting: Meeting, viewerZone: String = TimeZone.current.identifier, spaceZone: String? = nil, endTime: String? = nil) -> String {
        let clock = [meeting.startTime, endTime].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "–")
        guard let timeZone = meeting.timeZone, let scheduledAt = meeting.scheduledAt else {
            return [clock, "zona sin confirmar"].filter { !$0.isEmpty }.joined(separator: " · ")
        }
        var labels = ["\(clock) \(zoneLabel(meeting))"]
        let origin = canonicalZone(timeZone)
        let viewer = canonicalZone(viewerZone)
        let space = spaceZone.flatMap(canonicalZone)
        if let instant = PlannerClock.parse(scheduledAt) {
            if let space, space != origin, space != viewer, let converted = convertedClock(instant, zone: space, meetingDate: meeting.date) {
                labels.append("Espacio: \(converted)")
            }
            if let viewer, viewer != origin, let converted = convertedClock(instant, zone: viewer, meetingDate: meeting.date) {
                labels.append(converted)
            }
        }
        return labels.joined(separator: " · ")
    }

    /// Marca de Discord que cada lector ve en su zona: «<t:1791464400:f>».
    static func discordTimestamp(_ meeting: Meeting) -> String {
        guard let ms = PlannerClock.parse(meeting.scheduledAt) else { return "" }
        return "<t:\(Int64((ms / 1000).rounded(.down))):f>"
    }

    /// meetingStartMillis: con la clave `scheduledAt` (filas reales) manda el
    /// instante; sin ella (datos locales antiguos), la fecha en la zona del dispositivo.
    static func startMillis(_ meeting: Meeting) -> Double? {
        guard let date = meeting.date, !date.isEmpty else { return nil }
        if meeting.hasScheduledAtKey { return PlannerClock.parse(meeting.scheduledAt) }
        return PlannerClock.parse("\(date)T\(meeting.startTime ?? "00:00")")
    }

    /// Instante de inicio para mostrar: scheduledAt o, si falta, la fecha y la
    /// hora en la zona de la reunión (o la del espacio).
    static func startDate(_ meeting: Meeting, fallbackZone: TimeZone = .current) -> Date? {
        if let ms = PlannerClock.parse(meeting.scheduledAt) { return PlannerClock.date(ms) }
        guard let date = meeting.date, let time = meeting.startTime else { return nil }
        let zone = zone(meeting.timeZone) ?? fallbackZone
        guard let naive = PlannerClock.parse("\(date)T\(time):00Z") else { return nil }
        let wall = civil(naive, zone)
        guard let wallMs = PlannerClock.parse("\(wall.date)T\(wall.startTime):00Z") else { return nil }
        return PlannerClock.date(naive - (wallMs - naive))
    }
}

nonisolated struct MeetingTimeError: Error, Hashable {
    let message: String
    init(_ message: String) { self.message = message }
}

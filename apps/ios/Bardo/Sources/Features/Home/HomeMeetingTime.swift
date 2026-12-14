import Foundation

/// Hora de una reunión dicha en su zona, con conversiones para quien la ve
/// desde otra. Port de meetingTimeLabel, meetingZoneLabel y convertedClock
/// (src/meeting-time.js), que comparten el Worker y la web.
enum HomeMeetingTime {
    /// Zona válida o nil (como canonicalMeetingZone).
    static func zone(_ identifier: String?) -> TimeZone? {
        guard let identifier, !identifier.isEmpty, identifier.count <= 64,
              !identifier.hasPrefix("+"), !identifier.hasPrefix("-") else { return nil }
        return TimeZone(identifier: identifier)
    }

    /// Fecha y hora civiles de un instante en una zona: («2026-01-11», «02:30»).
    static func civil(_ instant: Date, in zone: TimeZone) -> (date: String, time: String) {
        (BardoDates.dayISO(instant, in: zone), BardoDates.clock(instant, timeZone: zone))
    }

    /// Instantes en que ocurre una fecha y hora civiles en una zona: ninguno en
    /// un salto de horario, dos en una hora repetida (resolveMeetingTime).
    static func instants(date: String, time: String, in zone: TimeZone) -> [Date] {
        let day = date.split(separator: "-").compactMap { Int($0) }
        let clock = time.split(separator: ":").compactMap { Int($0) }
        guard day.count == 3, clock.count == 2 else { return [] }
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = TimeZone(identifier: "UTC")!
        guard let naive = utc.date(from: DateComponents(year: day[0], month: day[1], day: day[2], hour: clock[0], minute: clock[1])) else { return [] }
        var found = Set<Date>()
        for hours in [-36.0, 0, 36] {
            let sample = naive.addingTimeInterval(hours * 3600)
            let candidate = naive.addingTimeInterval(-TimeInterval(zone.secondsFromGMT(for: sample)))
            let actual = civil(candidate, in: zone)
            if actual.date == date && actual.time == time { found.insert(candidate) }
        }
        return found.sorted()
    }

    /// «Santiago», o «Santiago GMT-3» si esa hora se repite ese día (meetingZoneLabel).
    static func zoneLabel(date: String?, time: String?, zoneID: String?, instant: Date?) -> String {
        guard let zoneID, let zone = zone(zoneID), let instant else { return "zona sin confirmar" }
        var label = TimeZoneCatalog.city(zoneID)
        if let date, let time, instants(date: date, time: time, in: zone).count > 1 {
            label += " " + TimeZoneCatalog.gmtOffset(seconds: zone.secondsFromGMT(for: instant))
        }
        return label
    }

    /// «22:30 Santiago», «22:30 Santiago · 02:30 Madrid (11 ene)» o, con otra
    /// zona en el espacio, «… · Espacio: 20:30 Lima · …».
    static func label(_ meeting: Meeting, viewerZone: TimeZone = .current, spaceZone: TimeZone? = nil) -> String {
        let clock = meeting.startTime ?? ""
        guard let zoneID = meeting.timeZone, let origin = zone(zoneID),
              let instant = BardoDates.parseISO(meeting.scheduledAt) else {
            return [clock, "zona sin confirmar"].filter { !$0.isEmpty }.joined(separator: " · ")
        }
        var labels = ["\(clock) \(zoneLabel(date: meeting.date, time: meeting.startTime, zoneID: zoneID, instant: instant))"]
        let originID = origin.identifier
        let viewerID = viewerZone.identifier
        if let space = spaceZone, space.identifier != originID, space.identifier != viewerID {
            labels.append("Espacio: \(convertedClock(instant, zone: space, meetingDate: meeting.date))")
        }
        if viewerID != originID {
            labels.append(convertedClock(instant, zone: viewerZone, meetingDate: meeting.date))
        }
        return labels.joined(separator: " · ")
    }

    /// «02:30 Madrid (11 ene)»: la hora en otra zona, con el día si cambia.
    static func convertedClock(_ instant: Date, zone: TimeZone, meetingDate: String?) -> String {
        let local = civil(instant, in: zone)
        let day = local.date != meetingDate ? dayMonth(instant, timeZone: zone) : ""
        let label = zoneLabel(date: local.date, time: local.time, zoneID: zone.identifier, instant: instant)
        return "\(local.time) \(label)" + (day.isEmpty ? "" : " (\(day))")
    }

    /// «11 ene» en una zona.
    static func dayMonth(_ date: Date, timeZone: TimeZone) -> String {
        let parts = components(date, timeZone: timeZone)
        return "\(parts.day) \(parts.month)"
    }

    /// «jue, 30 oct» en una zona, como Intl es-CL {weekday:'short', day, month:'short'}.
    static func shortWeekday(_ date: Date, timeZone: TimeZone) -> String {
        let parts = components(date, timeZone: timeZone)
        return "\(parts.weekday), \(parts.day) \(parts.month)"
    }

    private static func components(_ date: Date, timeZone: TimeZone) -> (weekday: String, day: Int, month: String) {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        calendar.locale = BardoDates.locale
        let parts = calendar.dateComponents([.weekday, .day, .month], from: date)
        let weekdays = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"]
        let months = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"]
        let weekday = weekdays[max(0, min(6, (parts.weekday ?? 1) - 1))]
        let month = months[max(0, min(11, (parts.month ?? 1) - 1))]
        return (weekday, parts.day ?? 1, month)
    }
}

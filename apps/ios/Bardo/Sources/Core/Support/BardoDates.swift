import Foundation

/// Fechas de Bardo: ISO del servidor, días "YYYY-MM-DD" y textos en es-CL.
enum BardoDates {
    static let locale = Locale(identifier: "es_CL")

    static func parseISO(_ value: String?) -> Date? {
        guard let value, !value.isEmpty else { return nil }
        if let date = try? Date(value, strategy: .iso8601.year().month().day().time(includingFractionalSeconds: true)) {
            return date
        }
        return try? Date(value, strategy: .iso8601)
    }

    /// Día civil "YYYY-MM-DD" de un instante en una zona.
    static func dayISO(_ date: Date, in timeZone: TimeZone) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    static func addDays(_ iso: String, _ days: Int) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        let parts = iso.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3,
              let date = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2] + days)) else { return iso }
        return dayISO(date, in: calendar.timeZone)
    }

    /// «Martes 28 de octubre», con mayúscula inicial.
    static func longDate(_ date: Date, timeZone: TimeZone = .current) -> String {
        var style = Date.FormatStyle(date: .omitted, time: .omitted, locale: locale, timeZone: timeZone)
            .weekday(.wide).day().month(.wide)
        style.locale = locale
        let text = date.formatted(style).replacingOccurrences(of: ",", with: "")
        return text.prefix(1).uppercased() + text.dropFirst()
    }

    /// «28 oct».
    static func shortDay(_ date: Date) -> String {
        date.formatted(Date.FormatStyle(locale: locale).day().month(.abbreviated)).replacingOccurrences(of: ".", with: "")
    }

    /// «28 oct 2026», para «Actualizado el …».
    static func dayMonthYear(_ date: Date) -> String {
        date.formatted(Date.FormatStyle(locale: locale).day().month(.abbreviated).year()).replacingOccurrences(of: ".", with: "")
    }

    /// Hora en 24 horas («15:00»), como se usa en Chile. `.hour(.twoDigits(amPM: .omitted))`
    /// daba «03:00» para las 15:00 porque solo oculta el AM/PM de un reloj de 12 horas.
    static func clock(_ date: Date, timeZone: TimeZone = .current) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let parts = calendar.dateComponents([.hour, .minute], from: date)
        return String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
    }
}

/// Duración como en la web: «4:05», «1:02:30».
enum BardoDuration {
    static func clock(ms: Double) -> String {
        let total = Int((ms / 1000).rounded())
        let h = total / 3600, m = (total % 3600) / 60, s = total % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, s) : String(format: "%d:%02d", m, s)
    }

    /// «45 min», «1 h 30 min».
    static func minutes(_ minutes: Int) -> String {
        let h = minutes / 60, m = minutes % 60
        if h == 0 { return "\(m) min" }
        return m == 0 ? "\(h) h" : "\(h) h \(m) min"
    }
}

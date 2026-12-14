import Foundation

/// Validación compartida con el Worker (kanban-shared.js): la app nunca ofrece
/// valores que el servidor rechazaría.
enum KanbanDates {
    /// «YYYY-MM-DD» de un día que existe (isIsoDate).
    static func isISODate(_ value: String?) -> Bool {
        guard let value, value.range(of: "^\\d{4}-\\d{2}-\\d{2}$", options: .regularExpression) != nil else { return false }
        let parts = value.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return false }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        guard let date = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2])) else { return false }
        let check = calendar.dateComponents([.year, .month, .day], from: date)
        return check.year == parts[0] && check.month == parts[1] && check.day == parts[2]
    }
}

enum KanbanSubtasks {
    /// normalizeSubtasks: sin texto se descarta; id vacío o repetido se
    /// regenera como `st-<i>-<largo>-<vistos>`; más de 30 → nil (subtask_limit).
    static func normalize(_ items: [KanbanSubtask]) -> [KanbanSubtask]? {
        var seen = Set<String>()
        var result: [KanbanSubtask] = []
        for item in items {
            let text = utf16Prefix(item.text.trimmingCharacters(in: .whitespacesAndNewlines), KanbanLimits.subtaskText)
            var id = utf16Prefix(item.id.trimmingCharacters(in: .whitespacesAndNewlines), 64)
            guard !text.isEmpty else { continue }
            if id.isEmpty || seen.contains(id) { id = "st-\(result.count)-\(text.utf16.count)-\(seen.count)" }
            seen.insert(id)
            result.append(KanbanSubtask(id: id, text: text, done: item.done))
        }
        return result.count > KanbanLimits.subtasks ? nil : result
    }

    /// `String.slice(0, n)` de JavaScript (unidades UTF-16).
    static func utf16Prefix(_ text: String, _ count: Int) -> String {
        guard text.utf16.count > count else { return text }
        return String(decoding: Array(text.utf16.prefix(count)), as: UTF16.self)
    }
}

enum KanbanText {
    /// Corta a `limit` unidades UTF-16 (como `maxLength` y `slice` de la web y
    /// el Worker) sin partir un emoji. Contar caracteres de Swift dejaría pasar
    /// textos que el servidor recorta en silencio.
    static func clip(_ text: String, _ limit: Int) -> String {
        guard text.utf16.count > limit else { return text }
        var used = 0
        var end = text.startIndex
        for index in text.indices {
            let width = text[index].utf16.count
            if used + width > limit { break }
            used += width
            end = text.index(after: index)
        }
        return String(text[..<end])
    }

    static func exceeds(_ text: String, _ limit: Int) -> Bool { text.utf16.count > limit }
}

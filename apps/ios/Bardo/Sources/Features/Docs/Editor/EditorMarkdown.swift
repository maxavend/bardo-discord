import UIKit
import Observation

// MARK: Bloques

/// Los bloques que el editor de iOS escribe, los mismos de la web
/// (bardo-editor-commands.js). Solo una tabla gigante o una cita con listas
/// dentro se conservan tal cual (`preserved`).
enum EditorBlockKind: Equatable {
    case paragraph
    case heading(Int)
    case bullet
    case ordered
    case task(checked: Bool)
    case quote
    case callout(marker: String)
    case code(language: String)
    case divider
    /// Filas y columnas: el contenido vive en `EditorBlock.table`.
    case table
    /// Desplegable («<details>»): resumen y contenido en `EditorBlock.toggle`.
    case toggle
    /// «[Nombre](bardo-voice:id)» en su propia línea.
    case voiceNote(id: String, name: String)
    case preserved(PreservedBlock)

    var isList: Bool {
        switch self {
        case .bullet, .ordered, .task: true
        default: false
        }
    }

    /// Se escribe en un campo de texto (los demás tienen su propia vista).
    var isText: Bool {
        switch self {
        case .divider, .table, .toggle, .voiceNote, .preserved: false
        default: true
        }
    }

    /// Admite negrita, cursiva, enlaces… (el código va sin formato).
    var allowsInlineFormat: Bool {
        if case .code = self { return false }
        return isText
    }

    var isCode: Bool {
        if case .code = self { return true }
        return false
    }

    var isCallout: Bool {
        if case .callout = self { return true }
        return false
    }

    /// Qué bloque nace al pulsar Intro: las listas siguen, el resto vuelve a texto.
    var next: EditorBlockKind {
        switch self {
        case .bullet, .ordered: self
        case .task: .task(checked: false)
        default: .paragraph
        }
    }
}

enum PreservedBlock: Equatable {
    /// Más de 128 columnas o 10 000 celdas: la web también la muestra como texto.
    case table
    case other

    var caption: String {
        switch self {
        case .table: "Tabla demasiado grande para editarla aquí · se conserva tal cual"
        case .other: "Se edita en la web · se conserva tal cual"
        }
    }
}

/// Lista tal como venía en el documento. Si ninguno de sus ítems cambió, se
/// guarda idéntica (números y sangrías incluidos).
final class ListRun {
    let source: String
    let count: Int

    init(source: String, count: Int) {
        self.source = source
        self.count = count
    }
}

/// Un bloque del documento. El texto guarda el formato como atributos propios
/// (`.bardoBold`…); las fuentes se calculan al dibujarlo.
@Observable
final class EditorBlock: Identifiable {
    let id = UUID()
    var kind: EditorBlockKind { didSet { if kind != oldValue { changed = true } } }
    /// Sangría de las listas: 0 es el primer nivel.
    var level: Int { didSet { if level != oldValue { changed = true } } }
    var text: NSAttributedString { didSet { changed = true } }
    /// Primer número de una lista numerada («5.» sigue en 5).
    var startNumber: Int?
    /// Contenido de una tabla (`kind == .table`).
    var table: EditorTable?
    /// Resumen y contenido de un desplegable (`kind == .toggle`).
    var toggle: EditorToggle?

    /// Markdown original del bloque: si no cambió, se guarda tal cual.
    @ObservationIgnored let source: String?
    @ObservationIgnored let run: ListRun?
    @ObservationIgnored private(set) var changed = false
    /// Si es una celda: la tabla que la contiene.
    @ObservationIgnored weak var containingTable: EditorTable?

    init(kind: EditorBlockKind, level: Int = 0, text: NSAttributedString = NSAttributedString(),
         startNumber: Int? = nil, source: String? = nil, run: ListRun? = nil) {
        self.kind = kind
        self.level = level
        self.text = text
        self.startNumber = startNumber
        self.source = source
        self.run = run
    }

    var isEmpty: Bool { text.length == 0 }
    var isCell: Bool { containingTable != nil }

    /// Cambió este bloque o algo de lo que contiene.
    var hasChanges: Bool {
        if changed { return true }
        if let table, table.hasChanges { return true }
        if let toggle, toggle.changed { return true }
        return false
    }

    /// Lo marca como cambiado aunque su contenido siga igual (al moverlo, por ejemplo).
    func touch() { changed = true }

    static func table(_ table: EditorTable, source: String? = nil) -> EditorBlock {
        let block = EditorBlock(kind: .table, source: source)
        block.table = table
        return block
    }

    static func toggle(_ toggle: EditorToggle, source: String? = nil) -> EditorBlock {
        let block = EditorBlock(kind: .toggle, source: source)
        block.toggle = toggle
        return block
    }
}

// MARK: Tablas

/// Una tabla GFM: filas de celdas, la primera puede ser el encabezado. Cada
/// celda es un bloque de texto, así admite el mismo formato que un párrafo.
@Observable
final class EditorTable {
    private(set) var rows: [[EditorBlock]]
    var hasHeader: Bool { didSet { if hasHeader != oldValue { structureChanged = true } } }
    @ObservationIgnored private(set) var structureChanged = false

    static let maxColumns = 128
    static let maxCells = 10_000

    init(rows: [[NSAttributedString]], hasHeader: Bool) {
        self.hasHeader = hasHeader
        self.rows = []
        let columns = max(rows.map(\.count).max() ?? 0, 1)
        self.rows = rows.map { row in
            (0..<columns).map { index in self.makeCell(index < row.count ? row[index] : NSAttributedString()) }
        }
        if self.rows.isEmpty { self.rows = [(0..<columns).map { _ in makeCell(NSAttributedString()) }] }
    }

    /// La tabla nueva de la web: 2×2 con «Encabezado 1» y «Encabezado 2».
    static func makeDefault() -> EditorTable {
        let table = EditorTable(rows: [
            [NSAttributedString(string: "Encabezado 1"), NSAttributedString(string: "Encabezado 2")],
            [NSAttributedString(), NSAttributedString()],
        ], hasHeader: true)
        table.structureChanged = true
        return table
    }

    var columnCount: Int { rows.first?.count ?? 0 }
    var hasChanges: Bool { structureChanged || rows.contains { $0.contains { $0.hasChanges } } }

    func position(of cell: EditorBlock) -> (row: Int, column: Int)? {
        for (rowIndex, row) in rows.enumerated() {
            if let column = row.firstIndex(where: { $0.id == cell.id }) { return (rowIndex, column) }
        }
        return nil
    }

    private func makeCell(_ text: NSAttributedString) -> EditorBlock {
        let cell = EditorBlock(kind: .paragraph, text: text)
        cell.containingTable = self
        return cell
    }

    // MARK: Acciones de «Opciones de tabla»

    enum Action: CaseIterable, Hashable {
        case rowAbove, rowBelow, columnLeft, columnRight, deleteRow, deleteColumn, deleteTable

        var title: String {
            switch self {
            case .rowAbove: "Agregar fila arriba"
            case .rowBelow: "Agregar fila abajo"
            case .columnLeft: "Agregar columna a la izquierda"
            case .columnRight: "Agregar columna a la derecha"
            case .deleteRow: "Eliminar fila"
            case .deleteColumn: "Eliminar columna"
            case .deleteTable: "Eliminar tabla"
            }
        }

        var systemImage: String {
            switch self {
            case .rowAbove: "arrow.up.to.line"
            case .rowBelow: "arrow.down.to.line"
            case .columnLeft: "arrow.left.to.line"
            case .columnRight: "arrow.right.to.line"
            case .deleteRow: "minus.rectangle"
            case .deleteColumn: "minus.rectangle.portrait"
            case .deleteTable: "trash"
            }
        }

        var isDestructive: Bool { self == .deleteRow || self == .deleteColumn || self == .deleteTable }
    }

    /// ¿Se puede hacer sin pasar los límites de la web (128 columnas, 10 000 celdas)?
    func canPerform(_ action: Action) -> Bool {
        switch action {
        case .rowAbove, .rowBelow: (rows.count + 1) * columnCount <= Self.maxCells
        case .columnLeft, .columnRight: columnCount < Self.maxColumns && rows.count * (columnCount + 1) <= Self.maxCells
        case .deleteRow: rows.count > 1
        case .deleteColumn: columnCount > 1
        case .deleteTable: true
        }
    }

    /// Aplica una acción en la celda indicada. Devuelve la celda que debe
    /// quedar con el foco (nil al eliminar la tabla).
    @discardableResult
    func perform(_ action: Action, at position: (row: Int, column: Int)) -> EditorBlock? {
        guard canPerform(action), rows.indices.contains(position.row) else { return nil }
        structureChanged = true
        let columns = columnCount
        switch action {
        case .rowAbove, .rowBelow:
            let index = action == .rowAbove ? position.row : position.row + 1
            let row = (0..<columns).map { _ in makeCell(NSAttributedString()) }
            rows.insert(row, at: index)
            return row[min(position.column, columns - 1)]
        case .columnLeft, .columnRight:
            let index = action == .columnLeft ? position.column : position.column + 1
            for rowIndex in rows.indices {
                rows[rowIndex].insert(makeCell(NSAttributedString()), at: index)
            }
            return rows[position.row][index]
        case .deleteRow:
            rows.remove(at: position.row)
            if position.row == 0 { hasHeader = false }
            let row = min(position.row, rows.count - 1)
            return rows[row][min(position.column, columns - 1)]
        case .deleteColumn:
            for rowIndex in rows.indices { rows[rowIndex].remove(at: position.column) }
            return rows[position.row][min(position.column, columnCount - 1)]
        case .deleteTable:
            return nil
        }
    }

    // MARK: Markdown

    /// Como tableToMarkdown() de la web: «| a | b |», separador «| --- |» y filas.
    func markdown() -> String {
        guard !rows.isEmpty else { return "" }
        let columns = columnCount
        func cellText(_ cell: EditorBlock) -> String {
            EditorInline.markdown(cell.text, lineBreak: "<br>").mdTrimmed
        }
        func line(_ cells: [String]) -> String {
            let padded = (0..<columns).map { $0 < cells.count ? cells[$0] : "" }
            return "| \(padded.joined(separator: " | ")) |"
        }
        let header = hasHeader ? rows[0].map(cellText) : []
        let body = hasHeader ? Array(rows.dropFirst()) : rows
        var lines = [line(header), "| \(Array(repeating: "---", count: columns).joined(separator: " | ")) |"]
        lines.append(contentsOf: body.map { line($0.map(cellText)) })
        return lines.joined(separator: "\n")
    }

    /// Lee una tabla GFM. nil si pasa los límites de la web (se conserva como texto).
    static func parse(_ lines: [String]) -> EditorTable? {
        guard lines.count >= 2 else { return nil }
        let headers = splitRow(lines[0])
        let rows = lines.dropFirst(2).map(splitRow)
        let columns = rows.reduce(headers.count) { max($0, $1.count) }
        guard columns <= maxColumns, columns * (rows.count + 1) <= maxCells else { return nil }
        let emptyHeader = headers.allSatisfy(\.isEmpty)
        var all: [[NSAttributedString]] = []
        if !emptyHeader { all.append(headers.map(EditorInline.attributed)) }
        all.append(contentsOf: rows.map { $0.map(EditorInline.attributed) })
        if all.isEmpty { all = [Array(repeating: NSAttributedString(), count: max(columns, 1))] }
        let table = EditorTable(rows: all, hasHeader: !emptyHeader)
        // Rellenar columnas no cuenta como cambio: si nadie la toca, se guarda el original.
        table.structureChanged = false
        if table.columnCount < columns {
            for index in table.rows.indices {
                while table.rows[index].count < columns { table.rows[index].append(table.makeCell(NSAttributedString())) }
            }
        }
        return table
    }

    /// Como splitTableRow() de la web: «\|» queda escapado dentro de la celda.
    static func splitRow(_ line: String) -> [String] {
        var row = Substring(line.mdTrimmed)
        if row.hasPrefix("|") { row = row.dropFirst() }
        if row.hasSuffix("|") && !row.hasSuffix("\\|") { row = row.dropLast() }
        var cells: [String] = []
        var current = ""
        let characters = Array(row)
        var index = 0
        while index < characters.count {
            let character = characters[index]
            if character == "\\", index + 1 < characters.count, characters[index + 1] == "|" {
                current += "\\|"
                index += 2
                continue
            }
            if character == "|" {
                cells.append(current.mdTrimmed)
                current = ""
                index += 1
                continue
            }
            current.append(character)
            index += 1
        }
        cells.append(current.mdTrimmed)
        return cells
    }
}

// MARK: Desplegables

/// «<details><summary>Resumen</summary> contenido </details>». El contenido se
/// guarda como Markdown y se edita en su propia hoja.
@Observable
final class EditorToggle {
    var summary: String { didSet { if summary != oldValue { changed = true } } }
    var body: String { didSet { if body != oldValue { changed = true } } }
    @ObservationIgnored private(set) var changed = false

    init(summary: String, body: String) {
        self.summary = summary
        self.body = body
    }

    /// El desplegable nuevo de la web: «Detalles» con un texto de ejemplo.
    static func makeDefault() -> EditorToggle {
        let toggle = EditorToggle(summary: "Detalles", body: "")
        toggle.changed = true
        return toggle
    }

    var displaySummary: String {
        let collapsed = summary.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        return collapsed.isEmpty ? "Detalles" : collapsed
    }

    /// Como la web: «<details>\n<summary>S</summary>\n\ncontenido\n\n</details>».
    func markdown() -> String {
        "<details>\n<summary>\(EditorToggle.escapeHTML(displaySummary))</summary>\n\n\(body.mdTrimmed)\n\n</details>"
    }

    /// Como el lector de la web: quita «<details>», el último «</details>» y el resumen.
    static func parse(_ source: String) -> EditorToggle {
        var content = source
        if let open = content.range(of: #"^\s*<details\b[^>]*>"#, options: [.regularExpression, .caseInsensitive]) {
            content.removeSubrange(open)
        }
        if let close = content.range(of: "</details>", options: [.caseInsensitive, .backwards]) {
            content = String(content[..<close.lowerBound])
        }
        var summary = "Detalles"
        if let match = content.range(of: #"^\s*<summary>[\s\S]*?</summary>"#, options: [.regularExpression, .caseInsensitive]) {
            var raw = String(content[match]).trimmingCharacters(in: .whitespacesAndNewlines)
            raw = String(raw.dropFirst("<summary>".count).dropLast("</summary>".count))
            let decoded = decodeEntities(raw).split(whereSeparator: \.isWhitespace).joined(separator: " ")
            summary = decoded.isEmpty ? "Detalles" : decoded
            content.removeSubrange(match)
        }
        return EditorToggle(summary: summary, body: content.mdTrimmed)
    }

    static func escapeHTML(_ value: String) -> String {
        value
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
            .replacingOccurrences(of: "\"", with: "&quot;")
            .replacingOccurrences(of: "'", with: "&#039;")
    }

    static func decodeEntities(_ value: String) -> String {
        value
            .replacingOccurrences(of: "&lt;", with: "<")
            .replacingOccurrences(of: "&gt;", with: ">")
            .replacingOccurrences(of: "&quot;", with: "\"")
            .replacingOccurrences(of: "&#039;", with: "'")
            .replacingOccurrences(of: "&#39;", with: "'")
            .replacingOccurrences(of: "&amp;", with: "&")
    }
}

// MARK: Notas de voz

enum EditorVoiceNote {
    /// Como parseVoiceNoteMarkdown() de la web (document-voice-reference.js).
    static func parse(_ line: String) -> (id: String, name: String)? {
        guard line.count <= 400, line.hasPrefix("[") else { return nil }
        guard let match = line.wholeMatch(of: #/\[((?:\\.|[^\]\\])*)\]\(bardo-voice:([A-Za-z0-9_-]{1,128})\)/#) else { return nil }
        let name = String(match.1).replacing(#/\\([\\\[\]])/#) { String($0.1) }
        return (String(match.2), VoiceNoteReference.cleanName(name))
    }

    /// Como voiceNoteIdFromClipboard(): «bardo-voice:id» pegado solo.
    static func idFromClipboard(_ text: String) -> String? {
        // La misma regla que «Copiar referencia» de Voz (`voiceNoteIdFromClipboard`).
        VoiceNoteReference.noteID(fromClipboard: text)
    }

    static func markdown(id: String, name: String) -> String {
        VoiceNoteReference(id: id, name: name).markdown
    }
}

// MARK: Formato dentro del bloque

extension NSAttributedString.Key {
    static let bardoBold = NSAttributedString.Key("bardo.bold")
    static let bardoItalic = NSAttributedString.Key("bardo.italic")
    static let bardoStrike = NSAttributedString.Key("bardo.strike")
    static let bardoUnderline = NSAttributedString.Key("bardo.underline")
    static let bardoCode = NSAttributedString.Key("bardo.code")
    /// «<kbd>»: tecla. La web lo muestra y lo guarda; aquí se conserva.
    static let bardoKbd = NSAttributedString.Key("bardo.kbd")
    /// URL del enlace como texto (no `.link`: en edición no debe abrirse).
    static let bardoLink = NSAttributedString.Key("bardo.link")
}

/// Formato que se activa desde la barra, el menú o el teclado.
enum InlineMark: CaseIterable, Hashable {
    case bold, italic, underline, strike, code

    var key: NSAttributedString.Key {
        switch self {
        case .bold: .bardoBold
        case .italic: .bardoItalic
        case .underline: .bardoUnderline
        case .strike: .bardoStrike
        case .code: .bardoCode
        }
    }

    var title: String {
        switch self {
        case .bold: "Negrita"
        case .italic: "Cursiva"
        case .underline: "Subrayado"
        case .strike: "Tachado"
        case .code: "Código"
        }
    }

    var systemImage: String {
        switch self {
        case .bold: "bold"
        case .italic: "italic"
        case .underline: "underline"
        case .strike: "strikethrough"
        case .code: "chevron.left.forwardslash.chevron.right"
        }
    }

    /// Atajo de la web (BardoToolbar.jsx): ⌘B, ⌘I, ⌘U, ⌘⇧X y ⌘E.
    var keyEquivalent: (input: String, modifiers: UIKeyModifierFlags) {
        switch self {
        case .bold: ("b", .command)
        case .italic: ("i", .command)
        case .underline: ("u", .command)
        case .strike: ("x", [.command, .shift])
        case .code: ("e", .command)
        }
    }
}

/// Enlaces como la web (normalizeLinkUrl): sin esquema se agrega https://, y
/// solo se aceptan http(s), mailto y tel.
enum EditorLink {
    static func normalize(_ raw: String) -> String? {
        let value = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty, !value.contains(where: { $0.isNewline }) else { return nil }
        let url = isSafe(value) ? value : "https://\(value)"
        guard URL(string: url) != nil else { return nil }
        return url
    }

    static func isSafe(_ value: String) -> Bool {
        value.range(of: #"^(https?://|mailto:|tel:)"#, options: [.regularExpression, .caseInsensitive]) != nil
    }

    /// Texto pegado que es solo una dirección (para convertir lo seleccionado en enlace).
    static func pastedURL(_ text: String) -> String? {
        let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard isSafe(value), !value.contains(where: \.isWhitespace), URL(string: value) != nil else { return nil }
        return value
    }
}

/// Markdown dentro de un bloque ↔ texto con atributos. La escritura sigue a
/// inlineMarkdown() de activity-app/src/editor/bardo-markdown.js.
enum EditorInline {
    private static let underlineOpen: Character = "\u{E000}"
    private static let underlineClose: Character = "\u{E001}"
    private static let kbdOpen: Character = "\u{E002}"
    private static let kbdClose: Character = "\u{E003}"

    static func attributed(_ source: String) -> NSAttributedString {
        var text = source.replacing(#/<br\s*/?>/#.ignoresCase(), with: "\n")
        text = text.replacing(#/<u>/#.ignoresCase(), with: String(underlineOpen))
        text = text.replacing(#/<\/u>/#.ignoresCase(), with: String(underlineClose))
        text = text.replacing(#/<kbd>/#.ignoresCase(), with: String(kbdOpen))
        text = text.replacing(#/<\/kbd>/#.ignoresCase(), with: String(kbdClose))
        let options = AttributedString.MarkdownParsingOptions(
            interpretedSyntax: .inlineOnlyPreservingWhitespace,
            failurePolicy: .returnPartiallyParsedIfPossible
        )
        let parsed = (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)

        let result = NSMutableAttributedString()
        var underline = false
        var kbd = false
        for run in parsed.runs {
            var attributes: [NSAttributedString.Key: Any] = [:]
            if let intent = run.inlinePresentationIntent {
                if intent.contains(.stronglyEmphasized) { attributes[.bardoBold] = true }
                if intent.contains(.emphasized) { attributes[.bardoItalic] = true }
                if intent.contains(.strikethrough) { attributes[.bardoStrike] = true }
                if intent.contains(.code) { attributes[.bardoCode] = true }
            }
            if let link = run.link, EditorLink.isSafe(link.absoluteString) { attributes[.bardoLink] = link.absoluteString }

            var piece = ""
            func flush() {
                guard !piece.isEmpty else { return }
                var current = attributes
                if underline { current[.bardoUnderline] = true }
                if kbd { current[.bardoKbd] = true }
                result.append(NSAttributedString(string: piece, attributes: current))
                piece = ""
            }
            for character in parsed[run.range].characters {
                switch character {
                case underlineOpen, underlineClose:
                    flush()
                    underline = character == underlineOpen
                case kbdOpen, kbdClose:
                    flush()
                    kbd = character == kbdOpen
                default:
                    piece.append(character)
                }
            }
            flush()
        }
        return result
    }

    private struct Marks: Equatable {
        var bold = false, italic = false, strike = false, underline = false, code = false, kbd = false

        init(_ attributes: [NSAttributedString.Key: Any]) {
            bold = attributes[.bardoBold] as? Bool == true
            italic = attributes[.bardoItalic] as? Bool == true
            strike = attributes[.bardoStrike] as? Bool == true
            underline = attributes[.bardoUnderline] as? Bool == true
            code = attributes[.bardoCode] as? Bool == true
            kbd = attributes[.bardoKbd] as? Bool == true
        }
    }

    /// `lineBreak`: «\n» en párrafos y citas; «<br>» en títulos, listas y celdas.
    static func markdown(_ text: NSAttributedString, lineBreak: String) -> String {
        // Tramos con el mismo enlace y, dentro, con el mismo formato.
        var groups: [(link: String?, runs: [(text: String, marks: Marks)])] = []
        let string = text.string as NSString
        text.enumerateAttributes(in: NSRange(location: 0, length: text.length)) { attributes, range, _ in
            let piece = string.substring(with: range)
            let link = (attributes[.bardoLink] as? String).flatMap { $0.isEmpty ? nil : $0 }
            let marks = Marks(attributes)
            if groups.last?.link == link, !groups.isEmpty {
                if let last = groups[groups.count - 1].runs.last, last.marks == marks {
                    groups[groups.count - 1].runs[groups[groups.count - 1].runs.count - 1].text += piece
                } else {
                    groups[groups.count - 1].runs.append((piece, marks))
                }
            } else {
                groups.append((link, [(piece, marks)]))
            }
        }

        var out = ""
        for group in groups {
            let inner = group.runs.map { run in render(run.text, marks: run.marks, lineBreak: lineBreak) }.joined()
            if let link = group.link, EditorLink.isSafe(link) {
                let label = inner.isEmpty ? escape(link) : inner
                out += "[\(label)](\(encodeHref(link)))"
            } else {
                out += inner
            }
        }
        return out
    }

    private static func render(_ text: String, marks: Marks, lineBreak: String) -> String {
        var value: String
        if marks.code {
            value = codeSpan(text.replacingOccurrences(of: "\n", with: " "))
        } else {
            value = escape(text).replacingOccurrences(of: "\n", with: lineBreak)
        }
        if marks.kbd { value = "<kbd>\(value)</kbd>" }
        if marks.strike { value = wrap("~~", value) }
        if marks.underline { value = "<u>\(value)</u>" }
        if marks.italic { value = wrap("*", value) }
        if marks.bold { value = wrap("**", value) }
        return value
    }

    /// Como escapeInlineText(): los caracteres que el Markdown leería como formato.
    static func escape(_ text: String) -> String {
        var out = ""
        let characters = Array(text)
        for (index, character) in characters.enumerated() {
            if "\\`*_[]~|".contains(character) {
                out.append("\\")
            } else if character == "<", index + 1 < characters.count {
                let next = characters[index + 1]
                if next.isASCII && next.isLetter || "/!?".contains(next) { out.append("\\") }
            }
            out.append(character)
        }
        return out
    }

    /// Como wrapMark(): los espacios de los bordes quedan fuera de las marcas.
    private static func wrap(_ marker: String, _ inner: String) -> String {
        guard !inner.trimmingCharacters(in: .whitespaces).isEmpty else { return inner }
        let leading = inner.prefix { $0 == " " }
        let trailing = inner.reversed().prefix { $0 == " " }
        let core = inner.dropFirst(leading.count).dropLast(trailing.count)
        return "\(leading)\(marker)\(core)\(marker)\(String(trailing))"
    }

    private static func codeSpan(_ text: String) -> String {
        var longest = 0, current = 0
        for character in text {
            current = character == "`" ? current + 1 : 0
            longest = max(longest, current)
        }
        let fence = String(repeating: "`", count: longest + 1)
        let pad = text.hasPrefix("`") || text.hasSuffix("`") || (text.count > 1 && text.hasPrefix(" ") && text.hasSuffix(" ")) ? " " : ""
        return "\(fence)\(pad)\(text)\(pad)\(fence)"
    }

    private static func encodeHref(_ href: String) -> String {
        guard href.contains(where: { "()<> \n".contains($0) }) else { return href }
        let safe = href
            .replacingOccurrences(of: "<", with: "%3C")
            .replacingOccurrences(of: ">", with: "%3E")
            .replacingOccurrences(of: "\n", with: "%0A")
        return "<\(safe)>"
    }
}

// MARK: Markdown ↔ bloques

enum EditorMarkdown {
    /// Separa el Markdown en bloques. Usa los mismos reconocedores que el lector
    /// (MarkdownParser), así lo que se edita es lo mismo que se ve.
    static func blocks(from markdown: String, title: String?) -> [EditorBlock] {
        var lines = markdown
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
            .components(separatedBy: "\n")
        if let title { stripLeadingTitle(&lines, title: title) }

        var blocks: [EditorBlock] = []
        var index = 0
        func source(_ start: Int, _ end: Int) -> String {
            lines[start..<end].joined(separator: "\n")
        }

        while index < lines.count {
            let line = lines[index]
            let trimmed = line.mdTrimmed
            if trimmed.isEmpty {
                index += 1
                continue
            }
            let start = index

            if let voice = EditorVoiceNote.parse(trimmed) {
                index += 1
                blocks.append(EditorBlock(kind: .voiceNote(id: voice.id, name: voice.name), source: source(start, index)))
                continue
            }

            if let fence = MarkdownParser.fence(line) {
                var code: [String] = []
                index += 1
                while index < lines.count && !MarkdownParser.closes(lines[index], fence: fence) {
                    code.append(lines[index])
                    index += 1
                }
                if index < lines.count { index += 1 }
                blocks.append(EditorBlock(
                    kind: .code(language: fence.language),
                    text: NSAttributedString(string: code.joined(separator: "\n")),
                    source: source(start, index)
                ))
                continue
            }

            if MarkdownParser.opensDetails(line) {
                var open = 0
                while index < lines.count {
                    open += MarkdownParser.occurrences(of: "<details", in: lines[index])
                    open -= MarkdownParser.occurrences(of: "</details>", in: lines[index])
                    index += 1
                    if open <= 0 { break }
                }
                let text = source(start, index)
                blocks.append(.toggle(EditorToggle.parse(text), source: text))
                continue
            }

            if MarkdownParser.hasUnescapedPipe(line), index + 1 < lines.count, MarkdownParser.isTableSeparator(lines[index + 1]) {
                index += 2
                while index < lines.count, !lines[index].mdTrimmed.isEmpty, MarkdownParser.hasUnescapedPipe(lines[index]) {
                    index += 1
                }
                let text = source(start, index)
                if let table = EditorTable.parse(Array(lines[start..<index])) {
                    blocks.append(.table(table, source: text))
                } else {
                    blocks.append(EditorBlock(kind: .preserved(.table), source: text))
                }
                continue
            }

            if let heading = MarkdownParser.heading(trimmed) {
                index += 1
                // Un «#» vacío no se ve en la web, así que tampoco aquí.
                if !heading.text.isEmpty {
                    blocks.append(EditorBlock(kind: .heading(heading.level), text: EditorInline.attributed(heading.text), source: source(start, index)))
                }
                continue
            }

            if MarkdownParser.isRule(trimmed) {
                index += 1
                blocks.append(EditorBlock(kind: .divider, source: source(start, index)))
                continue
            }

            if MarkdownParser.isQuote(line) {
                var quote: [String] = []
                while index < lines.count && MarkdownParser.isQuote(lines[index]) {
                    quote.append(MarkdownParser.stripQuote(lines[index]))
                    index += 1
                }
                let marker = quote.first.flatMap { MarkdownParser.isCalloutMarker($0) ? $0.mdTrimmed : nil }
                let body = marker == nil ? quote : Array(quote.dropFirst())
                // Una cita con listas o títulos dentro se conserva tal cual.
                let nested = body.indices.contains { MarkdownParser.isBlockStart(body, $0) }
                if nested {
                    blocks.append(EditorBlock(kind: .preserved(.other), source: source(start, index)))
                } else {
                    let text = EditorInline.attributed(body.joined(separator: "\n").mdTrimmed)
                    let kind: EditorBlockKind = marker.map { .callout(marker: $0) } ?? .quote
                    blocks.append(EditorBlock(kind: kind, text: text, source: source(start, index)))
                }
                continue
            }

            if MarkdownParser.listItem(line) != nil {
                let (items, next) = listBlocks(lines, start: index)
                blocks.append(contentsOf: items)
                index = max(next, index + 1)
                continue
            }

            var paragraph = [trimmed]
            index += 1
            while index < lines.count, !lines[index].mdTrimmed.isEmpty, !MarkdownParser.isBlockStart(lines, index) {
                paragraph.append(lines[index].mdTrimmed)
                index += 1
            }
            blocks.append(EditorBlock(kind: .paragraph, text: EditorInline.attributed(paragraph.joined(separator: "\n")), source: source(start, index)))
        }
        return blocks
    }

    /// Una lista: un bloque por ítem, como la lista plana de la web.
    private static func listBlocks(_ lines: [String], start: Int) -> ([EditorBlock], Int) {
        struct Item {
            var kind: EditorBlockKind
            var level: Int
            var text: String
            var number: Int?
        }
        var items: [Item] = []
        var widths: [Int] = []
        var index = start

        while index < lines.count {
            let line = lines[index]
            if line.mdTrimmed.isEmpty {
                var next = index + 1
                while next < lines.count && lines[next].mdTrimmed.isEmpty { next += 1 }
                if next < lines.count, MarkdownParser.listItem(lines[next]) != nil, MarkdownParser.fence(lines[next]) == nil {
                    index = next
                    continue
                }
                break
            }
            guard let match = MarkdownParser.listItem(line) else {
                if !items.isEmpty, MarkdownParser.indentWidth(line) > 0, !MarkdownParser.isBlockStart(lines, index) {
                    items[items.count - 1].text += "\n" + line.mdTrimmed
                    index += 1
                    continue
                }
                break
            }
            while let last = widths.last, match.width < last { widths.removeLast() }
            if widths.last.map({ match.width > $0 }) ?? true { widths.append(match.width) }

            var kind: EditorBlockKind = match.marker.first?.isNumber == true ? .ordered : .bullet
            var text = match.text
            if kind == .bullet, let task = MarkdownParser.taskPrefix(text) {
                kind = .task(checked: task.checked)
                text = task.text
            }
            let number = kind == .ordered ? Int(match.marker.dropLast()) : nil
            items.append(Item(kind: kind, level: widths.count - 1, text: text, number: number))
            index += 1
        }

        var end = index
        while end > start, lines[end - 1].mdTrimmed.isEmpty { end -= 1 }
        let run = ListRun(source: lines[start..<end].joined(separator: "\n"), count: items.count)
        let blocks = items.map { item in
            EditorBlock(kind: item.kind, level: item.level, text: EditorInline.attributed(item.text.mdTrimmed),
                        startNumber: item.number, run: run)
        }
        return (blocks, index)
    }

    private static func stripLeadingTitle(_ lines: inout [String], title: String) {
        guard let index = lines.firstIndex(where: { !$0.mdTrimmed.isEmpty }) else { return }
        let line = lines[index]
        guard line.hasPrefix("#"), line.dropFirst().first.map(\.isWhitespace) == true else { return }
        let text = line.dropFirst().trimmingCharacters(in: .whitespaces)
        let locale = Locale(identifier: "es")
        if !text.isEmpty, text.lowercased(with: locale) == title.mdTrimmed.lowercased(with: locale) {
            lines.remove(at: index)
        }
    }

    // MARK: Escribir

    /// Markdown para la API, como toRemotePayload() de la web: «# Título» y el cuerpo.
    static func markdown(title: String, blocks allBlocks: [EditorBlock]) -> String {
        "# \(displayTitle(title))\n\n\(body(allBlocks))".mdTrimmed
    }

    /// Solo el cuerpo, sin el título.
    static func body(_ allBlocks: [EditorBlock]) -> String {
        // El renglón vacío que deja Intro al final no se guarda.
        var blocks = allBlocks
        while let last = blocks.last, last.kind.isText, !last.kind.isCode, last.isEmpty { blocks.removeLast() }
        var chunks: [String] = []
        var index = 0
        while index < blocks.count {
            if blocks[index].kind.isList {
                var end = index
                while end < blocks.count && blocks[end].kind.isList { end += 1 }
                chunks.append(listMarkdown(Array(blocks[index..<end])))
                index = end
                continue
            }
            let chunk = blockMarkdown(blocks[index])
            if !chunk.isEmpty { chunks.append(chunk) }
            index += 1
        }
        return chunks.filter { !$0.isEmpty }.joined(separator: "\n\n")
    }

    /// Línea del Markdown guardado (desde 0, contando «# Título» y su renglón
    /// vacío) donde empieza cada bloque de primer nivel: la misma cuenta que usa
    /// el lector para «Seguir leyendo» y para volver del editor al mismo lugar.
    static func startLines(_ blocks: [EditorBlock]) -> [UUID: Int] {
        func count(_ text: String) -> Int { text.components(separatedBy: "\n").count }
        var result: [UUID: Int] = [:]
        var next = 2
        var index = 0
        while index < blocks.count {
            if blocks[index].kind.isList {
                var end = index
                while end < blocks.count && blocks[end].kind.isList { end += 1 }
                let items = Array(blocks[index..<end])
                let lines = max(count(listMarkdown(items)), 1)
                for (offset, item) in items.enumerated() { result[item.id] = next + min(offset, lines - 1) }
                next += lines + 1
                index = end
                continue
            }
            let chunk = blockMarkdown(blocks[index])
            result[blocks[index].id] = next
            if !chunk.isEmpty { next += count(chunk) + 1 }
            index += 1
        }
        return result
    }

    static func displayTitle(_ title: String) -> String {
        let trimmed = title.mdTrimmed.replacingOccurrences(of: "\n", with: " ")
        return trimmed.isEmpty ? "Sin título" : trimmed
    }

    private static func blockMarkdown(_ block: EditorBlock) -> String {
        if !block.hasChanges, let source = block.source { return source }
        switch block.kind {
        case .paragraph:
            return escapeLineStarts(EditorInline.markdown(block.text, lineBreak: "\n").mdTrimmed)
        case .heading(let level):
            let text = EditorInline.markdown(block.text, lineBreak: "<br>").mdTrimmed
            return text.isEmpty ? "" : "\(String(repeating: "#", count: min(max(level, 1), 3))) \(text)"
        case .quote:
            let text = EditorInline.markdown(block.text, lineBreak: "\n").mdTrimmed
            return text.isEmpty ? "" : prefixLines(escapeLineStarts(text), "> ")
        case .callout(let marker):
            let text = EditorInline.markdown(block.text, lineBreak: "\n").mdTrimmed
            return prefixLines("\(marker)\n\(escapeLineStarts(text))", "> ")
        case .code(let language):
            let code = block.text.string
            var longest = 2, current = 0
            for character in code {
                current = character == "`" ? current + 1 : 0
                longest = max(longest, current)
            }
            let fence = String(repeating: "`", count: longest + 1)
            return "\(fence)\(language)\n\(code)\n\(fence)"
        case .divider:
            return "---"
        case .table:
            return block.table?.markdown() ?? block.source ?? ""
        case .toggle:
            return block.toggle?.markdown() ?? block.source ?? ""
        case .voiceNote(let id, let name):
            return EditorVoiceNote.markdown(id: id, name: name)
        case .preserved:
            return block.source ?? ""
        case .bullet, .ordered, .task:
            return listMarkdown([block])
        }
    }

    /// Una lista seguida. Si todas sus listas originales siguen completas y sin
    /// cambios, se devuelven idénticas; si no, se escribe de nuevo (numeración
    /// incluida), con la sangría de la web: el ancho del marcador del padre.
    private static func listMarkdown(_ items: [EditorBlock]) -> String {
        if let preserved = unchangedRuns(items) { return preserved }

        var lines: [String] = []
        var widths: [Int] = []
        var numbers: [Int: Int] = [:]
        for item in items {
            let level = min(max(item.level, 0), widths.count)
            widths = Array(widths.prefix(level))
            numbers = numbers.filter { $0.key <= level }
            let indent = String(repeating: " ", count: widths.reduce(0, +))
            let marker: String
            switch item.kind {
            case .ordered:
                let number = numbers[level].map { $0 + 1 } ?? item.startNumber ?? 1
                numbers[level] = number
                marker = "\(number). "
            case .task(let checked):
                numbers[level] = nil
                marker = checked ? "- [x] " : "- [ ] "
            default:
                numbers[level] = nil
                marker = "- "
            }
            widths.append(marker.count)
            let text = escapeLineStarts(EditorInline.markdown(item.text, lineBreak: "<br>").mdTrimmed)
            let line = indent + marker + text
            lines.append(String(line.reversed().drop { $0 == " " }.reversed()))
        }
        return lines.joined(separator: "\n")
    }

    private static func unchangedRuns(_ items: [EditorBlock]) -> String? {
        var sources: [String] = []
        var index = 0
        while index < items.count {
            guard let run = items[index].run else { return nil }
            var end = index
            while end < items.count, items[end].run === run, !items[end].hasChanges { end += 1 }
            guard end - index == run.count else { return nil }
            sources.append(run.source)
            index = end
        }
        return sources.joined(separator: "\n\n")
    }

    private static func prefixLines(_ text: String, _ prefix: String) -> String {
        text.components(separatedBy: "\n")
            .map { $0.isEmpty ? String(prefix.dropLast()) : prefix + $0 }
            .joined(separator: "\n")
    }

    /// Como escapeLineStarts(): que una línea de texto no se lea como bloque.
    static func escapeLineStarts(_ markdown: String) -> String {
        markdown.components(separatedBy: "\n").map { line in
            if line.wholeMatch(of: #/(\s*)#{1,6}(\s.*)?/#) != nil { return line.replacing(#/^(\s*)#/#) { "\($0.1)\\#" } }
            if line.firstMatch(of: #/^\s*>/#) != nil { return line.replacing(#/^(\s*)>/#) { "\($0.1)\\>" } }
            if line.wholeMatch(of: #/\s*-(?:\s*-){2,}\s*/#) != nil { return line.replacing(#/^(\s*)-/#) { "\($0.1)\\-" } }
            if line.firstMatch(of: #/^\s*[-+](?:\s|$)/#) != nil { return line.replacing(#/^(\s*)([-+])/#) { "\($0.1)\\\($0.2)" } }
            if line.firstMatch(of: #/^\s*\d{1,9}[.)](?:\s|$)/#) != nil { return line.replacing(#/^(\s*\d{1,9})([.)])/#) { "\($0.1)\\\($0.2)" } }
            return line
        }.joined(separator: "\n")
    }
}

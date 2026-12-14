import SwiftUI

// MARK: Modelo

/// Un título del cuerpo, para el índice «En este documento».
struct MarkdownHeading: Identifiable, Hashable {
    let id: Int
    let level: Int
    let text: String

    var anchor: String { MarkdownDocument.anchor(id) }
}

/// Ítem de una lista plana: como en la web, el nivel es una sangría, no un anidamiento.
struct MarkdownListItem: Identifiable {
    enum Kind: Hashable {
        case bullet
        case ordered(Int)
        case task(checked: Bool)
    }

    let id: Int
    let level: Int
    let kind: Kind
    let text: AttributedString
    /// Línea del Markdown donde empieza el ítem (desde 0, contando el título).
    var line: Int = 0
    /// Orden de la tarea entre todas las del documento (como `checklistItems`
    /// de la web): con él se marca en el lector y se reaplica tras un conflicto.
    var taskIndex: Int? = nil
}

/// Bloques que admite el lector, los mismos que produce la web (bardo-markdown.js).
/// No hay imágenes: el saneador de la web no las permite.
enum MarkdownBlock: Identifiable {
    case heading(id: Int, level: Int, text: AttributedString)
    case paragraph(id: Int, text: AttributedString)
    case list(id: Int, items: [MarkdownListItem])
    case quote(id: Int, text: AttributedString)
    case callout(id: Int, text: AttributedString)
    case code(id: Int, language: String, code: String)
    case table(id: Int, header: [AttributedString]?, rows: [[AttributedString]])
    case rule(id: Int)
    case toggle(id: Int, summary: String, blocks: [MarkdownBlock])
    /// «[Nombre](bardo-voice:id)»: `noteID` es el id de la nota en la biblioteca de voz.
    case voiceNote(id: Int, noteID: String, name: String)

    var id: Int {
        switch self {
        case .heading(let id, _, _), .paragraph(let id, _), .list(let id, _), .quote(let id, _),
             .callout(let id, _), .code(let id, _, _), .table(let id, _, _), .rule(let id),
             .toggle(let id, _, _), .voiceNote(let id, _, _):
            id
        }
    }
}

/// Markdown de un documento ya separado en bloques. Se arma una vez al abrir
/// el documento; la vista solo dibuja.
struct MarkdownDocument {
    let blocks: [MarkdownBlock]
    /// Títulos de primer nivel del cuerpo (no los de citas, tablas ni desplegables).
    let headings: [MarkdownHeading]
    /// Línea del Markdown (desde 0, contando el título) donde empieza cada
    /// bloque o ítem, por id. Sirve para recordar dónde se leía.
    let lines: [Int: Int]
    /// Tareas del documento, en orden, con la línea de cada una.
    let tasks: [MarkdownListItem]

    /// `title`: el título del documento. Si el Markdown empieza con «# Título»
    /// igual, se omite, porque el lector ya lo muestra arriba.
    init(markdown: String, title: String? = nil) {
        var lines = Self.lines(markdown)
        // El título se deja como línea vacía: así los números de línea siguen
        // siendo los del Markdown guardado.
        if let title, let index = Self.leadingTitleIndex(lines, title: title) { lines[index] = "" }
        var parser = MarkdownParser()
        blocks = parser.parseBlocks(lines, depth: 0)
        self.lines = parser.blockLines
        tasks = parser.tasks
        headings = blocks.compactMap { block -> MarkdownHeading? in
            guard case .heading(let id, let level, let text) = block else { return nil }
            let plain = String(text.characters).trimmingCharacters(in: .whitespacesAndNewlines)
            return plain.isEmpty ? nil : MarkdownHeading(id: id, level: level, text: plain)
        }
    }

    static func anchor(_ id: Int) -> String { "markdown-\(id)" }

    /// Id de bloque de un ancla (`markdown-12` → 12).
    static func blockID(fromAnchor anchor: String) -> Int? {
        guard anchor.hasPrefix("markdown-") else { return nil }
        return Int(anchor.dropFirst("markdown-".count))
    }

    /// Si el Markdown abre con «# <título>» (sin distinguir mayúsculas).
    static func startsWithTitle(_ markdown: String, title: String) -> Bool {
        leadingTitleIndex(lines(markdown), title: title) != nil
    }

    /// Las líneas tal como se cuentan en `lines`: los saltos \r\n cuentan como uno.
    static func lines(_ markdown: String) -> [String] {
        markdown
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
            .components(separatedBy: "\n")
    }

    private static func leadingTitleIndex(_ lines: [String], title: String) -> Int? {
        guard let index = lines.firstIndex(where: { !$0.mdTrimmed.isEmpty }) else { return nil }
        let line = lines[index]
        guard line.hasPrefix("#"), line.dropFirst().first.map(\.isWhitespace) == true else { return nil }
        let text = line.dropFirst().trimmingCharacters(in: .whitespaces)
        let locale = Locale(identifier: "es")
        guard !text.isEmpty, text.lowercased(with: locale) == title.mdTrimmed.lowercased(with: locale) else { return nil }
        return index
    }

    /// Bloque de primer nivel que empieza en `line` o justo antes.
    func topLevelBlock(atOrBefore line: Int) -> MarkdownBlock? {
        var best: MarkdownBlock?
        for block in blocks {
            guard let start = lines[block.id] else { continue }
            if start <= line { best = block } else { break }
        }
        return best ?? blocks.first
    }

    /// El título del índice que contiene al bloque `blockID` (el último antes de él).
    func heading(containing blockID: Int) -> MarkdownHeading? {
        var current: MarkdownHeading?
        let byID = Dictionary(uniqueKeysWithValues: headings.map { ($0.id, $0) })
        for block in blocks {
            if let heading = byID[block.id] { current = heading }
            if block.id == blockID { break }
        }
        return current
    }
}

// MARK: Vista

/// Dibuja Markdown de Bardo con controles nativos: títulos, párrafos, listas,
/// tareas, citas, destacados, código, tablas, separadores,
/// desplegables y notas de voz. Los enlaces se abren por fuera.
struct MarkdownView: View {
    let document: MarkdownDocument
    /// Con valor, las tareas se pueden marcar: recibe el orden de la tarea y
    /// si queda hecha. Sin valor (quien solo lee), las casillas solo se ven.
    var onToggleTask: ((Int, Bool) -> Void)? = nil

    init(markdown: String, title: String? = nil) {
        document = MarkdownDocument(markdown: markdown, title: title)
    }

    init(document: MarkdownDocument, onToggleTask: ((Int, Bool) -> Void)? = nil) {
        self.document = document
        self.onToggleTask = onToggleTask
    }

    var body: some View {
        MarkdownBlocksView(blocks: document.blocks, isRoot: true, onToggleTask: onToggleTask)
            .textSelection(.enabled)
    }
}

private struct MarkdownBlocksView: View {
    let blocks: [MarkdownBlock]
    /// Los bloques de primer nivel son destinos de desplazamiento: el lector
    /// sabe cuál se ve (índice y «Seguir leyendo»).
    var isRoot = false
    var onToggleTask: ((Int, Bool) -> Void)?

    var body: some View {
        if isRoot {
            stack.scrollTargetLayout()
        } else {
            stack
        }
    }

    private var stack: some View {
        VStack(alignment: .leading, spacing: 14) {
            ForEach(blocks) { block in
                MarkdownBlockView(block: block, onToggleTask: onToggleTask)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .id(MarkdownDocument.anchor(block.id))
            }
        }
    }
}

private struct MarkdownBlockView: View {
    let block: MarkdownBlock
    var onToggleTask: ((Int, Bool) -> Void)?

    var body: some View {
        switch block {
        case .heading(_, let level, let text):
            Text(text)
                .font(Self.headingFont(level))
                .padding(.top, level == 1 ? 12 : 6)
                .accessibilityAddTraits(.isHeader)
                .accessibilityHeading(level == 1 ? .h1 : level == 2 ? .h2 : .h3)
        case .paragraph(_, let text):
            Text(text)
                .font(.body)
                .lineSpacing(3)
        case .list(_, let items):
            MarkdownListView(items: items, onToggleTask: onToggleTask)
        case .quote(_, let text):
            Text(text)
                .font(.body)
                .foregroundStyle(.secondary)
                .lineSpacing(3)
                .padding(.leading, 14)
                .overlay(alignment: .leading) {
                    Capsule()
                        .fill(.tint)
                        .frame(width: 3)
                        .accessibilityHidden(true)
                }
        case .callout(_, let text):
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Image(systemName: "info.circle")
                    .foregroundStyle(.tint)
                    .accessibilityHidden(true)
                Text(text)
                    .font(.body)
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.accentColor.opacity(0.1), in: .rect(cornerRadius: 12))
        case .code(_, let language, let code):
            MarkdownCodeView(language: language, code: code)
        case .table(_, let header, let rows):
            MarkdownTableView(header: header, rows: rows)
        case .rule:
            Divider()
                .padding(.vertical, 6)
        case .toggle(_, let summary, let blocks):
            MarkdownToggleView(summary: summary, blocks: blocks, onToggleTask: onToggleTask)
        case .voiceNote(_, let noteID, let name):
            VoiceEmbedView(noteID: noteID, label: name)
        }
    }

    private static func headingFont(_ level: Int) -> Font {
        switch level {
        case 1: .title2.weight(.bold)
        case 2: .title3.weight(.semibold)
        default: .headline
        }
    }
}

/// Listas, numeradas y de tareas. Con `onToggleTask`, las casillas se marcan
/// desde el lector, como en la web (quien solo lee las ve deshabilitadas).
private struct MarkdownListView: View {
    let items: [MarkdownListItem]
    var onToggleTask: ((Int, Bool) -> Void)?
    @ScaledMetric(relativeTo: .body) private var indent: CGFloat = 20
    @ScaledMetric(relativeTo: .body) private var markerWidth: CGFloat = 22

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(items) { item in
                let done = item.kind == .task(checked: true)
                let row = HStack(alignment: .firstTextBaseline, spacing: 6) {
                    marker(item)
                    Text(item.text)
                        .font(.body)
                        .strikethrough(done)
                        .foregroundStyle(done ? .secondary : .primary)
                        .lineSpacing(3)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(.leading, CGFloat(item.level) * indent)
                if case .task(let checked) = item.kind, let index = item.taskIndex, let onToggleTask {
                    row
                        .contentShape(.rect)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(Text(item.text))
                        .accessibilityValue(checked ? "Completado" : "Pendiente")
                        .accessibilityAddTraits(.isToggle)
                        .accessibilityHint(checked ? "Marcar como pendiente" : "Marcar como completado")
                        .accessibilityAction { onToggleTask(index, !checked) }
                        .sensoryFeedback(trigger: checked) { _, now in now ? .success : .selection }
                } else {
                    row.accessibilityElement(children: .combine)
                }
            }
        }
    }

    @ViewBuilder
    private func marker(_ item: MarkdownListItem) -> some View {
        switch item.kind {
        case .bullet:
            Text(verbatim: ["•", "◦", "▪"][item.level % 3])
                .foregroundStyle(.secondary)
                .frame(width: markerWidth)
                .accessibilityHidden(true)
        case .ordered(let number):
            Text(verbatim: "\(number).")
                .monospacedDigit()
                .foregroundStyle(.secondary)
                .frame(minWidth: markerWidth, alignment: .trailing)
        case .task(let checked):
            if let index = item.taskIndex, let onToggleTask {
                Button {
                    onToggleTask(index, !checked)
                } label: {
                    Image(systemName: checked ? "checkmark.square.fill" : "square")
                        .foregroundStyle(checked ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
                        .frame(width: markerWidth)
                        .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(checked ? "Marcar como pendiente" : "Marcar como completado")
            } else {
                Image(systemName: checked ? "checkmark.square" : "square")
                    .foregroundStyle(checked ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
                    .frame(width: markerWidth)
                    .accessibilityLabel(checked ? "Completado" : "Pendiente")
            }
        }
    }
}

/// Bloque de código monoespaciado; las líneas largas se desplazan de lado.
private struct MarkdownCodeView: View {
    let language: String
    let code: String

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if !language.isEmpty {
                Text(verbatim: language)
                    .font(.caption.monospaced())
                    .foregroundStyle(.secondary)
                    .accessibilityHidden(true)
            }
            ScrollView(.horizontal) {
                Text(verbatim: code.isEmpty ? " " : code)
                    .font(.system(.callout, design: .monospaced))
            }
            .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.fill.tertiary, in: .rect(cornerRadius: 12))
    }
}

/// Tabla simple. Con pocas columnas se ajusta al ancho; con muchas, o con
/// texto de accesibilidad, las columnas tienen ancho fijo y la tabla se desplaza.
private struct MarkdownTableView: View {
    let header: [AttributedString]?
    let rows: [[AttributedString]]
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .subheadline) private var columnWidth: CGFloat = 160

    private var columns: Int {
        max(header?.count ?? 0, rows.map(\.count).max() ?? 0)
    }

    var body: some View {
        Group {
            if columns > 3 || typeSize.isAccessibilitySize {
                ScrollView(.horizontal) {
                    grid(cellWidth: columnWidth)
                        .padding(12)
                }
                .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
            } else {
                grid(cellWidth: nil)
                    .padding(12)
            }
        }
        .overlay {
            RoundedRectangle(cornerRadius: 12)
                .strokeBorder(.quaternary, lineWidth: 1)
        }
    }

    private func grid(cellWidth: CGFloat?) -> some View {
        Grid(alignment: .topLeading, horizontalSpacing: 16, verticalSpacing: 10) {
            if let header {
                GridRow {
                    ForEach(header.indices, id: \.self) { column in
                        cell(header[column], width: cellWidth)
                            .font(.subheadline.weight(.semibold))
                            .accessibilityAddTraits(.isHeader)
                    }
                }
                Divider()
            }
            ForEach(rows.indices, id: \.self) { row in
                GridRow {
                    ForEach(rows[row].indices, id: \.self) { column in
                        cell(rows[row][column], width: cellWidth)
                            .font(.subheadline)
                    }
                }
                if row < rows.count - 1 {
                    Divider()
                }
            }
        }
    }

    @ViewBuilder
    private func cell(_ text: AttributedString, width: CGFloat?) -> some View {
        if let width {
            Text(text).frame(width: width, alignment: .topLeading)
        } else {
            Text(text).frame(maxWidth: .infinity, alignment: .topLeading)
        }
    }
}

/// Desplegable («toggle» de la web): cerrado al abrir el documento.
private struct MarkdownToggleView: View {
    let summary: String
    let blocks: [MarkdownBlock]
    var onToggleTask: ((Int, Bool) -> Void)?
    @State private var isExpanded = false

    var body: some View {
        DisclosureGroup(isExpanded: $isExpanded) {
            MarkdownBlocksView(blocks: blocks, onToggleTask: onToggleTask)
                .padding(.top, 8)
        } label: {
            Text(summary)
                .font(.body.weight(.semibold))
                .foregroundStyle(.primary)
        }
    }
}

// MARK: Texto con formato

/// Formato dentro de un bloque: negrita, cursiva, tachado, código y enlaces.
enum MarkdownInline {
    // Marcas privadas para <u> y <kbd>: sobreviven al lector de Markdown y
    // luego se cambian por subrayado y tecla.
    private static let underlineOpen: Character = "\u{E000}"
    private static let underlineClose: Character = "\u{E001}"
    private static let kbdOpen: Character = "\u{E002}"
    private static let kbdClose: Character = "\u{E003}"

    static func attributed(_ source: String) -> AttributedString {
        // La web guarda los saltos de línea de celdas y títulos como <br> y
        // admite <u> (subrayado) y <kbd> (tecla).
        var text = source.replacing(#/<br\s*/?>/#.ignoresCase(), with: "\n")
        text = text
            .replacing(#/<u>/#.ignoresCase(), with: String(underlineOpen))
            .replacing(#/</u>/#.ignoresCase(), with: String(underlineClose))
            .replacing(#/<kbd>/#.ignoresCase(), with: String(kbdOpen))
            .replacing(#/</kbd>/#.ignoresCase(), with: String(kbdClose))
        let options = AttributedString.MarkdownParsingOptions(
            interpretedSyntax: .inlineOnlyPreservingWhitespace,
            failurePolicy: .returnPartiallyParsedIfPossible
        )
        guard var result = try? AttributedString(markdown: text, options: options) else {
            return AttributedString(stripMarks(text))
        }
        applyMarks(&result, open: underlineOpen, close: underlineClose) { run in
            run.swiftUI.underlineStyle = Text.LineStyle.single
        }
        applyMarks(&result, open: kbdOpen, close: kbdClose) { run in
            run.inlinePresentationIntent = .code
            run.swiftUI.backgroundColor = Color.secondary.opacity(0.15)
        }
        // Como la web, solo se abren enlaces http(s), mailto y tel.
        let unsafe = result.runs.compactMap { run -> Range<AttributedString.Index>? in
            guard let url = run.link else { return nil }
            return isSafe(url) ? nil : run.range
        }
        for range in unsafe {
            result[range].link = nil
        }
        return result
    }

    private static func isSafe(_ url: URL) -> Bool {
        ["http", "https", "mailto", "tel"].contains(url.scheme?.lowercased() ?? "")
    }

    private static func stripMarks(_ text: String) -> String {
        text.filter { ![underlineOpen, underlineClose, kbdOpen, kbdClose].contains($0) }
    }

    /// Aplica `style` entre cada par de marcas y quita las marcas. Una marca sin
    /// pareja se descarta, como el saneador de la web con etiquetas sueltas.
    private static func applyMarks(
        _ string: inout AttributedString,
        open: Character,
        close: Character,
        style: (inout AttributedSubstring) -> Void
    ) {
        while true {
            let characters = Array(string.characters)
            guard let start = characters.firstIndex(of: open) else {
                if let stray = characters.firstIndex(of: close) { remove(at: stray, from: &string) }
                if characters.contains(close) { continue }
                return
            }
            guard let end = characters[(start + 1)...].firstIndex(of: close) else {
                remove(at: start, from: &string)
                continue
            }
            if end > start + 1 {
                let lower = string.characters.index(string.startIndex, offsetBy: start + 1)
                let upper = string.characters.index(string.startIndex, offsetBy: end)
                var slice = string[lower..<upper]
                style(&slice)
                string.replaceSubrange(lower..<upper, with: slice)
            }
            remove(at: end, from: &string)
            remove(at: start, from: &string)
        }
    }

    private static func remove(at offset: Int, from string: inout AttributedString) {
        let index = string.characters.index(string.startIndex, offsetBy: offset)
        string.removeSubrange(index..<string.characters.index(after: index))
    }
}

// MARK: Lectura de bloques

/// Port del lector de bloques de la web (parseBlocks y parseList en
/// activity-app/src/editor/bardo-markdown.js), con los mismos límites.
struct MarkdownParser {
    private static let maxDepth = 12
    private static let maxTableColumns = 128
    private static let maxTableCells = 10_000

    private var nextID = 0
    /// Línea donde empieza lo que se está leyendo (para `blockLines`).
    private var currentLine = 0
    /// Línea de inicio de cada bloque o ítem, por id.
    private(set) var blockLines: [Int: Int] = [:]
    /// Tareas en orden de aparición (también dentro de desplegables).
    private(set) var tasks: [MarkdownListItem] = []

    private mutating func makeID() -> Int {
        nextID += 1
        blockLines[nextID] = currentLine
        return nextID
    }

    /// `offset`: línea del Markdown completo que corresponde a `lines[0]`.
    mutating func parseBlocks(_ lines: [String], depth: Int, offset: Int = 0) -> [MarkdownBlock] {
        if depth >= Self.maxDepth {
            currentLine = offset
            return [.code(id: makeID(), language: "", code: lines.joined(separator: "\n"))]
        }
        var blocks: [MarkdownBlock] = []
        var index = 0

        while index < lines.count {
            let line = lines[index]
            let trimmed = line.mdTrimmed
            if trimmed.isEmpty {
                index += 1
                continue
            }
            currentLine = offset + index

            if let reference = Self.voiceNoteReference(trimmed) {
                blocks.append(.voiceNote(id: makeID(), noteID: reference.id, name: reference.name))
                index += 1
                continue
            }

            if let fence = Self.fence(line) {
                var code: [String] = []
                index += 1
                while index < lines.count && !Self.closes(lines[index], fence: fence) {
                    code.append(lines[index])
                    index += 1
                }
                if index < lines.count { index += 1 }
                blocks.append(.code(id: makeID(), language: fence.language, code: code.joined(separator: "\n")))
                continue
            }

            if Self.opensDetails(line) {
                var collected: [String] = []
                var open = 0
                while index < lines.count {
                    let current = lines[index]
                    open += Self.occurrences(of: "<details", in: current)
                    open -= Self.occurrences(of: "</details>", in: current)
                    collected.append(current)
                    index += 1
                    if open <= 0 { break }
                }
                let start = offset + index - collected.count
                let (summary, content, skipped) = Self.splitDetails(collected.joined(separator: "\n"))
                let inner = parseBlocks(content.components(separatedBy: "\n"), depth: depth + 1, offset: start + skipped)
                currentLine = start
                blocks.append(.toggle(id: makeID(), summary: summary, blocks: inner))
                continue
            }

            if Self.hasUnescapedPipe(line), index + 1 < lines.count, Self.isTableSeparator(lines[index + 1]) {
                let start = index
                let header = Self.splitTableRow(line)
                index += 2
                var rows: [[String]] = []
                while index < lines.count, !lines[index].mdTrimmed.isEmpty, Self.hasUnescapedPipe(lines[index]) {
                    rows.append(Self.splitTableRow(lines[index]))
                    index += 1
                }
                let columns = rows.reduce(header.count) { max($0, $1.count) }
                // Una tabla enorme se muestra como texto, igual que en la web.
                if columns > Self.maxTableColumns || columns * (rows.count + 1) > Self.maxTableCells {
                    blocks.append(.code(id: makeID(), language: "", code: lines[start..<index].joined(separator: "\n")))
                    continue
                }
                let pad: ([String]) -> [AttributedString] = { cells in
                    (0..<columns).map { MarkdownInline.attributed($0 < cells.count ? cells[$0] : "") }
                }
                let head = header.allSatisfy(\.isEmpty) ? nil : pad(header)
                blocks.append(.table(id: makeID(), header: head, rows: rows.map(pad)))
                continue
            }

            if let heading = Self.heading(trimmed) {
                if !heading.text.isEmpty {
                    blocks.append(.heading(id: makeID(), level: heading.level, text: MarkdownInline.attributed(heading.text)))
                }
                index += 1
                continue
            }

            if Self.isRule(trimmed) {
                blocks.append(.rule(id: makeID()))
                index += 1
                continue
            }

            if Self.isQuote(line) {
                var quote: [String] = []
                while index < lines.count && Self.isQuote(lines[index]) {
                    quote.append(Self.stripQuote(lines[index]))
                    index += 1
                }
                if let first = quote.first, Self.isCalloutMarker(first) {
                    let content = quote.dropFirst().joined(separator: "\n").mdTrimmed
                    blocks.append(.callout(id: makeID(), text: MarkdownInline.attributed(content)))
                } else {
                    let content = quote.joined(separator: "\n").mdTrimmed
                    blocks.append(.quote(id: makeID(), text: MarkdownInline.attributed(content)))
                }
                continue
            }

            if Self.listItem(line) != nil {
                let (items, next) = parseList(lines, start: index, offset: offset)
                currentLine = offset + index
                if !items.isEmpty {
                    blocks.append(.list(id: makeID(), items: items))
                }
                index = max(next, index + 1)
                continue
            }

            var paragraph = [trimmed]
            index += 1
            while index < lines.count, !lines[index].mdTrimmed.isEmpty, !Self.isBlockStart(lines, index) {
                paragraph.append(lines[index].mdTrimmed)
                index += 1
            }
            blocks.append(.paragraph(id: makeID(), text: MarkdownInline.attributed(paragraph.joined(separator: "\n"))))
        }

        return blocks
    }

    // MARK: Listas

    private struct RawItem {
        enum Kind { case bullet, ordered, task }
        let level: Int
        let kind: Kind
        let checked: Bool
        var text: String
        let width: Int
        let number: Int
        let blankBefore: Bool
        var display = 0
        var line = 0
    }

    private mutating func parseList(_ lines: [String], start: Int, offset: Int) -> ([MarkdownListItem], Int) {
        var items: [RawItem] = []
        var widths: [Int] = []
        var index = start
        var blankBefore = false

        while index < lines.count {
            let line = lines[index]
            if line.mdTrimmed.isEmpty {
                // Lista «suelta»: sigue si la próxima línea con texto es otro ítem.
                var next = index + 1
                while next < lines.count && lines[next].mdTrimmed.isEmpty { next += 1 }
                if next < lines.count, Self.listItem(lines[next]) != nil, Self.fence(lines[next]) == nil {
                    index = next
                    blankBefore = true
                    continue
                }
                break
            }

            guard let match = Self.listItem(line) else {
                // Una línea con sangría continúa el ítem anterior.
                if !items.isEmpty, Self.indentWidth(line) > 0, !Self.isBlockStart(lines, index) {
                    items[items.count - 1].text += "\n" + line.mdTrimmed
                    index += 1
                    continue
                }
                break
            }

            while let last = widths.last, match.width < last { widths.removeLast() }
            if widths.last.map({ match.width > $0 }) ?? true { widths.append(match.width) }
            let level = widths.count - 1

            var kind: RawItem.Kind = match.marker.first?.isNumber == true ? .ordered : .bullet
            var checked = false
            var text = match.text
            if kind == .bullet, let task = Self.taskPrefix(text) {
                kind = .task
                checked = task.checked
                text = task.text
            }
            let number = kind == .ordered ? Int(match.marker.dropLast()) ?? 1 : 0
            items.append(RawItem(level: level, kind: kind, checked: checked, text: text, width: match.width, number: number, blankBefore: blankBefore, line: offset + index))
            blankBefore = false
            index += 1
        }

        Self.assignNumbers(&items)
        var result: [MarkdownListItem] = []
        for item in items {
            let kind: MarkdownListItem.Kind = switch item.kind {
            case .bullet: .bullet
            case .ordered: .ordered(item.display)
            case .task: .task(checked: item.checked)
            }
            currentLine = item.line
            var parsed = MarkdownListItem(id: makeID(), level: item.level, kind: kind, text: MarkdownInline.attributed(item.text.mdTrimmed))
            parsed.line = item.line
            if item.kind == .task {
                parsed.taskIndex = tasks.count
                tasks.append(parsed)
            }
            result.append(parsed)
        }
        return (result, index)
    }

    /// La primera lista numerada conserva su número inicial; un número fuera de
    /// secuencia reinicia, y repetir el mismo número («1. 1. 1.») continúa.
    private static func assignNumbers(_ items: inout [RawItem]) {
        var state: [Int: (ordered: Bool, display: Int, raw: Int)] = [:]
        for index in items.indices {
            let item = items[index]
            state = state.filter { $0.key <= item.level }
            guard item.kind == .ordered else {
                state[item.level] = (false, 0, 0)
                continue
            }
            guard let previous = state[item.level], previous.ordered else {
                state[item.level] = (true, item.number, item.number)
                items[index].display = item.number
                continue
            }
            var display = previous.display + 1
            if item.number != display && (item.blankBefore || item.number != previous.raw) {
                display = item.number
            }
            state[item.level] = (true, display, item.number)
            items[index].display = display
        }
    }

    // MARK: Reconocer líneas

    struct Fence {
        let character: Character
        let length: Int
        let language: String
    }

    static func indentWidth(_ line: String) -> Int {
        line.prefix { $0 == " " || $0 == "\t" }.reduce(0) { $0 + ($1 == "\t" ? 4 : 1) }
    }

    static func fence(_ line: String) -> Fence? {
        let body = line.drop { $0.isWhitespace }
        guard let first = body.first, first == "`" || first == "~" else { return nil }
        let run = body.prefix { $0 == first }.count
        guard run >= 3 else { return nil }
        let rest = body.dropFirst(run).trimmingCharacters(in: .whitespaces)
        guard !rest.contains(where: { $0.isWhitespace || $0 == "`" }) else { return nil }
        return Fence(character: first, length: run, language: rest)
    }

    static func closes(_ line: String, fence: Fence) -> Bool {
        let trimmed = line.mdTrimmed
        return trimmed.count >= fence.length && trimmed.allSatisfy { $0 == fence.character }
    }

    static func heading(_ trimmed: String) -> (level: Int, text: String)? {
        let hashes = trimmed.prefix { $0 == "#" }.count
        guard (1...6).contains(hashes) else { return nil }
        let rest = trimmed.dropFirst(hashes)
        guard rest.first.map(\.isWhitespace) ?? true else { return nil }
        var text = rest.trimmingCharacters(in: .whitespaces)
        let closing = text.reversed().prefix { $0 == "#" }.count
        if closing > 0, closing < text.count {
            let before = text.dropLast(closing)
            if before.last?.isWhitespace == true {
                text = before.trimmingCharacters(in: .whitespaces)
            }
        }
        // Como en la web, del cuarto nivel en adelante se muestran como el tercero.
        return (min(hashes, 3), text)
    }

    static func isRule(_ trimmed: String) -> Bool {
        guard let first = trimmed.first, "-*_".contains(first) else { return false }
        var count = 0
        for character in trimmed {
            if character == first {
                count += 1
            } else if character != " " && character != "\t" {
                return false
            }
        }
        return count >= 3
    }

    static func isQuote(_ line: String) -> Bool {
        line.drop { $0.isWhitespace }.first == ">"
    }

    static func stripQuote(_ line: String) -> String {
        var rest = line.drop { $0.isWhitespace }.dropFirst()
        if rest.first == " " || rest.first == "\t" { rest = rest.dropFirst() }
        return String(rest)
    }

    /// «[!NOTE]» en la primera línea de una cita: es un destacado.
    static func isCalloutMarker(_ line: String) -> Bool {
        let text = line.mdTrimmed
        guard text.hasPrefix("[!"), text.hasSuffix("]"), text.count > 3 else { return false }
        return text.dropFirst(2).dropLast().allSatisfy { $0.isLetter || $0.isNumber || $0 == "_" }
    }

    static func listItem(_ line: String) -> (width: Int, marker: String, text: String)? {
        let leading = line.prefix { $0 == " " || $0 == "\t" }
        let rest = line.dropFirst(leading.count)
        guard let first = rest.first else { return nil }
        let marker: String
        if "-*+".contains(first) {
            marker = String(first)
        } else {
            let digits = rest.prefix { $0.isASCII && $0.isNumber }
            guard (1...9).contains(digits.count) else { return nil }
            let delimiter = rest.dropFirst(digits.count).first
            guard delimiter == "." || delimiter == ")" else { return nil }
            marker = String(digits) + String(delimiter ?? ".")
        }
        let after = rest.dropFirst(marker.count)
        if after.isEmpty {
            return (indentWidth(line), marker, "")
        }
        guard after.first?.isWhitespace == true else { return nil }
        return (indentWidth(line), marker, String(after.drop { $0.isWhitespace }))
    }

    /// «[x] texto» o «[ ] texto» al comienzo de un ítem con viñeta.
    static func taskPrefix(_ text: String) -> (checked: Bool, text: String)? {
        let characters = Array(text.prefix(4))
        guard characters.count >= 3, characters[0] == "[", characters[2] == "]",
              [" ", "x", "X"].contains(characters[1]) else { return nil }
        let rest = text.dropFirst(3)
        guard rest.isEmpty || rest.first?.isWhitespace == true else { return nil }
        return (characters[1] != " ", String(rest.drop { $0.isWhitespace }))
    }

    static func opensDetails(_ line: String) -> Bool {
        let body = line.drop { $0.isWhitespace }.lowercased()
        guard body.hasPrefix("<details") else { return false }
        guard let next = body.dropFirst("<details".count).first else { return true }
        return !(next.isLetter || next.isNumber || next == "_")
    }

    static func occurrences(of needle: String, in line: String) -> Int {
        line.lowercased().components(separatedBy: needle).count - 1
    }

    /// Separa «<details><summary>…</summary> cuerpo </details>» en resumen y
    /// cuerpo. `skipped`: cuántas líneas hay antes del cuerpo.
    private static func splitDetails(_ source: String) -> (summary: String, content: String, skipped: Int) {
        var content = source[...]
        if let open = content.range(of: "<details", options: .caseInsensitive),
           let close = content[open.upperBound...].firstIndex(of: ">") {
            content = content[content.index(after: close)...]
        }
        if let end = content.range(of: "</details>", options: [.caseInsensitive, .backwards]) {
            content = content[..<end.lowerBound]
        }
        var summary = "Detalles"
        let leading = content.drop { $0.isWhitespace }
        if leading.lowercased().hasPrefix("<summary>"),
           let end = leading.range(of: "</summary>", options: .caseInsensitive) {
            let raw = leading[leading.index(leading.startIndex, offsetBy: "<summary>".count)..<end.lowerBound]
            let text = decodeEntities(String(raw)).split(whereSeparator: \.isWhitespace).joined(separator: " ")
            if !text.isEmpty { summary = text }
            content = leading[end.upperBound...]
        }
        let skipped = source[source.startIndex..<content.startIndex].reduce(0) { $1 == "\n" ? $0 + 1 : $0 }
        return (summary, String(content), skipped)
    }

    private static func decodeEntities(_ text: String) -> String {
        text.replacingOccurrences(of: "&lt;", with: "<")
            .replacingOccurrences(of: "&gt;", with: ">")
            .replacingOccurrences(of: "&quot;", with: "\"")
            .replacingOccurrences(of: "&#39;", with: "'")
            .replacingOccurrences(of: "&amp;", with: "&")
    }

    /// «[Nombre](bardo-voice:id)» solo en su línea: devuelve el nombre.
    static func voiceNote(_ trimmed: String) -> String? {
        voiceNoteReference(trimmed)?.name
    }

    /// «[Nombre](bardo-voice:id)» solo en su línea: el id de la nota y su nombre.
    static func voiceNoteReference(_ trimmed: String) -> (id: String, name: String)? {
        guard trimmed.count <= 400, trimmed.hasPrefix("["), trimmed.hasSuffix(")"),
              let marker = trimmed.range(of: "](bardo-voice:") else { return nil }
        let id = trimmed[marker.upperBound..<trimmed.index(before: trimmed.endIndex)]
        guard (1...128).contains(id.count),
              id.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_" || $0 == "-") }) else { return nil }
        let raw = trimmed[trimmed.index(after: trimmed.startIndex)..<marker.lowerBound]
        let name = String(raw)
            .replacingOccurrences(of: "\\[", with: "[")
            .replacingOccurrences(of: "\\]", with: "]")
            .replacingOccurrences(of: "\\\\", with: "\\")
            .mdTrimmed
        return (String(id), name.isEmpty ? "Nota de voz" : name)
    }

    // MARK: Tablas

    static func hasUnescapedPipe(_ line: String) -> Bool {
        var previous: Character?
        for character in line {
            if character == "|" && previous != "\\" { return true }
            previous = character
        }
        return false
    }

    static func isTableSeparator(_ line: String) -> Bool {
        guard line.contains("-") else { return false }
        let cells = splitTableRow(line)
        return !cells.isEmpty && cells.allSatisfy { cell in
            var body = Substring(cell)
            if body.hasPrefix(":") { body = body.dropFirst() }
            if body.hasSuffix(":") { body = body.dropLast() }
            return body.count >= 3 && body.allSatisfy { $0 == "-" }
        }
    }

    private static func splitTableRow(_ line: String) -> [String] {
        var row = Substring(line.mdTrimmed)
        if row.hasPrefix("|") { row = row.dropFirst() }
        if row.hasSuffix("|") && !row.hasSuffix("\\|") { row = row.dropLast() }
        var cells: [String] = []
        var current = ""
        var iterator = row.makeIterator()
        while let character = iterator.next() {
            if character == "\\" {
                // «\|» queda escapado para el formato inline.
                current.append(character)
                if let next = iterator.next() { current.append(next) }
                continue
            }
            if character == "|" {
                cells.append(current.mdTrimmed)
                current = ""
                continue
            }
            current.append(character)
        }
        cells.append(current.mdTrimmed)
        return cells
    }

    static func isBlockStart(_ lines: [String], _ index: Int) -> Bool {
        let line = lines[index]
        let trimmed = line.mdTrimmed
        return fence(line) != nil
            || heading(trimmed) != nil
            || isQuote(line)
            || isRule(trimmed)
            || listItem(line) != nil
            || opensDetails(line)
            || voiceNote(trimmed) != nil
            || (hasUnescapedPipe(line) && index + 1 < lines.count && isTableSeparator(lines[index + 1]))
    }
}

extension String {
    var mdTrimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}

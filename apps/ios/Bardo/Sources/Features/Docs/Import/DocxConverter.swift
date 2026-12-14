import Foundation

/// Word (.docx) a Markdown, sin bibliotecas: el ZIP con ZipReader y el XML con
/// XMLParser. Sigue lo que hace la web (mammoth + turndown): títulos por
/// estilo, listas por numeración, negrita, cursiva, tachado, enlaces, tablas y
/// una nota en lugar de cada imagen.
nonisolated enum DocxConverter {
    static func markdown(from data: Data, title: String) throws -> String {
        let zip = try ZipReader(data)
        var files = try zip.extract([
            "_rels/.rels", "word/document.xml", "word/styles.xml", "word/numbering.xml", "word/_rels/document.xml.rels",
        ])
        // La parte principal suele ser word/document.xml; si el paquete dice otra, se usa esa.
        var main = "word/document.xml"
        if let packageRels = files["_rels/.rels"], let target = try? relationships(packageRels).officeDocument {
            main = target.hasPrefix("/") ? String(target.dropFirst()) : target
        }
        if files[main] == nil, main != "word/document.xml" {
            let directory = (main as NSString).deletingLastPathComponent
            let relsPath = "\(directory)/_rels/\((main as NSString).lastPathComponent).rels"
            let extra = try zip.extract([main, relsPath, "\(directory)/styles.xml", "\(directory)/numbering.xml"])
            files.merge(extra) { $1 }
            files["word/_rels/document.xml.rels"] = extra[relsPath]
            files["word/styles.xml"] = extra["\(directory)/styles.xml"] ?? files["word/styles.xml"]
            files["word/numbering.xml"] = extra["\(directory)/numbering.xml"] ?? files["word/numbering.xml"]
        }
        guard let document = files[main] else { throw ZipReader.invalidDocx }

        let styles = (try? files["word/styles.xml"].map(styleNames)) ?? [:]
        let numbering = (try? files["word/numbering.xml"].map(numberingFormats)) ?? [:]
        let links = (try? files["word/_rels/document.xml.rels"].map { try relationships($0).hyperlinks }) ?? [:]

        let events: [XMLEvent]
        do {
            events = try XMLEvents.parse(document)
        } catch {
            throw ImportError.unreadable("documento Word")
        }
        var builder = DocxBodyBuilder(styles: styles, numbering: numbering, links: links)
        builder.consume(events)
        let markdown = builder.render()
            .replacingOccurrences(of: #"\n{3,}"#, with: "\n\n", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if markdown.isEmpty { throw ImportError.emptyDocx }
        return DocumentImporter.ensureDocumentTitle(markdown, title: title)
    }

    // MARK: Partes auxiliares

    /// styleId → nombre («heading 1», «Title»…).
    static func styleNames(_ data: Data) throws -> [String: String] {
        var result: [String: String] = [:]
        var current: String?
        for event in try XMLEvents.parse(data) {
            guard case .start(let name, let attributes) = event else { continue }
            switch local(name) {
            case "style": current = attribute(attributes, "styleId")
            case "name": if let current, let value = attribute(attributes, "val") { result[current] = value }
            default: break
            }
        }
        return result
    }

    /// numId → (nivel → formato: «bullet», «decimal»…).
    static func numberingFormats(_ data: Data) throws -> [String: [Int: String]] {
        var abstract: [String: [Int: String]] = [:]
        var numToAbstract: [String: String] = [:]
        var currentAbstract: String?
        var currentNum: String?
        var currentLevel: Int?
        for event in try XMLEvents.parse(data) {
            switch event {
            case .start(let name, let attributes):
                switch local(name) {
                case "abstractNum": currentAbstract = attribute(attributes, "abstractNumId")
                case "num": currentNum = attribute(attributes, "numId")
                case "lvl": currentLevel = attribute(attributes, "ilvl").flatMap(Int.init)
                case "numFmt":
                    if let currentAbstract, let currentLevel, let value = attribute(attributes, "val") {
                        abstract[currentAbstract, default: [:]][currentLevel] = value
                    }
                case "abstractNumId":
                    if let currentNum, let value = attribute(attributes, "val") { numToAbstract[currentNum] = value }
                default: break
                }
            case .end(let name):
                switch local(name) {
                case "abstractNum": currentAbstract = nil
                case "num": currentNum = nil
                case "lvl": currentLevel = nil
                default: break
                }
            case .text: break
            }
        }
        return numToAbstract.compactMapValues { abstract[$0] }
    }

    struct Relationships {
        var hyperlinks: [String: String] = [:]
        var officeDocument: String?
    }

    static func relationships(_ data: Data) throws -> Relationships {
        var result = Relationships()
        for event in try XMLEvents.parse(data) {
            guard case .start(let name, let attributes) = event, local(name) == "Relationship",
                  let id = attributes["Id"], let target = attributes["Target"] else { continue }
            let type = attributes["Type"] ?? ""
            if type.hasSuffix("/hyperlink") {
                result.hyperlinks[id] = target
            } else if type.hasSuffix("/officeDocument") {
                result.officeDocument = target
            }
        }
        return result
    }

    static func local(_ name: String) -> String {
        name.split(separator: ":").last.map(String.init) ?? name
    }

    /// Atributo por nombre local («w:val» → «val»); con `prefix`, solo ese prefijo.
    static func attribute(_ attributes: [String: String], _ name: String, prefix: String? = nil) -> String? {
        if let prefix { return attributes["\(prefix):\(name)"] }
        if let value = attributes["w:\(name)"] ?? attributes[name] { return value }
        return attributes.first { local($0.key) == name }?.value
    }

    /// Solo direcciones web, correo y teléfono (como los enlaces del editor).
    static func safeLink(_ target: String) -> String? {
        let trimmed = target.trimmingCharacters(in: .whitespacesAndNewlines)
        let lower = trimmed.lowercased()
        guard lower.hasPrefix("http://") || lower.hasPrefix("https://") || lower.hasPrefix("mailto:") || lower.hasPrefix("tel:") else { return nil }
        guard !trimmed.contains(where: { $0.isWhitespace }) else { return nil }
        return trimmed.replacingOccurrences(of: "(", with: "%28").replacingOccurrences(of: ")", with: "%29")
    }
}

// MARK: Cuerpo del documento

nonisolated struct DocxBodyBuilder {
    struct Run {
        var text = ""
        var bold = false
        var italic = false
        var strike = false
        var link: String?
        /// Markdown ya armado (la nota de una imagen): no se escapa.
        var raw = false
    }

    struct Paragraph {
        var style: String?
        var numID: String?
        var level = 0
        var runs: [Run] = []
    }

    enum Block {
        case paragraph(Paragraph)
        case table([[String]])
    }

    let styles: [String: String]
    let numbering: [String: [Int: String]]
    let links: [String: String]

    var blocks: [Block] = []
    var paragraphs: [Paragraph] = []
    var run: Run?
    var inParagraphProperties = false
    var inRunProperties = false
    var inNumbering = false
    var capturingText = false
    var link: String?
    var image: (active: Bool, alt: String?) = (false, nil)
    /// Tablas abiertas (una tabla dentro de otra se aplana en su celda).
    var tables: [[[String]]] = []
    var cell: [String]?

    init(styles: [String: String], numbering: [String: [Int: String]], links: [String: String]) {
        self.styles = styles
        self.numbering = numbering
        self.links = links
    }

    mutating func consume(_ events: [XMLEvent]) {
        for event in events {
            switch event {
            case .start(let name, let attributes): start(DocxConverter.local(name), attributes)
            case .end(let name): end(DocxConverter.local(name))
            case .text(let text): if capturingText, run != nil { run?.text += text }
            }
        }
    }

    private static func isOn(_ attributes: [String: String]) -> Bool {
        guard let value = DocxConverter.attribute(attributes, "val")?.lowercased() else { return true }
        return !["0", "false", "none", "off"].contains(value)
    }

    private mutating func start(_ name: String, _ attributes: [String: String]) {
        switch name {
        case "tbl":
            tables.append([])
        case "tr":
            if !tables.isEmpty { tables[tables.count - 1].append([]) }
        case "tc":
            if tables.count == 1 { cell = [] }
        case "p":
            paragraphs.append(Paragraph())
        case "pPr":
            inParagraphProperties = true
        case "pStyle":
            if inParagraphProperties, !paragraphs.isEmpty {
                paragraphs[paragraphs.count - 1].style = DocxConverter.attribute(attributes, "val")
            }
        case "numPr":
            inNumbering = inParagraphProperties
        case "ilvl":
            if inNumbering, !paragraphs.isEmpty {
                paragraphs[paragraphs.count - 1].level = DocxConverter.attribute(attributes, "val").flatMap(Int.init) ?? 0
            }
        case "numId":
            if inNumbering, !paragraphs.isEmpty {
                paragraphs[paragraphs.count - 1].numID = DocxConverter.attribute(attributes, "val")
            }
        case "r":
            run = Run(link: link)
        case "rPr":
            inRunProperties = run != nil && !inParagraphProperties
        case "b":
            if inRunProperties { run?.bold = Self.isOn(attributes) }
        case "i":
            if inRunProperties { run?.italic = Self.isOn(attributes) }
        case "strike", "dstrike":
            if inRunProperties { run?.strike = Self.isOn(attributes) }
        case "t":
            capturingText = run != nil
        case "tab":
            if run != nil, !inRunProperties, !inParagraphProperties { run?.text += "\t" }
        case "br", "cr":
            if run != nil, !inRunProperties { run?.text += "\n" }
        case "hyperlink":
            let id = DocxConverter.attribute(attributes, "id", prefix: "r")
                ?? attributes.first { DocxConverter.local($0.key) == "id" && !$0.key.hasPrefix("w:") }?.value
            link = id.flatMap { links[$0] }.flatMap(DocxConverter.safeLink)
            run?.link = link
        case "drawing", "pict":
            image = (true, nil)
        case "docPr":
            if image.active {
                let alt = (attributes["descr"] ?? attributes["title"])?.trimmingCharacters(in: .whitespacesAndNewlines)
                image.alt = alt?.isEmpty == false ? alt : nil
            }
        default:
            break
        }
    }

    private mutating func end(_ name: String) {
        switch name {
        case "t":
            capturingText = false
        case "pPr":
            inParagraphProperties = false
            inNumbering = false
        case "numPr":
            inNumbering = false
        case "rPr":
            inRunProperties = false
        case "r":
            if let finished = run, !paragraphs.isEmpty { paragraphs[paragraphs.count - 1].runs.append(finished) }
            run = nil
        case "hyperlink":
            link = nil
        case "drawing", "pict":
            if image.active {
                let note = image.alt.map { "*Imagen: \(DocxInline.escape($0))*" } ?? "*Imagen omitida por Bardo*"
                let imageRun = Run(text: note, link: nil, raw: true)
                if run != nil, !paragraphs.isEmpty {
                    // Va antes del texto del mismo tramo, en su propio tramo.
                    if let current = run, !current.text.isEmpty { paragraphs[paragraphs.count - 1].runs.append(current) }
                    paragraphs[paragraphs.count - 1].runs.append(imageRun)
                    run?.text = ""
                } else if !paragraphs.isEmpty {
                    paragraphs[paragraphs.count - 1].runs.append(imageRun)
                }
            }
            image = (false, nil)
        case "p":
            guard let paragraph = paragraphs.popLast() else { return }
            finish(paragraph, nested: !paragraphs.isEmpty)
        case "tc":
            if tables.count == 1, let finished = cell, !tables[0].isEmpty {
                tables[0][tables[0].count - 1].append(finished.joined(separator: " "))
            }
            if tables.count == 1 { cell = nil }
        case "tbl":
            guard let table = tables.popLast() else { return }
            if tables.isEmpty, !table.isEmpty { blocks.append(.table(table)) }
        default:
            break
        }
    }

    private mutating func finish(_ paragraph: Paragraph, nested: Bool) {
        if !tables.isEmpty {
            let text = DocxInline.render(paragraph.runs).replacingOccurrences(of: "\n", with: " ")
            if !text.isEmpty { cell?.append(text) }
            return
        }
        // Un cuadro de texto dentro de un párrafo: queda como su propio párrafo.
        blocks.append(.paragraph(paragraph))
        _ = nested
    }

    // MARK: Markdown

    func render() -> String {
        var output = ""
        var previousWasList = false
        var orderedCounters: [String: [Int: Int]] = [:]
        for block in blocks {
            let (text, isList) = renderBlock(block, counters: &orderedCounters)
            guard !text.isEmpty else { continue }
            if !isList { orderedCounters.removeAll() }
            if !output.isEmpty { output += previousWasList && isList ? "\n" : "\n\n" }
            output += text
            previousWasList = isList
        }
        return output
    }

    private func renderBlock(_ block: Block, counters: inout [String: [Int: Int]]) -> (String, Bool) {
        switch block {
        case .table(let rows):
            return (Self.table(rows), false)
        case .paragraph(let paragraph):
            let text = DocxInline.render(paragraph.runs)
            guard !text.isEmpty else { return ("", false) }
            let styleName = (paragraph.style.flatMap { styles[$0] } ?? paragraph.style ?? "").lowercased()
            if let numID = paragraph.numID, numID != "0" {
                let level = min(max(paragraph.level, 0), 8)
                let format = numbering[numID]?[level] ?? "bullet"
                let indent = String(repeating: "    ", count: level)
                let body = text.replacingOccurrences(of: "\n", with: "\n\(indent)    ")
                if format == "bullet" || format == "none" {
                    return ("\(indent)- \(body)", true)
                }
                var levels = counters[numID] ?? [:]
                let number = (levels[level] ?? 0) + 1
                levels[level] = number
                for deeper in levels.keys where deeper > level { levels[deeper] = nil }
                counters[numID] = levels
                return ("\(indent)\(number). \(body)", true)
            }
            if let heading = Self.headingLevel(styleName: styleName, styleID: paragraph.style) {
                return ("\(String(repeating: "#", count: heading)) \(text.replacingOccurrences(of: "\n", with: " "))", false)
            }
            if styleName == "quote" || styleName == "intense quote" {
                return (text.split(separator: "\n", omittingEmptySubsequences: false).map { "> \($0)" }.joined(separator: "\n"), false)
            }
            return (text, false)
        }
    }

    static func headingLevel(styleName: String, styleID: String?) -> Int? {
        if styleName == "title" { return 1 }
        if let match = styleName.firstMatch(of: /^heading\s*([1-6])$/), let level = Int(match.1) { return level }
        if let styleID, let match = styleID.firstMatch(of: /^[Hh]eading([1-6])$/), let level = Int(match.1) { return level }
        return nil
    }

    static func table(_ rows: [[String]]) -> String {
        let columns = rows.map(\.count).max() ?? 0
        guard columns > 0 else { return "" }
        func line(_ cells: [String]) -> String {
            let padded = cells + Array(repeating: "", count: columns - cells.count)
            return "| " + padded.map { $0.replacingOccurrences(of: "|", with: "\\|") }.joined(separator: " | ") + " |"
        }
        var lines = [line(rows[0]), "| " + Array(repeating: "---", count: columns).joined(separator: " | ") + " |"]
        lines += rows.dropFirst().map(line)
        return lines.joined(separator: "\n")
    }
}

// MARK: Texto con formato

nonisolated enum DocxInline {
    /// Escapa lo que el Markdown interpretaría (como turndown).
    static func escape(_ text: String) -> String {
        var result = ""
        var previous: Character?
        for character in text {
            switch character {
            case "\\", "*", "_", "`", "[", "]":
                result.append("\\")
            case "~" where previous == "~":
                result.append("\\")
            default:
                break
            }
            result.append(character)
            previous = character
        }
        return result.replacingOccurrences(of: #"<(?=[A-Za-z/!?])"#, with: "\\\\<", options: .regularExpression)
    }

    /// Escapa el inicio de una línea que se leería como bloque (título, cita, lista).
    static func escapeLineStart(_ line: String) -> String {
        if let match = line.firstMatch(of: /^(\s*)([0-9]+)\.(\s)/) {
            return "\(match.1)\(match.2)\\.\(match.3)" + String(line[match.range.upperBound...])
        }
        if line.firstMatch(of: /^\s*(#{1,6}\s|>|[-+]\s|={3,})/) != nil {
            let indent = line.prefix { $0 == " " || $0 == "\t" }
            return String(indent) + "\\" + String(line.dropFirst(indent.count))
        }
        return line
    }

    /// Tramos de un párrafo a Markdown: une los que tienen el mismo formato y
    /// deja los espacios fuera de los marcadores.
    static func render(_ runs: [DocxBodyBuilder.Run]) -> String {
        var groups: [DocxBodyBuilder.Run] = []
        for run in runs where !run.text.isEmpty {
            if let last = groups.last, !last.raw, !run.raw, last.bold == run.bold, last.italic == run.italic,
               last.strike == run.strike, last.link == run.link {
                groups[groups.count - 1].text += run.text
            } else {
                groups.append(run)
            }
        }
        var output = ""
        var index = 0
        while index < groups.count {
            let link = groups[index].link
            var segment = ""
            while index < groups.count, groups[index].link == link {
                segment += format(groups[index])
                index += 1
            }
            if let link, !segment.trimmingCharacters(in: .whitespaces).isEmpty {
                let leading = segment.prefix { $0 == " " }
                let trailing = segment.reversed().prefix { $0 == " " }
                let inner = segment.trimmingCharacters(in: .whitespaces)
                output += leading + "[\(inner)](\(link))" + String(trailing)
            } else {
                output += segment
            }
        }
        let collapsed = output.replacingOccurrences(of: #"[ \t]+"#, with: " ", options: .regularExpression)
        return collapsed
            .split(separator: "\n", omittingEmptySubsequences: false)
            .map { escapeLineStart($0.trimmingCharacters(in: .whitespaces)) }
            .joined(separator: "\n")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func format(_ run: DocxBodyBuilder.Run) -> String {
        if run.raw { return run.text }
        let text = escape(run.text)
        let leading = text.prefix { $0 == " " || $0 == "\t" }
        let trailing = String(text.reversed().prefix { $0 == " " || $0 == "\t" })
        var inner = text.trimmingCharacters(in: CharacterSet(charactersIn: " \t"))
        guard !inner.isEmpty, !inner.contains("\n") || !(run.bold || run.italic || run.strike) else { return text }
        if run.strike { inner = "~~\(inner)~~" }
        if run.italic { inner = "*\(inner)*" }
        if run.bold { inner = "**\(inner)**" }
        return leading + inner + trailing
    }
}

// MARK: XML

nonisolated enum XMLEvent: Equatable {
    case start(String, [String: String])
    case end(String)
    case text(String)
}

/// Lee un XML entero como una lista de eventos (sin entidades externas).
nonisolated final class XMLEvents: NSObject, XMLParserDelegate {
    private var events: [XMLEvent] = []

    static func parse(_ data: Data) throws -> [XMLEvent] {
        let collector = XMLEvents()
        let parser = XMLParser(data: data)
        parser.shouldResolveExternalEntities = false
        parser.shouldProcessNamespaces = false
        parser.delegate = collector
        guard parser.parse() else { throw parser.parserError ?? ImportError.generic }
        return collector.events
    }

    func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?,
                qualifiedName qName: String?, attributes attributeDict: [String: String] = [:]) {
        events.append(.start(elementName, attributeDict))
    }

    func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName qName: String?) {
        events.append(.end(elementName))
    }

    func parser(_ parser: XMLParser, foundCharacters string: String) {
        if case .text(let previous) = events.last {
            events[events.count - 1] = .text(previous + string)
        } else {
            events.append(.text(string))
        }
    }
}

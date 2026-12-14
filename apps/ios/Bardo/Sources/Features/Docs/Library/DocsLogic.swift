import Foundation

// Reglas de Documentos sin interfaz, portadas de la web para que se comporten
// igual (y se puedan probar): nombres de archivo, textos de error, el Markdown
// de un documento, la huella de las actas y cómo se mezcla el historial.

// MARK: Nombres de archivo

enum DocsFileNames {
    /// Nombre de exportación del servidor (export-format.js, `exportFileName`):
    /// sin caracteres prohibidos en archivos, espacios simples, sin puntos ni
    /// espacios al final y hasta 96 puntos de código. Conserva tildes y ñ.
    static func exportStem(_ value: String?) -> String {
        let raw = (value?.isEmpty == false ? value! : "documento").precomposedStringWithCanonicalMapping
        let forbidden = Set("<>:\"/\\|?*".unicodeScalars)
        var scalars = String.UnicodeScalarView()
        for scalar in raw.unicodeScalars {
            if forbidden.contains(scalar) || scalar.value < 0x20 || scalar.value == 0x7F { continue }
            scalars.append(scalar)
        }
        // \s+ → un espacio, y recorte.
        let collapsed = String(scalars)
            .split(whereSeparator: { $0.isWhitespace })
            .joined(separator: " ")
        var trimmed = Substring(collapsed)
        while let last = trimmed.last, last == "." || last == " " { trimmed = trimmed.dropLast() }
        let limited = String(String.UnicodeScalarView(trimmed.unicodeScalars.prefix(96)))
        return limited.isEmpty ? "documento" : limited
    }

    /// Nombre de respaldo si la respuesta no trae Content-Disposition.
    static func fallbackName(title: String?, format: DocsExportFormat) -> String {
        let stem = exportStem(title)
        return format.fileExtension.isEmpty ? stem : "\(stem).\(format.fileExtension)"
    }

    /// Lee el nombre de `Content-Disposition` (worker.js, `attachmentDisposition`):
    /// primero `filename*=UTF-8''…` (con tildes), si no `filename="…"`.
    static func fileName(fromContentDisposition header: String?) -> String? {
        guard let header, !header.isEmpty else { return nil }
        let parts = header.split(separator: ";").map { $0.trimmingCharacters(in: .whitespaces) }
        for part in parts where part.lowercased().hasPrefix("filename*=") {
            var value = String(part.dropFirst("filename*=".count))
            if let quote = value.range(of: "''") { value = String(value[quote.upperBound...]) }
            value = value.trimmingCharacters(in: CharacterSet(charactersIn: "\""))
            if let decoded = value.removingPercentEncoding, let safe = sanitized(decoded) { return safe }
        }
        for part in parts where part.lowercased().hasPrefix("filename=") {
            let value = String(part.dropFirst("filename=".count)).trimmingCharacters(in: CharacterSet(charactersIn: "\""))
            if let safe = sanitized(value) { return safe }
        }
        return nil
    }

    /// Un nombre que no puede salir de su carpeta (sin «/» ni «..»).
    private static func sanitized(_ name: String) -> String? {
        let clean = name.replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: "\\", with: "-")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty, clean != ".", clean != ".." else { return nil }
        return clean
    }
}

// MARK: Errores

enum DocsErrorCopy {
    /// Sin conexión (production-docs-sync.js, NETWORK_ERROR_MESSAGE).
    static let network = "Sin conexión con Bardo. Revisa tu conexión e inténtalo de nuevo."

    /// Texto para la persona, como `userFacingError` de la web: red, sesión,
    /// servidor ocupado (con la espera que pida) o el texto del servidor.
    static func userFacing(_ error: BardoError, fallback: String) -> String {
        switch error {
        case .offline:
            return network
        case .sessionEnded:
            return BardoError.sessionEnded.errorDescription ?? fallback
        case .server(let status, _, let message, _):
            if status == 401 { return BardoError.sessionEnded.errorDescription ?? fallback }
            if status == 429 || status >= 500 {
                if let wait = error.retryAfter, wait >= 1 {
                    let seconds = Int(wait.rounded(.up))
                    return "Bardo no responde en este momento. Inténtalo de nuevo en \(seconds == 1 ? "1 segundo" : "\(seconds) segundos")."
                }
                return "Bardo no responde en este momento. Inténtalo de nuevo en unos segundos."
            }
            let trimmed = message.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmed.isEmpty || trimmed == BardoError.unexpected.errorDescription ? fallback : trimmed
        default:
            return fallback
        }
    }

    /// Compartir en el canal (production-bridge.js, `__bardoPublishDocument`).
    static func publish(_ error: BardoError) -> String {
        if error.status == 403 && error.code == "publish_failed" {
            return "Bardo no tiene permiso para escribir en este canal. Pide a quien administra el servidor que le permita enviar mensajes aquí."
        }
        return userFacing(error, fallback: "No se pudo compartir el documento en el canal. Inténtalo de nuevo.")
    }

    /// Eliminar definitivamente (production-bridge.js, `__bardoDeleteDocumentPermanent`).
    static func permanentDelete(_ error: BardoError) -> String {
        if error.status == 403 {
            return "Solo quien creó el documento o quien modera el canal puede eliminarlo definitivamente."
        }
        if error.status == 409 && error.code == "not_archived" {
            return "Archiva el documento antes de eliminarlo definitivamente."
        }
        return userFacing(error, fallback: "No se pudo eliminar el documento. Inténtalo de nuevo.")
    }

    /// Descargas (exportar y original).
    static func export(_ error: BardoError, format: DocsExportFormat) -> String {
        if format == .original && error.status == 404 { return "El archivo original ya no está disponible." }
        if error.status == 413 { return "El documento es demasiado largo para exportarlo a PDF. Divídelo en documentos más cortos o descárgalo en Word." }
        if format == .original {
            return userFacing(error, fallback: "No pudimos descargar el archivo original. Inténtalo de nuevo.")
        }
        return userFacing(error, fallback: "No pudimos preparar \(format.noun). Inténtalo de nuevo.")
    }
}

// MARK: Texto de un documento

enum DocsText {
    /// Markdown que se envía al crear o guardar (`toRemotePayload`): «# Título»,
    /// una línea en blanco y el cuerpo sin su título anterior.
    static func payloadMarkdown(title: String, body: String) -> String {
        let clean = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let heading = clean.isEmpty ? "Sin título" : clean
        return "# \(heading)\n\n\(body)".trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Cuerpo de un documento sin su «# Título» inicial (si es el suyo).
    static func body(of markdown: String, title: String) -> String {
        var lines = MarkdownDocument.lines(markdown)
        if MarkdownDocument.startsWithTitle(markdown, title: title),
           let index = lines.firstIndex(where: { !$0.mdTrimmed.isEmpty }) {
            lines.removeSubrange(0...index)
        }
        return lines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Markdown del mismo documento con otro título (al duplicar).
    static func retitled(_ markdown: String, from oldTitle: String, to newTitle: String) -> String {
        payloadMarkdown(title: newTitle, body: body(of: markdown, title: oldTitle))
    }

    /// «Texto con formato (.md)» de la web (`documentMarkdown`): título,
    /// descripción y cuerpo. Sirve sin conexión.
    static func exportMarkdown(_ document: BardoDocument) -> String {
        let title = document.displayTitle
        var result = "# \(title)\n\n"
        if let description = DocsFormat.description(document) { result += "\(description)\n\n" }
        result += body(of: document.markdown ?? "", title: title)
        return result
    }

    /// Texto plano para copiar (`documentPlainText` + `htmlToPlainText`):
    /// título, descripción y cuerpo; listas con «• », «1. », «☐ »/«☑ »,
    /// tablas con « | » y separadores «———».
    static func plainText(_ document: BardoDocument) -> String {
        var parts = [document.displayTitle]
        if let description = DocsFormat.description(document) { parts.append(description) }
        let body = plainText(markdown: document.markdown ?? "", title: document.displayTitle)
        if !body.isEmpty { parts.append(body) }
        return parts.joined(separator: "\n\n")
    }

    static func plainText(markdown: String, title: String? = nil) -> String {
        let parsed = MarkdownDocument(markdown: markdown, title: title)
        var lines: [String] = []
        append(parsed.blocks, to: &lines)
        var text = lines.joined(separator: "\n")
        while text.contains("\n\n\n") { text = text.replacingOccurrences(of: "\n\n\n", with: "\n\n") }
        return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func plain(_ text: AttributedString) -> String {
        String(text.characters)
    }

    private static func blank(_ lines: inout [String]) {
        if let last = lines.last, !last.isEmpty { lines.append("") }
    }

    private static func append(_ blocks: [MarkdownBlock], to lines: inout [String]) {
        for block in blocks {
            switch block {
            case .heading(_, _, let text), .paragraph(_, let text), .quote(_, let text), .callout(_, let text):
                blank(&lines)
                lines.append(contentsOf: plain(text).components(separatedBy: "\n").map { $0.trimmingCharacters(in: .whitespaces) })
                lines.append("")
            case .list(_, let items):
                blank(&lines)
                for item in items {
                    let marker: String = switch item.kind {
                    case .bullet: "• "
                    case .ordered(let number): "\(number). "
                    case .task(let checked): checked ? "☑ " : "☐ "
                    }
                    let text = plain(item.text).replacingOccurrences(of: "\n", with: " ")
                    lines.append(String(repeating: "  ", count: item.level) + marker + text)
                }
                lines.append("")
            case .code(_, _, let code):
                blank(&lines)
                lines.append(contentsOf: code.components(separatedBy: "\n"))
                lines.append("")
            case .table(_, let header, let rows):
                blank(&lines)
                if let header { lines.append(header.map { plain($0).replacingOccurrences(of: "\n", with: " ") }.joined(separator: " | ")) }
                for row in rows {
                    lines.append(row.map { plain($0).replacingOccurrences(of: "\n", with: " ") }.joined(separator: " | "))
                }
                lines.append("")
            case .rule:
                blank(&lines)
                lines.append("———")
                lines.append("")
            case .toggle(_, let summary, let inner):
                blank(&lines)
                lines.append(summary)
                lines.append("")
                append(inner, to: &lines)
            case .voiceNote(_, _, let name):
                blank(&lines)
                lines.append(name)
                lines.append("")
            }
        }
    }
}

// MARK: Tareas del lector

/// Marcar tareas desde el lector (docs-text.js, `applyChecklistOps`): cada
/// cambio es `{index, done}` sobre el orden de las tareas del documento, así
/// se puede reaplicar sobre la versión de otra persona tras un conflicto.
enum DocsChecklist {
    struct Op: Hashable, Sendable {
        let index: Int
        let done: Bool
    }

    /// Aplica los cambios al Markdown. Devuelve nil si alguna tarea ya no existe.
    static func apply(_ ops: [Op], to markdown: String) -> String? {
        var lines = MarkdownDocument.lines(markdown)
        let tasks = MarkdownDocument(markdown: markdown).tasks
        for op in ops {
            guard op.index >= 0, op.index < tasks.count else { return nil }
            let line = tasks[op.index].line
            guard line < lines.count, let changed = setTask(lines[line], done: op.done) else { return nil }
            lines[line] = changed
        }
        return lines.joined(separator: "\n")
    }

    /// «- [ ] x» ↔ «- [x] x» en una línea de tarea; nil si la línea no lo es.
    static func setTask(_ line: String, done: Bool) -> String? {
        var characters = Array(line)
        var index = 0
        while index < characters.count, characters[index] == " " || characters[index] == "\t" { index += 1 }
        guard index < characters.count, "-*+".contains(characters[index]) else { return nil }
        index += 1
        guard index < characters.count, characters[index].isWhitespace else { return nil }
        while index < characters.count, characters[index].isWhitespace { index += 1 }
        guard index + 2 < characters.count, characters[index] == "[", characters[index + 2] == "]",
              [" ", "x", "X"].contains(characters[index + 1]) else { return nil }
        characters[index + 1] = done ? "x" : " "
        return String(characters)
    }
}

// MARK: Actas de reuniones

/// Actas y agendas guardadas en Documentos (planner/minutes-doc.js).
enum DocsMinutes {
    enum Plan: Equatable {
        /// No existe todavía.
        case create
        /// Sigue igual a la última acta generada (o a la nueva): se actualiza.
        case update
        /// Alguien la editó en Documentos: hay que preguntar.
        case confirm
    }

    /// Huella del contenido (`minutesContentHash`): FNV-1a de 32 bits sobre el
    /// Markdown con los espacios colapsados, en unidades UTF-16 como JavaScript.
    static func contentHash(_ markdown: String) -> String {
        let text = markdown.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        var hash: UInt32 = 0x811c9dc5
        var length = 0
        for unit in text.utf16 {
            hash ^= UInt32(unit)
            hash = hash &* 0x01000193
            length += 1
        }
        return "\(String(length, radix: 36))-\(String(hash, radix: 16))"
    }

    /// `planMinutesSave`.
    static func plan(existingBody: String?, generatedBody: String, lastGeneratedHash: String?) -> Plan {
        guard let existingBody else { return .create }
        let current = contentHash(existingBody)
        if let lastGeneratedHash, current == lastGeneratedHash { return .update }
        if current == contentHash(generatedBody) { return .update }
        return .confirm
    }
}

// MARK: Historial

/// Cómo cambia una página del historial con lo que pasa en este dispositivo.
enum DocsHistoryMerge {
    /// Agrega filas nuevas sin repetir ids (una fila repetida se actualiza en su lugar).
    static func appending(_ rows: [BardoDocument], _ page: [BardoDocument]) -> [BardoDocument] {
        var result = rows
        var positions = Dictionary(result.enumerated().map { ($1.id, $0) }, uniquingKeysWith: { first, _ in first })
        for row in page {
            if let index = positions[row.id] {
                result[index] = row
            } else {
                positions[row.id] = result.count
                result.append(row)
            }
        }
        return result
    }

    /// Si un documento pertenece a una lista (espacio y pestaña).
    static func belongs(_ document: BardoDocument, space: DocsSpace, archived: Bool) -> Bool {
        guard document.isArchived == archived else { return false }
        switch space {
        case .all: return true
        case .channel: return !document.isPersonal
        case .personal: return document.isPersonal
        }
    }

    /// Orden del servidor: por fecha de edición (o de archivo) y luego por id, descendente.
    static func sorted(_ rows: [BardoDocument], archived: Bool) -> [BardoDocument] {
        rows.sorted { left, right in
            let l = archived ? (left.archivedAt ?? left.updatedAt ?? "") : (left.updatedAt ?? left.createdAt ?? "")
            let r = archived ? (right.archivedAt ?? right.updatedAt ?? "") : (right.updatedAt ?? right.createdAt ?? "")
            if l != r { return l > r }
            return left.id > right.id
        }
    }
}

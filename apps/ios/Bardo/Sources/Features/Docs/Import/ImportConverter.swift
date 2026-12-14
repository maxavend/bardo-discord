import Foundation
import PDFKit
import Vision
import UIKit

/// Error de importación con un mensaje en español listo para mostrar, como
/// ImportError de la web (production-import-normalizer.js).
nonisolated struct ImportError: LocalizedError, Equatable, Sendable {
    enum Code: String, Sendable, Codable {
        case unsupported, tooLarge = "too_large", empty, noText = "no_text", tooManyPages = "too_many_pages"
        case password, unreadable, interrupted
    }

    let code: Code
    let message: String

    var errorDescription: String? { message }

    static let noFile = ImportError(code: .unsupported, message: "Selecciona un archivo para subir.")
    static let fileTooLarge = ImportError(code: .tooLarge, message: "El archivo es demasiado grande (máximo 25 MB). Divídelo en partes más pequeñas.")
    static let contentTooLarge = ImportError(code: .tooLarge, message: "El contenido de este archivo supera el máximo de un documento de Bardo (1,8 MB de texto). Divídelo en partes más pequeñas.")
    static let emptyText = ImportError(code: .empty, message: "Este archivo está vacío. Elige uno que tenga texto.")
    static let emptyDocx = ImportError(code: .empty, message: "Este documento Word no tiene texto que Bardo pueda mostrar.")
    static let legacyDoc = ImportError(code: .unsupported, message: "El formato Word antiguo (.doc) no es compatible. Ábrelo en Word, guárdalo como .docx y vuelve a subirlo.")
    static let unsupported = ImportError(code: .unsupported, message: "Bardo no puede leer este tipo de archivo. Sube un archivo .md, .txt, .pdf o .docx.")
    static let noPDFText = ImportError(code: .noText, message: "Este PDF no tiene texto seleccionable (parece una imagen o un escaneo). Bardo todavía no puede leer PDF escaneados.")
    static let sourceMissing = ImportError(code: .unreadable, message: "El archivo original ya no está disponible. Vuelve a subirlo.")
    static let interrupted = ImportError(code: .interrupted, message: "Bardo no pudo terminar de convertir este archivo en tu dispositivo. Descarga el original o súbelo de nuevo en un formato más liviano.")
    /// Mensaje general cuando el error no es propio (nunca el texto de una biblioteca).
    static let generic = ImportError(code: .unreadable, message: "No pudimos leer este archivo. Puede estar dañado o en un formato que Bardo no reconoce.")
    static let busy = ImportError(code: .unsupported, message: "Ya se está subiendo un archivo. Espera a que termine para subir otro.")

    static func tooManyPages(_ pages: Int) -> ImportError {
        ImportError(code: .tooManyPages, message: "Este PDF tiene \(pages) páginas y Bardo puede leer hasta \(DocumentImporter.maxPDFPages). Divídelo en partes más pequeñas y súbelas por separado.")
    }

    static func password(_ kind: String) -> ImportError {
        ImportError(code: .password, message: "Este \(kind) está protegido con contraseña. Quítale la contraseña y vuelve a subirlo.")
    }

    static func unreadable(_ kind: String) -> ImportError {
        ImportError(code: .unreadable, message: "No pudimos leer este \(kind). Puede estar dañado o en un formato que Bardo no reconoce.")
    }
}

/// Un archivo ya convertido a Markdown, listo para crear el documento.
nonisolated struct ImportedFile: Equatable, Sendable {
    let title: String
    let markdown: String
    let sourceName: String
}

/// Convierte archivos (.md, .txt, .pdf, .docx) a Markdown en el dispositivo,
/// con las mismas reglas y mensajes que la web. Todo es síncrono y sin estado:
/// se llama fuera del hilo principal.
nonisolated enum DocumentImporter {
    static let maxPDFPages = 80
    /// Mismo límite que el servidor para el contenido de un documento (1,8 MB).
    static let maxMarkdownBytes = 1_800_000
    static let maxUploadBytes = 25 * 1024 * 1024

    enum Kind: Equatable, Sendable {
        case text, pdf, docx, legacyDoc, unsupported
    }

    static func kind(of fileName: String) -> Kind {
        let ext = (fileName as NSString).pathExtension.lowercased()
        switch ext {
        case "md", "markdown", "txt": return .text
        case "pdf": return .pdf
        case "docx": return .docx
        case "doc": return .legacyDoc
        default: return .unsupported
        }
    }

    /// Título a partir del nombre del archivo, como fileTitle() de la web.
    static func fileTitle(_ name: String) -> String {
        var value = name.isEmpty ? "Documento" : name
        if let range = value.range(of: #"\.[^.]+$"#, options: .regularExpression) {
            value.removeSubrange(range)
        }
        value = value.replacingOccurrences(of: #"[._-]+"#, with: " ", options: .regularExpression)
        value = value.trimmingCharacters(in: .whitespacesAndNewlines)
        value = String(value.prefix(200))
        return value.isEmpty ? "Documento" : value
    }

    /// Texto de un .txt o .md: UTF-8, y si trae bytes inválidos (archivos de
    /// Windows con tildes), Windows-1252.
    static func decodeText(_ data: Data) -> String {
        var text: String
        if let utf8 = String(data: data, encoding: .utf8) {
            text = utf8
        } else if let latin = String(data: data, encoding: .windowsCP1252) {
            text = latin
        } else {
            text = String(decoding: data, as: UTF8.self)
        }
        if text.hasPrefix("\u{FEFF}") { text.removeFirst() }
        return text
    }

    /// Asegura que el Markdown empiece con «# Título».
    static func ensureDocumentTitle(_ markdown: String, title: String) -> String {
        let normalized = normalizeNewlines(markdown).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !normalized.isEmpty else { return "# \(title)" }
        let first = normalized.split(separator: "\n", omittingEmptySubsequences: false)
            .first { !$0.trimmingCharacters(in: .whitespaces).isEmpty } ?? ""
        let trimmed = first.trimmingCharacters(in: .whitespaces)
        if trimmed.range(of: #"^#\s+"#, options: .regularExpression) != nil { return normalized }
        return "# \(title)\n\n\(normalized)"
    }

    static func assertSize(_ markdown: String) throws -> String {
        if markdown.utf8.count > maxMarkdownBytes { throw ImportError.contentTooLarge }
        return markdown
    }

    static func normalizeNewlines(_ text: String) -> String {
        text.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
    }

    // MARK: Texto de PDF → Markdown

    private static let upper = "A-ZÁÉÍÓÚÜÑ"

    /// Texto plano de un PDF a Markdown, como pdfTextToMarkdown() de la web:
    /// títulos numerados o en mayúsculas, viñetas y palabras cortadas con guion.
    static func pdfTextToMarkdown(_ text: String, title: String) throws -> String {
        let normalized = normalizeNewlines(text).trimmingCharacters(in: .whitespacesAndNewlines)
        let visible = normalized.unicodeScalars.filter { !CharacterSet.whitespacesAndNewlines.contains($0) }
        if String(visible).utf16.count < 30 { throw ImportError.noPDFText }

        var output = ["# \(title)"]
        var paragraph: [String] = []
        func flush() {
            guard !paragraph.isEmpty else { return }
            let joined = paragraph.joined(separator: " ")
                .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
                .trimmingCharacters(in: .whitespacesAndNewlines)
            output.append(joined)
            paragraph.removeAll()
        }

        for raw in normalized.split(separator: "\n", omittingEmptySubsequences: false) {
            let line = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if line.isEmpty { flush(); continue }
            let length = line.utf16.count
            let numbered = length <= 120 && line.range(of: #"^[0-9]+(?:\.[0-9]+)*[.)]?\s+[\#(upper)]"#, options: .regularExpression) != nil
            let uppercase = length >= 3 && length <= 80
                && line.range(of: "[\(upper)]", options: .regularExpression) != nil
                && line == line.uppercased(with: Locale(identifier: "es"))
            if numbered || uppercase {
                flush()
                output.append("## \(line)")
                continue
            }
            if let match = line.firstMatch(of: /^[•●▪◦-]\s*(.+)$/) {
                flush()
                output.append("- \(match.1)")
                continue
            }
            if let last = paragraph.last, last.hasSuffix("-"),
               line.range(of: "^[a-záéíóúüñ]", options: .regularExpression) != nil {
                paragraph[paragraph.count - 1] = String(last.dropLast()) + line
            } else {
                paragraph.append(line)
            }
        }
        flush()
        return output.filter { !$0.isEmpty }.joined(separator: "\n\n").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    // MARK: Convertir

    /// Convierte un archivo según su extensión. Lanza siempre ImportError.
    static func convert(data: Data, fileName: String) throws -> ImportedFile {
        let name = fileName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { throw ImportError.noFile }
        let title = fileTitle(name)
        if data.count > maxUploadBytes { throw ImportError.fileTooLarge }
        switch kind(of: name) {
        case .text:
            let text = decodeText(data)
            if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { throw ImportError.emptyText }
            return ImportedFile(title: title, markdown: try assertSize(ensureDocumentTitle(text, title: title)), sourceName: name)
        case .pdf:
            return ImportedFile(title: title, markdown: try assertSize(pdfMarkdown(data, title: title)), sourceName: name)
        case .docx:
            return ImportedFile(title: title, markdown: try assertSize(DocxConverter.markdown(from: data, title: title)), sourceName: name)
        case .legacyDoc:
            throw ImportError.legacyDoc
        case .unsupported:
            throw ImportError.unsupported
        }
    }

    /// El original de una importación pendiente (PDF o Word, según sus bytes).
    static func convertSource(_ data: Data, title: String) throws -> String {
        let title = title.isEmpty ? "Documento" : title
        if data.starts(with: Array("%PDF".utf8)) || data.prefix(1024).range(of: Data("%PDF-".utf8)) != nil {
            return try assertSize(pdfMarkdown(data, title: title))
        }
        if data.starts(with: [0x50, 0x4B]) {
            return try assertSize(DocxConverter.markdown(from: data, title: title))
        }
        throw ImportError.generic
    }

    // MARK: PDF

    /// PDF a Markdown con PDFKit. Si no tiene texto seleccionable (un escaneo),
    /// intenta leerlo con reconocimiento de texto del dispositivo antes de rendirse.
    static func pdfMarkdown(_ data: Data, title: String) throws -> String {
        guard let pdf = PDFDocument(data: data) else { throw ImportError.unreadable("PDF") }
        if pdf.isLocked { throw ImportError.password("PDF") }
        let pages = pdf.pageCount
        if pages > maxPDFPages { throw ImportError.tooManyPages(pages) }
        guard pages > 0 else { throw ImportError.unreadable("PDF") }
        var texts: [String] = []
        for index in 0..<pages {
            texts.append(pdf.page(at: index)?.string ?? "")
        }
        do {
            return try pdfTextToMarkdown(texts.joined(separator: "\n"), title: title)
        } catch let error as ImportError where error.code == .noText {
            let recognized = recognizeText(in: pdf)
            guard !recognized.isEmpty else { throw error }
            return try pdfTextToMarkdown(recognized, title: title)
        }
    }

    /// Reconocimiento de texto (Vision) de cada página, para PDF escaneados.
    static func recognizeText(in pdf: PDFDocument) -> String {
        var pages: [String] = []
        for index in 0..<min(pdf.pageCount, maxPDFPages) {
            guard let page = pdf.page(at: index) else { continue }
            let bounds = page.bounds(for: .mediaBox)
            let longest = max(bounds.width, bounds.height)
            guard longest > 0 else { continue }
            let scale = min(2.5, 2000 / longest)
            let image = page.thumbnail(of: CGSize(width: bounds.width * scale, height: bounds.height * scale), for: .mediaBox)
            if let cgImage = image.cgImage {
                pages.append(recognizeText(in: cgImage))
            }
        }
        return pages.joined(separator: "\n\n")
    }

    static func recognizeText(in image: CGImage) -> String {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = true
        request.recognitionLanguages = ["es-ES", "en-US"]
        let handler = VNImageRequestHandler(cgImage: image)
        do {
            try handler.perform([request])
        } catch {
            return ""
        }
        let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
        return lines.joined(separator: "\n")
    }
}

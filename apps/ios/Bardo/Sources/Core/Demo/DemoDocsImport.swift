#if DEBUG || BARDO_DEMO
import Foundation
import UIKit

/// Importaciones de la demo: archivos subidos «desde Discord» que la app
/// convierte en el dispositivo (un PDF, un Word y un PDF dañado que muestra el
/// estado de error). Los originales se generan al pedirlos.
final class DemoDocsImportState {
    /// Id del documento → cómo generar su original.
    var sources: [String: DemoImportSource] = [:]
}

enum DemoImportSource {
    case pdf
    case docx
    case broken
}

extension DemoChannelAPI: DocsImportAPI {
    func importSource(id: String) async throws -> Data {
        try await DemoStore.latency(500)
        return try DemoStore.shared.importSource(id, in: channelID)
    }

    func normalizeImport(id: String, markdown: String) async throws -> BardoDocument {
        try await DemoStore.latency(400)
        return try DemoStore.shared.normalizeImport(id, markdown: markdown, in: channelID)
    }

    func discardFailedImport(id: String) async throws -> Bool {
        try await DemoStore.latency(350)
        DemoStore.shared.discardImport(id, in: channelID)
        return true
    }

    func announceDocument(id: String) async throws {
        try await DemoStore.latency(450)
        let personal = DemoStore.shared.docs.documents[channelID]?.first { $0.id == id }?.isPersonal == true
        if personal {
            throw BardoError.server(status: 409, code: "personal_document",
                                    message: "Este documento es personal. Llévalo a este canal o comparte su enlace.")
        }
    }
}

extension DemoStore {
    static let docsImports = DemoDocsImportState()

    /// Agrega las importaciones pendientes al canal de producto. Se llama una vez al crear la demo.
    func seedDocsImports() {
        let pending: [(String, String, DemoImportSource, Double)] = [
            ("d-import-lanzamiento", "Plan de lanzamiento Q3.pdf", .pdf, 0.4),
            ("d-import-taller", "Minuta taller de onboarding.docx", .docx, 1.2),
            ("d-import-escaneo", "Contrato proveedor escaneado.pdf", .broken, 3),
        ]
        for (id, fileName, source, hours) in pending {
            var document = BardoDocument(
                id: id,
                space: "channel",
                role: "channel",
                linkAccess: nil,
                title: DocumentImporter.fileTitle(fileName),
                updatedAt: ago(hours: hours),
                createdAt: ago(hours: hours),
                archived: false
            )
            document.description = ""
            document.markdown = "# \(DocumentImporter.fileTitle(fileName))"
            document.createdByName = "Valentina Ríos"
            document.updatedByName = "Valentina Ríos"
            document.sourceName = fileName
            document.importStatus = "pending"
            docs.documents["c-producto", default: []].append(document)
            Self.docsImports.sources[id] = source
        }
    }

    func importSource(_ id: String, in channelID: String) throws -> Data {
        guard docs.documents[channelID]?.contains(where: { $0.id == id }) == true, let source = Self.docsImports.sources[id] else {
            throw BardoError.server(status: 404, code: "source_not_found", message: "El archivo original ya no está disponible.")
        }
        switch source {
        case .pdf: return Self.samplePDF()
        case .docx: return Self.sampleDocx()
        case .broken: return Data("%PDF-1.4\n%Este archivo se cortó al subirlo".utf8)
        }
    }

    func normalizeImport(_ id: String, markdown: String, in channelID: String) throws -> BardoDocument {
        guard let index = docs.documents[channelID]?.firstIndex(where: { $0.id == id }), var document = docs.documents[channelID]?[index] else {
            throw Self.notFound("No encontramos este documento. Puede que lo hayan eliminado o que ya no tengas acceso.")
        }
        // Ya importado (otra sesión): como la API real tras el 409 «already_normalized», se usa esa versión.
        guard document.importStatus == "pending" else { return document }
        let trimmed = markdown.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw Self.invalid("Falta el contenido normalizado.") }
        guard trimmed.utf8.count <= DocumentImporter.maxMarkdownBytes else {
            throw BardoError.server(status: 413, code: "too_large", message: "El archivo importado supera el máximo de 1,8 MB de texto. Divídelo en partes más pequeñas.")
        }
        document = BardoDocument(
            id: document.id, space: document.space, role: document.role, linkAccess: document.linkAccess,
            title: document.title, updatedAt: Self.iso(Date()), createdAt: document.createdAt, archived: document.archived,
            description: document.description, markdown: trimmed, createdByName: document.createdByName,
            updatedByName: DemoBardoAPI.user.displayName, sourceName: document.sourceName, importStatus: "ready"
        )
        docs.documents[channelID]?[index] = document
        Self.docsImports.sources[id] = nil
        touch(channelID)
        return document
    }

    func discardImport(_ id: String, in channelID: String) {
        docs.documents[channelID]?.removeAll { $0.id == id }
        Self.docsImports.sources[id] = nil
        touch(channelID)
    }

    // MARK: Archivos de ejemplo

    /// Un PDF de dos páginas con títulos, viñetas y párrafos (texto seleccionable).
    static func samplePDF() -> Data {
        let page = CGRect(x: 0, y: 0, width: 595, height: 842)
        let renderer = UIGraphicsPDFRenderer(bounds: page)
        let pages: [[(String, UIFont)]] = [
            [
                ("1. RESUMEN", .boldSystemFont(ofSize: 16)),
                ("El lanzamiento del tercer trimestre se centra en la app de iPhone y en las notas de voz dentro de los documentos.", .systemFont(ofSize: 12)),
                ("Queremos llegar a los equipos que ya usan Bardo en Discord y necesitan revisar documentos desde el teléfono.", .systemFont(ofSize: 12)),
                ("2. Objetivos", .boldSystemFont(ofSize: 16)),
                ("• Publicar la beta en TestFlight antes del 15 de agosto.", .systemFont(ofSize: 12)),
                ("• Duplicar los documentos creados desde el móvil.", .systemFont(ofSize: 12)),
                ("• Mantener los errores de sincronización bajo el 1 %.", .systemFont(ofSize: 12)),
            ],
            [
                ("3. Calendario", .boldSystemFont(ofSize: 16)),
                ("Semana 1: cierre de diseño. Semana 2: pruebas con el canal de producto. Semana 3: correcciones y notas de la versión.", .systemFont(ofSize: 12)),
                ("RIESGOS", .boldSystemFont(ofSize: 16)),
                ("- Revisión de la App Store más lenta de lo esperado.", .systemFont(ofSize: 12)),
                ("- Cambios en la API de Discord durante el periodo de pruebas.", .systemFont(ofSize: 12)),
            ],
        ]
        return renderer.pdfData { context in
            for lines in pages {
                context.beginPage()
                var y: CGFloat = 60
                for (text, font) in lines {
                    let attributed = NSAttributedString(string: text, attributes: [.font: font, .foregroundColor: UIColor.black])
                    let box = CGRect(x: 56, y: y, width: page.width - 112, height: 200)
                    let height = attributed.boundingRect(with: box.size, options: [.usesLineFragmentOrigin], context: nil).height
                    attributed.draw(with: box, options: [.usesLineFragmentOrigin], context: nil)
                    y += ceil(height) + 14
                }
            }
        }
    }

    /// Un .docx mínimo (ZIP sin comprimir) con título, lista, tabla y un enlace.
    static func sampleDocx() -> Data {
        let document = """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
        <w:body>
        <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Minuta del taller de onboarding</w:t></w:r></w:p>
        <w:p><w:r><w:t xml:space="preserve">Revisamos el recorrido de </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>las primeras 24 horas</w:t></w:r><w:r><w:t xml:space="preserve"> de un equipo nuevo en Bardo.</w:t></w:r></w:p>
        <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Acuerdos</w:t></w:r></w:p>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Mostrar la plantilla de reuniones en el primer canal.</w:t></w:r></w:p>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:rPr><w:i/></w:rPr><w:t>Explicar</w:t></w:r><w:r><w:t xml:space="preserve"> las notas de voz con un ejemplo.</w:t></w:r></w:p>
        <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Responsables</w:t></w:r></w:p>
        <w:tbl>
        <w:tr><w:tc><w:p><w:r><w:t>Tarea</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Quién</w:t></w:r></w:p></w:tc></w:tr>
        <w:tr><w:tc><w:p><w:r><w:t>Guion del video</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Tomás</w:t></w:r></w:p></w:tc></w:tr>
        <w:tr><w:tc><w:p><w:r><w:t>Correo de bienvenida</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Valentina</w:t></w:r></w:p></w:tc></w:tr>
        </w:tbl>
        <w:p><w:r><w:t xml:space="preserve">Referencia: </w:t></w:r><w:hyperlink r:id="rId2"><w:r><w:t>guía de Bardo</w:t></w:r></w:hyperlink></w:p>
        <w:p><w:r><w:drawing><wp:docPr xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" id="1" name="Imagen 1" descr="Mapa del recorrido"/></w:drawing></w:r></w:p>
        </w:body>
        </w:document>
        """
        let styles = """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>
        <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style>
        </w:styles>
        """
        let numbering = """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>
        <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
        </w:numbering>
        """
        let rels = """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://bardo.app/guia" TargetMode="External"/>
        </Relationships>
        """
        return DemoZipWriter.stored([
            ("word/document.xml", Data(document.utf8)),
            ("word/styles.xml", Data(styles.utf8)),
            ("word/numbering.xml", Data(numbering.utf8)),
            ("word/_rels/document.xml.rels", Data(rels.utf8)),
        ])
    }
}

/// ZIP sin compresión (método 0), suficiente para los .docx de ejemplo y las pruebas.
enum DemoZipWriter {
    static func stored(_ files: [(String, Data)]) -> Data {
        var archive = Data()
        var central = Data()
        for (name, content) in files {
            let offset = archive.count
            let nameData = Data(name.utf8)
            let crc = crc32(content)
            var local = Data()
            local.append(le32(0x04034b50)); local.append(le16(20)); local.append(le16(0)); local.append(le16(0))
            local.append(le16(0)); local.append(le16(0))
            local.append(le32(crc)); local.append(le32(UInt32(content.count))); local.append(le32(UInt32(content.count)))
            local.append(le16(UInt16(nameData.count))); local.append(le16(0))
            local.append(nameData)
            archive.append(local)
            archive.append(content)

            central.append(le32(0x02014b50)); central.append(le16(20)); central.append(le16(20)); central.append(le16(0))
            central.append(le16(0)); central.append(le16(0)); central.append(le16(0))
            central.append(le32(crc)); central.append(le32(UInt32(content.count))); central.append(le32(UInt32(content.count)))
            central.append(le16(UInt16(nameData.count))); central.append(le16(0)); central.append(le16(0))
            central.append(le16(0)); central.append(le16(0)); central.append(le32(0)); central.append(le32(UInt32(offset)))
            central.append(nameData)
        }
        let centralStart = archive.count
        archive.append(central)
        var end = Data()
        end.append(le32(0x06054b50)); end.append(le16(0)); end.append(le16(0))
        end.append(le16(UInt16(files.count))); end.append(le16(UInt16(files.count)))
        end.append(le32(UInt32(central.count))); end.append(le32(UInt32(centralStart))); end.append(le16(0))
        archive.append(end)
        return archive
    }

    private static func le16(_ value: UInt16) -> Data { withUnsafeBytes(of: value.littleEndian) { Data($0) } }
    private static func le32(_ value: UInt32) -> Data { withUnsafeBytes(of: value.littleEndian) { Data($0) } }

    static func crc32(_ data: Data) -> UInt32 {
        var crc: UInt32 = 0xffffffff
        for byte in data {
            crc ^= UInt32(byte)
            for _ in 0..<8 {
                crc = (crc & 1) != 0 ? (crc >> 1) ^ 0xedb88320 : crc >> 1
            }
        }
        return ~crc
    }
}
#endif

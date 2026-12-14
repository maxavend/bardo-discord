#if DEBUG || BARDO_DEMO
import Foundation
import UIKit
import CoreText

/// Documentos de la demo, por canal (con su Markdown). Los personales se ven
/// desde cualquier canal, como en Bardo: viven en el canal donde se sembraron,
/// pero el historial «Personal» los junta todos.
final class DemoDocsState {
    var documents: [String: [BardoDocument]] = [:]
    /// Canales que ya tienen los ejemplos de importación (PDF, Word en proceso).
    var seededImports: Set<String> = []
    /// Cuándo termina de «importarse» cada documento pendiente.
    var pendingUntil: [String: Date] = [:]
    var publishedCount = 0
}

extension DemoChannelAPI: DocsAPI {
    func documentPage(_ request: DocsPageRequest) async throws -> DocsPageResponse {
        try await DemoStore.latency(request.cursor == nil ? 320 : 450)
        return try DemoStore.shared.documentPage(request, in: channelID)
    }

    func document(id: String) async throws -> BardoDocument {
        try await DemoStore.latency(250)
        return try DemoStore.shared.document(id, in: channelID)
    }

    func createDocument(_ edit: DocumentEdit) async throws -> BardoDocument {
        try await DemoStore.latency(350)
        return try DemoStore.shared.createDocument(edit, in: channelID)
    }

    func updateDocument(id: String, _ edit: DocumentEdit) async throws -> BardoDocument {
        try await DemoStore.latency(350)
        return try DemoStore.shared.updateDocument(id, edit, in: channelID)
    }

    func archiveDocument(id: String) async throws -> BardoDocument? {
        try await DemoStore.latency(300)
        return try DemoStore.shared.setArchived(id, true, in: channelID)
    }

    func restoreDocument(id: String) async throws -> BardoDocument? {
        try await DemoStore.latency(300)
        return try DemoStore.shared.setArchived(id, false, in: channelID)
    }

    func deleteDocumentPermanently(id: String) async throws {
        try await DemoStore.latency(350)
        try DemoStore.shared.deleteDocument(id, in: channelID)
    }

    func setLinkAccess(id: String, _ access: DocsLinkAccess) async throws -> BardoDocument {
        try await DemoStore.latency(300)
        return try DemoStore.shared.setLinkAccess(id, access, in: channelID)
    }

    func moveDocumentToChannel(id: String) async throws -> BardoDocument {
        try await DemoStore.latency(400)
        return try DemoStore.shared.moveDocument(id, to: channelID)
    }

    func publishDocument(id: String, plannerSessionId: String?) async throws -> String? {
        try await DemoStore.latency(600)
        return try DemoStore.shared.publishDocument(id, in: channelID)
    }

    func exportDocument(id: String, format: DocsExportFormat) async throws -> DocsExportFile {
        try await DemoStore.latency(format == .md ? 300 : 900)
        return try DemoStore.shared.exportDocument(id, format: format, in: channelID)
    }
}

extension DemoStore {
    private static let gone = "No encontramos este documento. Puede que lo hayan eliminado o que ya no tengas acceso."

    // MARK: Lecturas

    /// Página del historial: mismas reglas que la API (orden, cursor atado a la
    /// búsqueda, conteos en la primera página) y, con `summary=1`, sin Markdown.
    func documentPage(_ request: DocsPageRequest, in channelID: String) throws -> DocsPageResponse {
        prepareDocs(channelID)
        let query = String(request.query.trimmingCharacters(in: .whitespacesAndNewlines).prefix(DocsPageRequest.maxQueryLength))
        let signature = "\(request.space.rawValue):\(request.archived ? 1 : 0):\(query)"
        var offset = 0
        if let cursor = request.cursor {
            let parts = cursor.split(separator: "|", maxSplits: 1).map(String.init)
            guard parts.count == 2, parts[0] == signature, let value = Int(parts[1]), value >= 0 else {
                throw BardoError.server(status: 400, code: "invalid_cursor", message: "El cursor ya no sirve.")
            }
            offset = value
        }
        let terms = DocsFormat.searchTerms(query)
        let matching = visibleDocuments(in: channelID, space: request.space).filter { document in
            document.isArchived == request.archived && (terms.isEmpty || matches(document, terms: terms))
        }
        let ordered = DocsHistoryMerge.sorted(matching, archived: request.archived)
        let limit = min(150, max(1, request.limit))
        let slice = Array(ordered.dropFirst(offset).prefix(limit))
        let next = offset + slice.count < ordered.count ? "\(signature)|\(offset + slice.count)" : nil
        var counts: DocsCounts?
        if request.cursor == nil, request.space != .all {
            let all = visibleDocuments(in: channelID, space: request.space)
            counts = DocsCounts(active: all.filter { !$0.isArchived }.count, archived: all.filter(\.isArchived).count)
        }
        return DocsPageResponse(documents: slice.map(Self.summary), nextCursor: next, counts: counts)
    }

    /// Lista de documentos: como la API real, sin el Markdown (se pide al abrir).
    func documents(in channelID: String) -> [BardoDocument] {
        prepareDocs(channelID)
        return DocsHistoryMerge.sorted(visibleDocuments(in: channelID, space: .all).filter { !$0.isArchived }, archived: false)
            .map(Self.summary)
    }

    func document(_ id: String, in channelID: String) throws -> BardoDocument {
        prepareDocs(channelID)
        guard let location = locate(id, from: channelID) else { throw Self.notFound(Self.gone) }
        return refreshImport(at: location)
    }

    // MARK: Escrituras

    func createDocument(_ edit: DocumentEdit, in channelID: String) throws -> BardoDocument {
        prepareDocs(channelID)
        if let id = edit.id, let existing = locate(id, from: channelID) {
            // El alta ya había llegado: 409 «exists» con el documento, como la API.
            throw Self.conflict(code: "exists", message: "Ya existe un documento con ese id.", document: existing.document)
        }
        let title = Self.documentTitle(edit.title)
        let personal = edit.space == "personal"
        // Con `id` propio, repetir el alta no la duplica (409 «exists», como la API).
        if let requested = edit.id, let existing = docs.documents.values.joined().first(where: { $0.id == requested }) {
            throw Self.conflict(code: "exists", message: "Ya existe un documento con ese identificador.", document: existing)
        }
        let now = Self.iso(Date())
        var document = BardoDocument(
            id: edit.id ?? "d-\(UUID().uuidString.prefix(8).lowercased())",
            space: personal ? "personal" : "channel",
            role: personal ? "owner" : "channel",
            linkAccess: personal ? "none" : nil,
            title: title,
            updatedAt: now,
            createdAt: now,
            archived: false
        )
        document.description = String((edit.description ?? "").trimmingCharacters(in: .whitespacesAndNewlines).prefix(1000))
        document.markdown = edit.markdown
        document.createdByName = DemoBardoAPI.user.displayName
        document.updatedByName = DemoBardoAPI.user.displayName
        // Como la API: un documento creado en Bardo no tiene archivo de origen
        // (con `sourceName` la fila diría «Desde Discord»).
        document.sourceName = nil
        document.sourceType = "markdown"
        document.importStatus = "ready"
        document.hasSource = false
        document.createdBy = DemoBardoAPI.user.id
        document.ownerId = personal ? DemoBardoAPI.user.id : nil
        docs.documents[channelID, default: []].insert(document, at: 0)
        touch(channelID)
        return document
    }

    /// Guarda como la API: si alguien guardó después de `baseUpdatedAt`, 409
    /// con la versión actual en el cuerpo.
    func updateDocument(_ id: String, _ edit: DocumentEdit, in channelID: String) throws -> BardoDocument {
        guard let location = locate(id, from: channelID) else { throw Self.notFound(Self.gone) }
        let current = refreshImport(at: location)
        guard current.canEdit else {
            throw BardoError.server(status: 403, code: "forbidden", message: "Solo puedes leer este documento.")
        }
        if current.importStatus == "pending" {
            throw Self.conflict(code: "import_pending", message: "Bardo todavía está importando este archivo. Espera unos segundos e inténtalo de nuevo.", document: current)
        }
        if let base = edit.baseUpdatedAt, base != current.updatedAt {
            throw Self.conflict(code: "conflict", message: "Otra persona guardó cambios en este documento al mismo tiempo.", document: current)
        }
        var document = current.replacing(title: Self.documentTitle(edit.title), updatedAt: Self.iso(Date().addingTimeInterval(0.001)))
        document.markdown = edit.markdown
        if let description = edit.description { document.description = String(description.prefix(1000)) }
        document.updatedByName = DemoBardoAPI.user.displayName
        store(document, at: location)
        return document
    }

    func setArchived(_ id: String, _ archived: Bool, in channelID: String) throws -> BardoDocument {
        guard let location = locate(id, from: channelID) else { throw Self.notFound(Self.gone) }
        let current = location.document
        guard current.canManage else {
            throw BardoError.server(status: 403, code: "forbidden", message: "Solo quien es dueño de este documento puede archivarlo.")
        }
        let now = Self.iso(Date())
        var document = current.replacing(updatedAt: now, archived: archived)
        document.archivedAt = archived ? now : nil
        store(document, at: location)
        return document
    }

    func deleteDocument(_ id: String, in channelID: String) throws {
        // Un documento que ya no está cuenta como eliminado.
        guard let location = locate(id, from: channelID) else { return }
        guard location.document.isArchived else {
            throw BardoError.server(status: 409, code: "not_archived", message: "Archiva el documento antes de eliminarlo definitivamente.")
        }
        guard location.document.canManage else {
            throw BardoError.server(status: 403, code: "forbidden", message: "Solo quien subió el archivo o quien modera el canal puede eliminarlo definitivamente.")
        }
        docs.documents[location.channelID]?.remove(at: location.index)
        touch(location.channelID)
    }

    func setLinkAccess(_ id: String, _ access: DocsLinkAccess, in channelID: String) throws -> BardoDocument {
        guard let location = locate(id, from: channelID) else { throw Self.notFound(Self.gone) }
        let current = location.document
        guard current.isPersonal else {
            throw BardoError.server(status: 409, code: "not_personal", message: "Solo los documentos personales tienen enlace propio.")
        }
        guard current.ownsPersonal else {
            throw BardoError.server(status: 403, code: "owner_only", message: "Solo quien es dueño del documento puede cambiar quién lo abre.")
        }
        let document = current.replacing(linkAccess: .some(access.rawValue), updatedAt: Self.iso(Date()))
        store(document, at: location)
        return document
    }

    func moveDocument(_ id: String, to channelID: String) throws -> BardoDocument {
        guard let location = locate(id, from: channelID) else { throw Self.notFound(Self.gone) }
        let current = location.document
        guard current.isPersonal else {
            throw BardoError.server(status: 409, code: "not_personal", message: "Este documento ya está en un canal.")
        }
        guard current.ownsPersonal else {
            throw BardoError.server(status: 403, code: "owner_only", message: "Solo quien es dueño del documento puede llevarlo a un canal.")
        }
        var document = current.replacing(space: "channel", role: .some("channel"), linkAccess: .some(nil), updatedAt: Self.iso(Date()))
        document.ownerId = nil
        docs.documents[location.channelID]?.remove(at: location.index)
        docs.documents[channelID, default: []].insert(document, at: 0)
        touch(channelID)
        return document
    }

    func publishDocument(_ id: String, in channelID: String) throws -> String {
        guard let location = locate(id, from: channelID) else { throw Self.notFound(Self.gone) }
        guard !location.document.isPersonal else {
            throw BardoError.server(status: 409, code: "personal_document", message: "Los documentos personales se comparten con su enlace, no en el canal.")
        }
        docs.publishedCount += 1
        touch(channelID)
        return "demo-message-\(docs.publishedCount)"
    }

    // MARK: Descargas

    func exportDocument(_ id: String, format: DocsExportFormat, in channelID: String) throws -> DocsExportFile {
        guard let location = locate(id, from: channelID) else { throw Self.notFound(Self.gone) }
        let document = refreshImport(at: location)
        let stem = DocsFileNames.exportStem(document.displayTitle)
        switch format {
        case .md:
            return DocsExportFile(data: Data(DocsText.exportMarkdown(document).utf8), fileName: "\(stem).md", mimeType: format.mimeType)
        case .pdf:
            return DocsExportFile(data: DemoExports.pdf(document), fileName: "\(stem).pdf", mimeType: format.mimeType)
        case .docx:
            return DocsExportFile(data: DemoExports.docx(document), fileName: "\(stem).docx", mimeType: format.mimeType)
        case .original:
            guard document.hasSource == true else {
                throw BardoError.server(status: 404, code: "source_not_found", message: "Este documento no tiene un archivo original guardado.")
            }
            let name = document.sourceName ?? "\(stem).\(document.sourceType ?? "pdf")"
            if document.sourceType == "docx" {
                return DocsExportFile(data: DemoExports.docx(document), fileName: name, mimeType: DocsExportFormat.docx.mimeType)
            }
            return DocsExportFile(data: DemoExports.pdf(document), fileName: name, mimeType: DocsExportFormat.pdf.mimeType)
        }
    }

    // MARK: Apoyo

    private struct DocLocation {
        let channelID: String
        let index: Int
        let document: BardoDocument
    }

    /// Lo que ve este canal: sus documentos y todos los personales.
    private func visibleDocuments(in channelID: String, space: DocsSpace) -> [BardoDocument] {
        var seen = Set<String>()
        var result: [BardoDocument] = []
        if space != .personal {
            for document in docs.documents[channelID] ?? [] where !document.isPersonal && seen.insert(document.id).inserted {
                result.append(document)
            }
        }
        if space != .channel {
            for list in docs.documents.values {
                for document in list where document.isPersonal && seen.insert(document.id).inserted {
                    result.append(document)
                }
            }
        }
        return result
    }

    /// Un documento de este canal, o un personal de cualquiera.
    private func locate(_ id: String, from channelID: String) -> DocLocation? {
        if let list = docs.documents[channelID], let index = list.firstIndex(where: { $0.id == id }) {
            return DocLocation(channelID: channelID, index: index, document: list[index])
        }
        for (key, list) in docs.documents where key != channelID {
            if let index = list.firstIndex(where: { $0.id == id && $0.isPersonal }) {
                return DocLocation(channelID: key, index: index, document: list[index])
            }
        }
        return nil
    }

    private func store(_ document: BardoDocument, at location: DocLocation) {
        docs.documents[location.channelID]?[location.index] = document
        touch(location.channelID)
    }

    /// Un Word «en proceso» queda listo pasados unos segundos.
    private func refreshImport(at location: DocLocation) -> BardoDocument {
        let document = location.document
        guard document.importStatus == "pending", let until = docs.pendingUntil[document.id], until <= Date() else { return document }
        var ready = document.replacing(updatedAt: Self.iso(Date()))
        ready.importStatus = "ready"
        ready.markdown = Self.importedReportMarkdown
        ready.description = "Ventas, retención y próximos pasos del trimestre."
        docs.pendingUntil[document.id] = nil
        store(ready, at: location)
        return ready
    }

    private func matches(_ document: BardoDocument, terms: [String]) -> Bool {
        let haystack = DocsFormat.normalized([document.title, document.description, document.markdown, document.sourceName]
            .compactMap { $0 }
            .joined(separator: " "))
        return terms.allSatisfy { haystack.contains($0) }
    }

    private static func summary(_ document: BardoDocument) -> BardoDocument {
        var listed = document
        listed.markdown = nil
        return listed
    }

    private static func documentTitle(_ raw: String) -> String {
        let title = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        return title.isEmpty ? "Sin título" : String(title.prefix(200))
    }

    /// 409 con `{error, message, document}`, como la API.
    private static func conflict(code: String, message: String, document: BardoDocument) -> BardoError {
        let body: [String: Any] = ["error": code, "message": message, "document": DemoExports.json(document)]
        let payload = try? JSONSerialization.data(withJSONObject: body)
        return .server(status: 409, code: code, message: message, detail: ServerErrorDetail(payload: payload))
    }

    /// Fechas de archivado de los ejemplos, y los ejemplos de importación en
    /// el canal (un PDF con su original y un Word que aún se procesa).
    private func prepareDocs(_ channelID: String) {
        guard !docs.seededImports.contains(channelID) else { return }
        docs.seededImports.insert(channelID)
        if var list = docs.documents[channelID] {
            for index in list.indices where list[index].isArchived && list[index].archivedAt == nil {
                list[index].archivedAt = list[index].updatedAt
            }
            docs.documents[channelID] = list
        }
        guard channelID == "c-producto" || channelID == "c-diseno" || channelID == "c-general" else { return }
        let now = Date()
        var contract = BardoDocument(
            id: "d-import-pdf-\(channelID)",
            space: "channel",
            role: "channel",
            linkAccess: nil,
            title: "Contrato marco con proveedores",
            updatedAt: Self.iso(now.addingTimeInterval(-86_400 * 3)),
            createdAt: Self.iso(now.addingTimeInterval(-86_400 * 3)),
            archived: false
        )
        contract.description = "Condiciones generales, plazos de pago y renovación."
        contract.markdown = Self.contractMarkdown
        contract.createdByName = "Tomás Ibáñez"
        contract.updatedByName = "Tomás Ibáñez"
        contract.sourceName = "Contrato marco proveedores.pdf"
        contract.sourceType = "pdf"
        contract.sourceMime = "application/pdf"
        contract.hasSource = true
        contract.importStatus = "ready"
        var report = BardoDocument(
            id: "d-import-docx-\(channelID)",
            space: "channel",
            role: "channel",
            linkAccess: nil,
            title: "Informe trimestral",
            updatedAt: Self.iso(now),
            createdAt: Self.iso(now),
            archived: false
        )
        report.description = ""
        report.markdown = ""
        report.createdByName = "Valentina Soto"
        report.updatedByName = "Valentina Soto"
        report.sourceName = "Informe trimestral.docx"
        report.sourceType = "docx"
        report.sourceMime = DocsExportFormat.docx.mimeType
        report.hasSource = true
        report.importStatus = "pending"
        docs.pendingUntil[report.id] = now.addingTimeInterval(25)
        // Su original también se puede convertir en el dispositivo (Importar archivos).
        Self.docsImports.sources[report.id] = .docx
        docs.documents[channelID, default: []].append(contentsOf: [contract, report])
    }

    private static let contractMarkdown = """
    # Contrato marco con proveedores

    ## Objeto

    Este contrato fija las condiciones generales para la compra de servicios de diseño, desarrollo e impresión durante 2027.

    ## Plazos de pago

    - Facturas con orden de compra: **30 días** desde la recepción.
    - Trabajos urgentes: hasta 15 días, acordado por escrito.

    ## Renovación

    Se renueva por un año salvo aviso con 60 días de anticipación.

    ## Pendientes

    - [x] Revisar la cláusula de confidencialidad
    - [ ] Confirmar los datos de facturación
    - [ ] Firmar la versión final
    """

    private static let importedReportMarkdown = """
    # Informe trimestral

    ## Resumen

    Las ventas crecieron un 12 % respecto del trimestre anterior y la retención se mantuvo sobre el 90 %.

    ## Próximos pasos

    - [ ] Presentar los resultados al equipo
    - [ ] Definir metas del próximo trimestre
    """
}

// MARK: Archivos de la demo

/// PDF, Word y JSON hechos en el dispositivo, para que Vista Rápida muestre
/// algo real en la demo.
enum DemoExports {
    static func json(_ document: BardoDocument) -> [String: Any] {
        var object: [String: Any] = ["id": document.id]
        let values: [(String, Any?)] = [
            ("space", document.space), ("role", document.role), ("linkAccess", document.linkAccess),
            ("title", document.title), ("updatedAt", document.updatedAt), ("createdAt", document.createdAt),
            ("archived", document.archived), ("description", document.description), ("markdown", document.markdown),
            ("createdByName", document.createdByName), ("updatedByName", document.updatedByName),
            ("sourceName", document.sourceName), ("importStatus", document.importStatus), ("ownerId", document.ownerId),
            ("sourceType", document.sourceType), ("sourceMime", document.sourceMime), ("hasSource", document.hasSource),
            ("archivedAt", document.archivedAt), ("createdBy", document.createdBy),
        ]
        for (key, value) in values {
            if let value { object[key] = value }
        }
        return object
    }

    /// PDF carta con el texto del documento, paginado con Core Text.
    static func pdf(_ document: BardoDocument) -> Data {
        let page = CGRect(x: 0, y: 0, width: 612, height: 792)
        let text = NSMutableAttributedString()
        text.append(NSAttributedString(
            string: document.displayTitle + "\n\n",
            attributes: [.font: UIFont.systemFont(ofSize: 22, weight: .bold), .foregroundColor: UIColor.black]
        ))
        let body = DocsText.plainText(markdown: document.markdown ?? "", title: document.displayTitle)
        text.append(NSAttributedString(
            string: body,
            attributes: [.font: UIFont.systemFont(ofSize: 12), .foregroundColor: UIColor.black]
        ))
        let renderer = UIGraphicsPDFRenderer(bounds: page)
        return renderer.pdfData { context in
            let framesetter = CTFramesetterCreateWithAttributedString(text as CFAttributedString)
            var location = 0
            repeat {
                context.beginPage()
                let cg = context.cgContext
                cg.saveGState()
                cg.textMatrix = .identity
                cg.translateBy(x: 0, y: page.height)
                cg.scaleBy(x: 1, y: -1)
                let path = CGPath(rect: page.insetBy(dx: 56, dy: 56), transform: nil)
                let frame = CTFramesetterCreateFrame(framesetter, CFRange(location: location, length: 0), path, nil)
                CTFrameDraw(frame, cg)
                cg.restoreGState()
                let visible = CTFrameGetVisibleStringRange(frame)
                guard visible.length > 0 else { break }
                location += visible.length
            } while location < text.length
        }
    }

    /// Un .docx mínimo: tres partes XML en un ZIP sin compresión.
    static func docx(_ document: BardoDocument) -> Data {
        let body = DocsText.plainText(markdown: document.markdown ?? "", title: document.displayTitle)
        var paragraphs = paragraph(document.displayTitle, bold: true, size: 36)
        for line in body.components(separatedBy: "\n") {
            paragraphs += paragraph(line, bold: false, size: 22)
        }
        let documentXML = """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>\(paragraphs)</w:body></w:document>
        """
        let contentTypes = """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>
        """
        let rels = """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>
        """
        return StoredZip.archive([
            ("[Content_Types].xml", Data(contentTypes.utf8)),
            ("_rels/.rels", Data(rels.utf8)),
            ("word/document.xml", Data(documentXML.utf8)),
        ])
    }

    private static func paragraph(_ text: String, bold: Bool, size: Int) -> String {
        let escaped = text
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
        let props = "<w:rPr>\(bold ? "<w:b/>" : "")<w:sz w:val=\"\(size)\"/></w:rPr>"
        return "<w:p><w:r>\(props)<w:t xml:space=\"preserve\">\(escaped)</w:t></w:r></w:p>"
    }
}

/// ZIP sin compresión (método 0), suficiente para un .docx de la demo.
enum StoredZip {
    static func archive(_ entries: [(name: String, data: Data)]) -> Data {
        var output = Data()
        var central = Data()
        for entry in entries {
            let name = Data(entry.name.utf8)
            let crc = crc32(entry.data)
            let offset = UInt32(output.count)
            output.append(le32(0x0403_4b50))
            output.append(le16(20)); output.append(le16(0x0800)); output.append(le16(0))
            output.append(le16(0)); output.append(le16(0x21))
            output.append(le32(crc)); output.append(le32(UInt32(entry.data.count))); output.append(le32(UInt32(entry.data.count)))
            output.append(le16(UInt16(name.count))); output.append(le16(0))
            output.append(name)
            output.append(entry.data)

            central.append(le32(0x0201_4b50))
            central.append(le16(20)); central.append(le16(20)); central.append(le16(0x0800)); central.append(le16(0))
            central.append(le16(0)); central.append(le16(0x21))
            central.append(le32(crc)); central.append(le32(UInt32(entry.data.count))); central.append(le32(UInt32(entry.data.count)))
            central.append(le16(UInt16(name.count))); central.append(le16(0)); central.append(le16(0))
            central.append(le16(0)); central.append(le16(0)); central.append(le32(0))
            central.append(le32(offset))
            central.append(name)
        }
        let centralOffset = UInt32(output.count)
        output.append(central)
        output.append(le32(0x0605_4b50))
        output.append(le16(0)); output.append(le16(0))
        output.append(le16(UInt16(entries.count))); output.append(le16(UInt16(entries.count)))
        output.append(le32(UInt32(central.count))); output.append(le32(centralOffset))
        output.append(le16(0))
        return output
    }

    static func crc32(_ data: Data) -> UInt32 {
        var crc: UInt32 = 0xFFFF_FFFF
        for byte in data {
            crc ^= UInt32(byte)
            for _ in 0..<8 {
                crc = (crc & 1) == 1 ? (crc >> 1) ^ 0xEDB8_8320 : crc >> 1
            }
        }
        return ~crc
    }

    private static func le16(_ value: UInt16) -> Data { withUnsafeBytes(of: value.littleEndian) { Data($0) } }
    private static func le32(_ value: UInt32) -> Data { withUnsafeBytes(of: value.littleEndian) { Data($0) } }
}
#endif

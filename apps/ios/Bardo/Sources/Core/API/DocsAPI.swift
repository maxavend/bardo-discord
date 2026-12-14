import Foundation

/// Documentos del canal y personales (src/docs-api.js y la descarga de
/// worker.js). Todas las llamadas van con el token del canal.
protocol DocsAPI {
    /// Una página del historial (GET /api/docs?space=…&summary=1). Nunca usa
    /// `initial=1`: esa forma consume los «abrir» pendientes de Discord.
    func documentPage(_ request: DocsPageRequest) async throws -> DocsPageResponse
    /// Documento completo, con su Markdown.
    func document(id: String) async throws -> BardoDocument
    /// Crea un documento (POST /api/docs). Sin `personal`, queda en el canal.
    func createDocument(_ edit: DocumentEdit) async throws -> BardoDocument
    /// Guarda título y Markdown (PATCH /api/docs/:id). Responde 409 «conflict»
    /// si alguien guardó después de `baseUpdatedAt`; el error trae la versión
    /// actual en `BardoError.currentDocument`.
    func updateDocument(id: String, _ edit: DocumentEdit) async throws -> BardoDocument
    /// Archiva (DELETE /api/docs/:id). Devuelve el documento con su `updatedAt` nuevo.
    func archiveDocument(id: String) async throws -> BardoDocument?
    /// Restaura (POST /api/docs/:id/restore).
    func restoreDocument(id: String) async throws -> BardoDocument?
    /// Elimina para siempre un archivado (DELETE /api/docs/:id/permanent).
    /// Un 404 cuenta como ya eliminado.
    func deleteDocumentPermanently(id: String) async throws
    /// Quién puede abrir el enlace de un personal (PATCH /api/docs/:id/sharing).
    func setLinkAccess(id: String, _ access: DocsLinkAccess) async throws -> BardoDocument
    /// Lleva un personal al canal actual (POST /api/docs/:id/move).
    func moveDocumentToChannel(id: String) async throws -> BardoDocument
    /// El bot publica la tarjeta del documento en el canal (POST /api/docs/:id/message).
    /// `plannerSessionId`: la agenda de una reunión; la tarjeta también abre la reunión.
    @discardableResult
    func publishDocument(id: String, plannerSessionId: String?) async throws -> String?
    /// PDF, Word, Markdown o el original (GET /api/documents/:id/export?format=…).
    func exportDocument(id: String, format: DocsExportFormat) async throws -> DocsExportFile
}

extension DocsAPI {
    /// Primera página de lo reciente (canal y personales), sin Markdown.
    func documents() async throws -> [BardoDocument] {
        try await documentPage(DocsPageRequest(space: .all)).documents
    }
}

extension ChannelConnection: DocsAPI {
    private struct DocumentResponse: Decodable { let document: BardoDocument }
    /// Archivar y restaurar responden `{ok, id, document}`; el documento puede ser null.
    private struct OptionalDocumentResponse: Decodable { let document: BardoDocument? }
    private struct MessageResponse: Decodable { let messageId: String? }
    private struct OKResponse: Decodable { let ok: Bool? }
    private struct LinkAccessBody: Encodable { let linkAccess: String }
    private struct PublishBody: Encodable { let plannerSessionId: String }
    private struct Empty: Encodable {}

    /// `URL.appending(path:)` ya codifica el id; los ids no llevan «/».
    private static func path(_ id: String, _ action: String? = nil) -> String {
        action.map { "api/docs/\(id)/\($0)" } ?? "api/docs/\(id)"
    }

    func documentPage(_ request: DocsPageRequest) async throws -> DocsPageResponse {
        try await get("api/docs", query: DocsQuery.items(for: request))
    }

    func document(id: String) async throws -> BardoDocument {
        // GET /api/docs/:id devuelve el documento sin envolver.
        try await get(Self.path(id))
    }

    func createDocument(_ edit: DocumentEdit) async throws -> BardoDocument {
        let response: DocumentResponse = try await send("POST", "api/docs", body: edit)
        return response.document
    }

    func updateDocument(id: String, _ edit: DocumentEdit) async throws -> BardoDocument {
        // Con `baseUpdatedAt`, repetir un PATCH que sí llegó (se cortó la
        // respuesta o hubo un 5xx después de guardar) da un 409 falso: el
        // servidor ya tiene una versión más nueva, la nuestra. Solo se repiten
        // los rechazos claros (429, 503), como un alta.
        let response: DocumentResponse = try await send("PATCH", Self.path(id), body: edit, retry: .interactiveCreate)
        return response.document
    }

    func archiveDocument(id: String) async throws -> BardoDocument? {
        let response: OptionalDocumentResponse = try await send("DELETE", Self.path(id), body: Optional<Empty>.none)
        return response.document
    }

    func restoreDocument(id: String) async throws -> BardoDocument? {
        // Restaurar dos veces deja lo mismo: se puede repetir.
        let response: OptionalDocumentResponse = try await send("POST", Self.path(id, "restore"), body: Optional<Empty>.none, retry: .interactive)
        return response.document
    }

    func deleteDocumentPermanently(id: String) async throws {
        do {
            let _: OKResponse = try await send("DELETE", Self.path(id, "permanent"), body: Optional<Empty>.none)
        } catch let error as BardoError where error.status == 404 {
            // Ya no existe (production-bridge.js): es lo que se quería.
            return
        }
    }

    func setLinkAccess(id: String, _ access: DocsLinkAccess) async throws -> BardoDocument {
        let response: DocumentResponse = try await send("PATCH", Self.path(id, "sharing"), body: LinkAccessBody(linkAccess: access.rawValue))
        return response.document
    }

    func moveDocumentToChannel(id: String) async throws -> BardoDocument {
        let response: DocumentResponse = try await send("POST", Self.path(id, "move"), body: Optional<Empty>.none)
        return response.document
    }

    func publishDocument(id: String, plannerSessionId: String?) async throws -> String? {
        // Un 503 «discord_unavailable» trae retryAfterMs: RetryPolicy lo respeta.
        let response: MessageResponse
        if let plannerSessionId, !plannerSessionId.isEmpty {
            response = try await send("POST", Self.path(id, "message"), body: PublishBody(plannerSessionId: plannerSessionId))
        } else {
            response = try await send("POST", Self.path(id, "message"), body: Optional<Empty>.none)
        }
        return response.messageId
    }

    func exportDocument(id: String, format: DocsExportFormat) async throws -> DocsExportFile {
        let (data, response) = try await getData(
            "api/documents/\(id)/export",
            query: [URLQueryItem(name: "format", value: format.rawValue)],
            accept: "*/*"
        )
        let disposition = response.value(forHTTPHeaderField: "Content-Disposition")
        let mime = response.value(forHTTPHeaderField: "Content-Type") ?? format.mimeType
        let name = DocsFileNames.fileName(fromContentDisposition: disposition)
            ?? DocsFileNames.fallbackName(title: nil, format: format)
        return DocsExportFile(data: data, fileName: name, mimeType: mime)
    }
}

/// Parámetros del historial, como `__bardoFetchDocumentPage` de la web: los
/// conteos se piden solo en la primera página.
enum DocsQuery {
    static func items(for request: DocsPageRequest) -> [URLQueryItem] {
        var items = [
            URLQueryItem(name: "space", value: request.space.rawValue),
            URLQueryItem(name: "summary", value: "1"),
        ]
        if request.archived { items.append(URLQueryItem(name: "archived", value: "1")) }
        let query = String(request.query.trimmingCharacters(in: .whitespacesAndNewlines).prefix(DocsPageRequest.maxQueryLength))
        if !query.isEmpty { items.append(URLQueryItem(name: "q", value: query)) }
        if let cursor = request.cursor {
            items.append(URLQueryItem(name: "cursor", value: cursor))
        } else if request.space != .all {
            items.append(URLQueryItem(name: "counts", value: "1"))
        }
        if request.limit != 25 {
            items.append(URLQueryItem(name: "limit", value: String(min(150, max(1, request.limit)))))
        }
        return items
    }
}

extension BardoError {
    /// En un 409 «conflict» o «import_pending» de Documentos: la versión actual.
    @MainActor var currentDocument: BardoDocument? {
        guard status == 409 else { return nil }
        return payloadValue("document")
    }
}

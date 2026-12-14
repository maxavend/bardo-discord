import Foundation

/// Importaciones de archivos (src/docs-api.js): el original de un PDF o Word
/// subido desde Discord, guardar su conversión y quitar las que no se pueden
/// leer. Crear el documento importado usa `DocsAPI.createDocument`.
protocol DocsImportAPI {
    /// El archivo original (GET /api/docs/:id/source). 404 «source_not_found» si ya no está.
    func importSource(id: String) async throws -> Data
    /// Guarda la conversión (POST /api/docs/:id/normalize). Si otra sesión ya la
    /// guardó (409 «already_normalized»), devuelve esa versión.
    func normalizeImport(id: String, markdown: String) async throws -> BardoDocument
    /// Archiva (DELETE /api/docs/:id) y elimina definitivamente
    /// (DELETE /api/docs/:id/permanent) una importación que no se pudo leer.
    /// Devuelve false si quedó solo archivada: eliminarla definitivamente es de
    /// quien la subió o de quien modera el canal (403 en /permanent).
    @discardableResult
    func discardFailedImport(id: String) async throws -> Bool
    /// Publica la tarjeta del documento en el canal (POST /api/docs/:id/message).
    func announceDocument(id: String) async throws
}

extension ChannelConnection: DocsImportAPI {
    private struct NormalizeBody: Encodable { let markdown: String }
    private struct DocumentResponse: Decodable { let document: BardoDocument }
    private struct Empty: Encodable {}
    private struct Ignored: Decodable {}

    func importSource(id: String) async throws -> Data {
        let (data, _) = try await getData("api/docs/\(id)/source", accept: "application/octet-stream")
        return data
    }

    func normalizeImport(id: String, markdown: String) async throws -> BardoDocument {
        do {
            let response: DocumentResponse = try await send(
                "POST", "api/docs/\(id)/normalize", body: NormalizeBody(markdown: markdown), retry: .interactiveCreate
            )
            return response.document
        } catch {
            let failure = error.asBardoError
            if failure.status == 409, let current: BardoDocument = failure.payloadValue("document") { return current }
            throw failure
        }
    }

    func discardFailedImport(id: String) async throws -> Bool {
        do {
            let _: Ignored = try await send("DELETE", "api/docs/\(id)", body: Optional<Empty>.none)
        } catch {
            // Ya archivado (otra sesión): se sigue con la eliminación definitiva.
            if error.asBardoError.status != 404 { throw error }
        }
        do {
            let _: Ignored = try await send("DELETE", "api/docs/\(id)/permanent", body: Optional<Empty>.none)
            return true
        } catch {
            let failure = error.asBardoError
            if failure.status == 404 { return true }
            if failure.status == 403 { return false }
            throw failure
        }
    }

    func announceDocument(id: String) async throws {
        let _: Ignored = try await send("POST", "api/docs/\(id)/message", body: Empty(), retry: RetryPolicy.none)
    }

}

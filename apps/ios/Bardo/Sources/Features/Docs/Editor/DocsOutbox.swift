import Foundation
import Observation
import UIKit

/// Un cambio de un documento que todavía no llegó a Bardo: lo último que se
/// escribió (diario) y lo que hay que enviar (cola). Como la cola de la web
/// (production-docs-sync.js), sobrevive a cerrar la app y a quedarse sin red.
struct DocsOutboxEntry: Codable, Identifiable, Equatable, Sendable {
    /// Clave en la cola: el id del documento, o «local-…» si aún no existe en Bardo.
    var id: String
    /// Id en Bardo; nil mientras el documento nuevo no se haya creado.
    var documentID: String?
    /// Id que se envía al crearlo (POST con `id`): repetir el alta no duplica.
    var clientID: String
    var title: String
    var description: String
    /// Markdown completo, con «# Título».
    var markdown: String
    /// Versión sobre la que se escribió (para no pisar a otra persona).
    var baseUpdatedAt: String?
    var personal: Bool
    var savedAt: Date
    var attempts: Int = 0
    /// Último error que no se arregla solo (contenido demasiado grande…).
    var lastError: String?

    var isNew: Bool { documentID == nil }
    var displayTitle: String { EditorMarkdown.displayTitle(title) }

    /// Mismo contenido que guarda el servidor (título, descripción y Markdown
    /// recortados), como docSignature() de la web.
    var signature: DocsSignature {
        DocsSignature(title: title, description: description, markdown: markdown)
    }
}

/// Firma de un documento para reconocer escrituras propias (un envío cuya
/// respuesta se perdió) y no tomarlas por conflictos.
struct DocsSignature: Hashable, Sendable {
    let title: String
    let description: String
    let markdown: String

    init(title: String, description: String, markdown: String) {
        self.title = EditorMarkdown.displayTitle(title)
        self.description = String(description.trimmingCharacters(in: .whitespacesAndNewlines).prefix(1000))
        self.markdown = markdown.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    init(_ document: BardoDocument) {
        self.init(title: document.title ?? "", description: document.description ?? "", markdown: document.markdown ?? "")
    }
}

/// Qué pasó al enviar algo de la cola, para avisarlo una vez.
enum DocsOutboxEvent: Equatable, Identifiable {
    /// 409: otra persona guardó antes. Lo tuyo quedó como copia.
    case conflictCopy(original: String, copy: BardoDocument)
    /// 403: ya no tienes acceso. Lo tuyo quedó como documento personal nuevo.
    case recreated(BardoDocument)

    var id: String {
        switch self {
        case .conflictCopy(_, let copy): "conflict-\(copy.id)"
        case .recreated(let document): "recreated-\(document.id)"
        }
    }

    var message: String {
        switch self {
        case .conflictCopy(_, let copy):
            "Otra persona editó este documento al mismo tiempo. Guardamos tu versión como «\(copy.displayTitle)»."
        case .recreated:
            "Ya no tienes acceso a ese documento. Guardamos tus cambios en un documento nuevo."
        }
    }
}

/// Cola persistente de cambios por cuenta y canal. Se escribe en Application
/// Support con protección de archivo completa. La envía el editor abierto y,
/// para lo que quedó de antes, `DocsDraftsSection` al abrir el canal o al
/// volver la conexión.
@Observable
final class DocsOutbox {
    static let shared = DocsOutbox()

    private(set) var entriesByScope: [String: [DocsOutboxEntry]] = [:]
    /// Avisos para mostrar (conflictos, documentos recreados).
    private(set) var events: [DocsOutboxEvent] = []
    /// No se pudo escribir en el dispositivo (sin espacio…).
    private(set) var storageFailed = false
    /// El borrador que se pidió continuar desde la biblioteca (lo abre NewDocumentView).
    var requestedDraftID: String?

    /// Documentos con el editor abierto: su envío lo hace el editor.
    @ObservationIgnored private var locked: Set<String> = []
    @ObservationIgnored private var flushing: Set<String> = []
    @ObservationIgnored private var loadedScopes: Set<String> = []
    @ObservationIgnored private let directory: URL?

    init(directory: URL? = DocsOutbox.defaultDirectory()) {
        self.directory = directory
    }

    static func defaultDirectory() -> URL? {
        guard let base = try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true) else { return nil }
        #if DEBUG || BARDO_DEMO
        let folder = BardoConfig.isDemo ? "DocsOutboxDemo" : "DocsOutbox"
        #else
        let folder = "DocsOutbox"
        #endif
        return base.appending(path: "Bardo", directoryHint: .isDirectory).appending(path: folder, directoryHint: .isDirectory)
    }

    /// «usuario/servidor/canal»: la cola de la web también va por canal.
    static func scope(userID: String?, channel: ChannelRef) -> String {
        scope(userID: userID, guildID: channel.guildId, channelID: channel.channelId)
    }

    static func scope(userID: String?, guildID: String, channelID: String) -> String {
        "\(userID ?? "anonimo")/\(guildID)/\(channelID)"
    }

    // MARK: Lectura

    func entries(in scope: String) -> [DocsOutboxEntry] {
        load(scope)
        return entriesByScope[scope] ?? []
    }

    func entry(_ id: String, in scope: String) -> DocsOutboxEntry? {
        entries(in: scope).first { $0.id == id }
    }

    /// Borradores de documentos nuevos (nunca llegaron a Bardo).
    func drafts(in scope: String, personal: Bool? = nil) -> [DocsOutboxEntry] {
        entries(in: scope)
            .filter { $0.isNew && (personal == nil || $0.personal == personal) }
            .sorted { $0.savedAt > $1.savedAt }
    }

    /// Cambios sin enviar de documentos que ya existen.
    func pendingChanges(in scope: String) -> [DocsOutboxEntry] {
        entries(in: scope).filter { !$0.isNew }.sorted { $0.savedAt > $1.savedAt }
    }

    // MARK: Escritura

    /// Guarda (o reemplaza) un cambio. Devuelve false si no se pudo escribir en el dispositivo.
    @discardableResult
    func upsert(_ entry: DocsOutboxEntry, in scope: String) -> Bool {
        load(scope)
        var list = entriesByScope[scope] ?? []
        if let index = list.firstIndex(where: { $0.id == entry.id }) {
            var updated = entry
            updated.attempts = list[index].attempts
            list[index] = updated
        } else {
            list.append(entry)
        }
        entriesByScope[scope] = list
        return persist(scope)
    }

    func remove(_ id: String, in scope: String) {
        load(scope)
        guard var list = entriesByScope[scope], list.contains(where: { $0.id == id }) else { return }
        list.removeAll { $0.id == id }
        entriesByScope[scope] = list
        persist(scope)
    }

    /// Quita un cambio solo si sigue siendo el mismo que se envió (si se escribió
    /// algo más mientras tanto, queda para el próximo envío).
    func remove(_ id: String, ifMatching signature: DocsSignature, in scope: String) {
        guard let current = entry(id, in: scope), current.signature == signature else { return }
        remove(id, in: scope)
    }

    func lock(_ id: String) { locked.insert(id) }
    func unlock(_ id: String) { locked.remove(id) }

    func dismiss(_ event: DocsOutboxEvent) {
        events.removeAll { $0 == event }
    }

    func post(_ event: DocsOutboxEvent) {
        if !events.contains(event) { events.append(event) }
    }

    // MARK: Envío

    /// Resultado de enviar un cambio.
    enum SendResult: Equatable {
        case sent(BardoDocument)
        /// Se guardó como copia (conflicto) o como documento nuevo (sin acceso).
        case redirected(BardoDocument)
        /// Hay que reintentar más tarde (sin red, 429, 5xx, importación en curso).
        case retryLater(after: TimeInterval?)
        /// No se arregla reintentando: queda con su error hasta que lo descartes.
        case failed(BardoError)
    }

    /// Envía lo pendiente del canal, en orden y de a uno (como la web, para no
    /// sumar 429). Se detiene al primer «reintentar más tarde».
    func flush(scope: String, docs: DocsStore) async {
        for entry in entries(in: scope).sorted(by: { $0.savedAt < $1.savedAt }) {
            guard !locked.contains(entry.id), !flushing.contains(entry.id) else { continue }
            flushing.insert(entry.id)
            let result = await send(entry, docs: docs)
            flushing.remove(entry.id)
            switch result {
            case .sent, .redirected:
                remove(entry.id, ifMatching: entry.signature, in: scope)
            case .retryLater:
                bumpAttempts(entry.id, error: nil, in: scope)
                return
            case .failed(let error):
                bumpAttempts(entry.id, error: error.errorDescription, in: scope)
            }
        }
    }

    /// Reintenta uno (botón «Reintentar»).
    func retry(_ id: String, scope: String, docs: DocsStore) async -> SendResult? {
        guard let entry = entry(id, in: scope), !flushing.contains(id) else { return nil }
        flushing.insert(id)
        defer { flushing.remove(id) }
        let result = await send(entry, docs: docs)
        switch result {
        case .sent, .redirected: remove(id, ifMatching: entry.signature, in: scope)
        case .retryLater: bumpAttempts(id, error: nil, in: scope)
        case .failed(let error): bumpAttempts(id, error: error.errorDescription, in: scope)
        }
        return result
    }

    /// Envía un cambio con las reglas de la web: nunca pisa lo que guardó otra
    /// persona (409 → copia en conflicto), recrea lo borrado (404) y guarda
    /// como documento nuevo lo que ya no puedes editar (403).
    func send(_ entry: DocsOutboxEntry, docs: DocsStore) async -> SendResult {
        let edit = DocumentEdit(
            title: entry.displayTitle,
            markdown: entry.markdown,
            baseUpdatedAt: entry.isNew ? nil : entry.baseUpdatedAt,
            space: entry.personal ? "personal" : nil,
            description: entry.description,
            id: entry.isNew ? entry.clientID : nil
        )
        do {
            if let documentID = entry.documentID {
                return .sent(try await docs.updateDocument(id: documentID, edit))
            }
            return .sent(try await docs.createDocument(edit))
        } catch {
            let failure = error.asBardoError
            return await recover(entry, edit: edit, from: failure, docs: docs)
        }
    }

    private func recover(_ entry: DocsOutboxEntry, edit: DocumentEdit, from failure: BardoError, docs: DocsStore) async -> SendResult {
        switch (failure.status, failure.code) {
        case (409?, "exists"?):
            // Un alta repetida: si es la nuestra, se guarda encima de esa versión.
            guard let existing = failure.currentDocument else { return .failed(failure) }
            if DocsSignature(existing) == entry.signature { return .sent(existing) }
            var patch = edit
            patch.id = nil
            patch.space = nil
            patch.baseUpdatedAt = existing.updatedAt
            do {
                return .sent(try await docs.updateDocument(id: existing.id, patch))
            } catch {
                return .retryLater(after: error.asBardoError.retryAfter)
            }
        case (409?, "import_pending"?):
            return .retryLater(after: 5)
        case (409?, _):
            let current: BardoDocument?
            if let attached = failure.currentDocument {
                current = attached
            } else if let documentID = entry.documentID {
                current = try? await docs.document(id: documentID)
            } else {
                current = nil
            }
            if let current, DocsSignature(current) == entry.signature {
                return .sent(current)
            }
            return await saveCopy(of: entry, titleSuffix: " (copia en conflicto)", docs: docs) { copy in
                .conflictCopy(original: entry.documentID ?? "", copy: copy)
            }
        case (403?, _) where !entry.isNew:
            return await saveCopy(of: entry, titleSuffix: "", personal: true, docs: docs) { .recreated($0) }
        case (403?, "channel_required"?) where entry.isNew && !entry.personal:
            // Sin permiso en el canal: queda en tus documentos personales.
            return await saveCopy(of: entry, titleSuffix: "", personal: true, docs: docs) { .recreated($0) }
        case (404?, _) where !entry.isNew:
            // Ya no existe: se vuelve a crear con el mismo id, como la web.
            var recreate = edit
            recreate.baseUpdatedAt = nil
            recreate.id = entry.documentID
            do {
                return .redirected(try await docs.createDocument(recreate))
            } catch {
                let again = error.asBardoError
                if again.status == 403 {
                    return await saveCopy(of: entry, titleSuffix: "", personal: true, docs: docs) { .recreated($0) }
                }
                return RetryPolicyHint.isRetryable(again) ? .retryLater(after: again.retryAfter) : .failed(again)
            }
        default:
            return RetryPolicyHint.isRetryable(failure) ? .retryLater(after: failure.retryAfter) : .failed(failure)
        }
    }

    private func saveCopy(of entry: DocsOutboxEntry, titleSuffix: String, personal: Bool? = nil, docs: DocsStore,
                          event: (BardoDocument) -> DocsOutboxEvent) async -> SendResult {
        let title = String((entry.displayTitle + titleSuffix).prefix(200))
        let markdown = Self.retitle(entry.markdown, from: entry.displayTitle, to: title)
        let personalCopy = personal ?? entry.personal
        var edit = DocumentEdit(title: title, markdown: markdown, space: personalCopy ? "personal" : nil,
                                description: entry.description, id: UUID().uuidString.lowercased())
        do {
            let copy = try await docs.createDocument(edit)
            post(event(copy))
            return .redirected(copy)
        } catch {
            let failure = error.asBardoError
            if failure.status == 403, !personalCopy {
                edit.space = "personal"
                if let copy = try? await docs.createDocument(edit) {
                    post(event(copy))
                    return .redirected(copy)
                }
            }
            return RetryPolicyHint.isRetryable(failure) ? .retryLater(after: failure.retryAfter) : .failed(failure)
        }
    }

    /// Cambia el «# Título» del inicio del Markdown.
    static func retitle(_ markdown: String, from old: String, to new: String) -> String {
        let prefix = "# \(old)"
        if markdown.hasPrefix(prefix) {
            return "# \(new)" + markdown.dropFirst(prefix.count)
        }
        return "# \(new)\n\n\(markdown)"
    }

    private func bumpAttempts(_ id: String, error: String?, in scope: String) {
        guard var list = entriesByScope[scope], let index = list.firstIndex(where: { $0.id == id }) else { return }
        list[index].attempts += 1
        list[index].lastError = error
        entriesByScope[scope] = list
        persist(scope)
    }

    // MARK: Archivo

    private func fileURL(_ scope: String) -> URL? {
        let name = scope.map { $0.isLetter || $0.isNumber || $0 == "-" ? String($0) : "_" }.joined()
        return directory?.appending(path: "\(name).json")
    }

    private func load(_ scope: String) {
        guard !loadedScopes.contains(scope) else { return }
        loadedScopes.insert(scope)
        guard let url = fileURL(scope), let data = try? Data(contentsOf: url),
              let list = try? JSONDecoder().decode([DocsOutboxEntry].self, from: data) else { return }
        entriesByScope[scope] = list
    }

    @discardableResult
    private func persist(_ scope: String) -> Bool {
        guard let url = fileURL(scope) else {
            storageFailed = true
            return false
        }
        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            let list = entriesByScope[scope] ?? []
            if list.isEmpty {
                try? FileManager.default.removeItem(at: url)
            } else {
                let data = try JSONEncoder().encode(list)
                try data.write(to: url, options: [.atomic, .completeFileProtection])
            }
            if storageFailed { storageFailed = false }
            return true
        } catch {
            storageFailed = true
            return false
        }
    }
}

/// Qué errores se arreglan solos esperando (como isRetryableError() de la web).
enum RetryPolicyHint {
    static func isRetryable(_ error: BardoError) -> Bool {
        switch error {
        case .offline: return true
        case .server(let status, _, _, _): return status == 429 || status >= 500
        default: return false
        }
    }
}

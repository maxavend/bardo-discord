import Foundation
import Observation

/// Documentos de un canal abierto: lo reciente que comparten Inicio, Tareas y
/// el lector (`documents`), el historial paginado de la biblioteca (`page`) y
/// las acciones que los mantienen al día. Habla solo con `DocsAPI`;
/// `ChannelSpace` le entrega la conexión al abrir el canal.
///
/// Nunca pide `GET /api/docs?initial=1`: esa forma consume los «abrir» que la
/// persona tocó en Discord. Todo va por el historial paginado (`summary=1`).
@Observable
final class DocsStore {
    /// Lo reciente del canal y lo personal (primera página, sin Markdown).
    private(set) var documents: LoadState<[BardoDocument]> = .loading
    /// Conteos por espacio que ya mandó el servidor (activos y archivados).
    private(set) var spaceCounts: [DocsSpace: DocsCounts] = [:]
    /// Documentos que el servidor negó (403): no se muestran hasta que una
    /// lectura vuelva a dar acceso (docs-visibility.js).
    private(set) var deniedIDs: Set<String> = []
    /// Recién creados en el canal: el lector ofrece compartirlos ahí.
    private(set) var sharePromptIDs: Set<String> = []
    /// Último documento abierto en este canal, para «Seguir leyendo».
    private(set) var lastOpened: DocsLastOpened?
    /// Cuántas veces cambió cada documento en este dispositivo (archivar,
    /// restaurar, enlace, traslado, guardar). El lector lo observa para no
    /// quedarse con una versión vieja de lo que se hizo desde un menú.
    private(set) var versions: [String: Int] = [:]
    /// Avisos breves («Documento archivado · Deshacer»): la cola de la ventana
    /// (`ChannelSpace.attachToasts`), así siguen visibles al volver atrás.
    @ObservationIgnored var toasts = ToastCenter()

    // MARK: Puntos de integración con el editor (equipo del editor)

    /// Importaciones que no se pudieron convertir: id → explicación. El lector
    /// muestra «No pudimos leer este archivo» con «Descargar original» y «Eliminar».
    var importFailures: [String: String] = [:]
    /// Espacio que otra pantalla pidió mostrar en la biblioteca (Inicio,
    /// «Personal (n)», como #docs-personal en la web). La biblioteca lo toma y lo vacía.
    var requestedLibraryScope: DocsLibraryScope?

    /// Ámbito de este canal y persona en `PendingImports` (lo fija `configure`).
    @ObservationIgnored private var importScope: String?

    /// Por qué no se pudo convertir una importación, si falló: lo que marcó esta
    /// pantalla (`importFailures`) o la conversión en el dispositivo
    /// (`PendingImports`). Una sola fuente para el lector, las filas y los menús.
    func importFailure(for id: String) -> String? {
        if let message = importFailures[id] { return message }
        guard let importScope else { return nil }
        return PendingImports.shared.failure(for: id, scope: importScope)?.message
    }

    /// Borrador de un documento nuevo que quedó sin terminar en este dispositivo.
    /// La biblioteca lo ofrece como «Borrador sin terminar».
    var unfinishedDraft: DocsDraftSummary?
    /// Descarta el borrador (lo llama «Empezar otro»). Lo asigna el editor.
    @ObservationIgnored var discardDraft: (() -> Void)?

    @ObservationIgnored private var api: (any DocsAPI)?
    @ObservationIgnored private var pages: [DocsPageKey: DocsHistoryPage] = [:]
    /// Última versión conocida de cada documento (fila o lector).
    @ObservationIgnored private var cache: [String: BardoDocument] = [:]
    /// Línea del Markdown que se leía, por documento (lector ↔ editor).
    @ObservationIgnored private var readingLines: [String: Int] = [:]
    @ObservationIgnored private var memory: DocsReadingMemory?

    func attach(_ api: any DocsAPI) {
        self.api = api
    }

    /// Canal y persona, para recordar lo último leído por separado (como las
    /// claves `guild:canal:usuario` de la web). Lo llaman las vistas.
    func configure(guildID: String, channelID: String, userID: String?) {
        importScope = DocsOutbox.scope(userID: userID, guildID: guildID, channelID: channelID)
        let key = DocsReadingMemory.key(guildID: guildID, channelID: channelID, userID: userID)
        guard memory?.key != key else { return }
        memory = DocsReadingMemory(key: key)
        isConfigured = true
        lastOpened = memory?.load()
    }

    /// Ya sabe de qué canal y persona es lo que recuerda.
    private(set) var isConfigured = false

    func reload() async {
        // Lo que ya estaba abierto en la biblioteca se vuelve a pedir al verlo.
        for page in pages.values { page.isStale = true }
        await reloadRecent()
    }

    /// «Tirar para actualizar» en la biblioteca: la lista visible se pide una
    /// sola vez y las demás quedan para cuando se vean. Si la visible es la
    /// misma que lo reciente («Todos», activos, sin búsqueda), basta con ella.
    func refresh(_ current: DocsHistoryPage) async {
        for page in pages.values where page !== current { page.isStale = true }
        if current.key != DocsPageKey.recent { await reloadRecent() }
        await loadFirstPage(current)
    }

    private func reloadRecent() async {
        guard let api else { return }
        let result = await Result.capture { try await api.documentPage(DocsPageRequest(space: .all)) }
        if case .success(let page) = result {
            for row in page.documents { remember(row) }
            deniedIDs.subtract(page.documents.map(\.id))
        }
        documents = documents.merging(result.map { DocsHistoryMerge.sorted($0.documents.filter { !$0.isArchived }, archived: false) })
    }

    /// Conteos de «Este canal» y «Personal» (activos y archivados) sin abrir
    /// esos espacios: la vista «Todos» no trae conteos propios (el servidor
    /// solo los da por espacio). `force` vuelve a pedir los que ya se tienen.
    func loadCounts(force: Bool = false) async {
        guard let api else { return }
        for space in [DocsSpace.channel, .personal] where force || spaceCounts[space] == nil {
            // Una fila basta: lo que interesa son los conteos de la primera página.
            // Un 403 (sin acceso al canal) deja ese conteo sin mostrar.
            guard let response = try? await api.documentPage(DocsPageRequest(space: space, limit: 1)) else { continue }
            if let counts = response.counts { spaceCounts[space] = counts }
        }
    }

    /// Lo que ya trajo una lista, para no mostrar una pantalla vacía mientras carga.
    func summary(id: String) -> BardoDocument? {
        guard !deniedIDs.contains(id) else { return nil }
        return cache[id] ?? documents.value?.first { $0.id == id }
    }

    // MARK: Historial paginado

    /// La página de un espacio, pestaña y búsqueda. Se conserva mientras se
    /// cambia de pestaña; las búsquedas viejas se olvidan.
    func page(space: DocsSpace, archived: Bool, query: String) -> DocsHistoryPage {
        let key = DocsPageKey(space: space, archived: archived, query: DocsPageKey.normalizedQuery(query))
        if let existing = pages[key] { return existing }
        // Solo una búsqueda a la vez en memoria.
        if !key.query.isEmpty {
            for old in pages.keys where !old.query.isEmpty { pages[old] = nil }
        }
        let page = DocsHistoryPage(key: key)
        pages[key] = page
        return page
    }

    /// Primera página (o recarga) de `page`.
    /// Lo que ya se ve se conserva hasta que llega la respuesta (sin parpadeo
    /// al actualizar); una respuesta vieja nunca pisa a la nueva.
    func loadFirstPage(_ page: DocsHistoryPage) async {
        page.generation += 1
        await fetch(page, cursor: nil)
    }

    /// Siguiente página. Un error guarda el cursor: «Reintentar» sigue desde ahí.
    func loadNextPage(_ page: DocsHistoryPage) async {
        guard page.state != .loading else { return }
        guard page.hasLoaded else {
            await loadFirstPage(page)
            return
        }
        guard let cursor = page.nextCursor else {
            // Falló una actualización: «Reintentar» la repite.
            if case .error = page.state { await loadFirstPage(page) }
            return
        }
        await fetch(page, cursor: cursor)
    }

    private func fetch(_ page: DocsHistoryPage, cursor: String?) async {
        guard let api else { return }
        let generation = page.generation
        page.state = .loading
        let request = DocsPageRequest(space: page.key.space, archived: page.key.archived, query: page.key.query, cursor: cursor)
        do {
            let response = try await api.documentPage(request)
            guard page.generation == generation else { return }
            let rows = response.documents
            for row in rows { remember(row) }
            deniedIDs.subtract(rows.map(\.id))
            page.rows = DocsHistoryMerge.appending(cursor == nil ? [] : page.rows, rows)
            if cursor == nil && page.key == DocsPageKey.recent {
                // Es la misma primera página que comparten Inicio y Tareas.
                documents = .loaded(DocsHistoryMerge.sorted(rows.filter { !$0.isArchived }, archived: false))
            }
            page.nextCursor = response.nextCursor
            page.hasLoaded = true
            page.isStale = false
            if let counts = response.counts { spaceCounts[page.key.space] = counts }
            page.state = .ready
        } catch {
            guard page.generation == generation, !Task.isCancelled else {
                // Se dejó de mirar esta lista: se pedirá de nuevo al volver.
                if page.generation == generation { page.state = page.hasLoaded ? .ready : .idle }
                return
            }
            let failure = error.asBardoError
            switch failure.status {
            case 401?, 403?:
                // Ya no puede ver este espacio: se vacía, sin borrar nada local.
                page.rows = []
                page.nextCursor = nil
                page.state = .denied(DocsErrorCopy.userFacing(failure, fallback: "Ya no tienes acceso a este canal de Discord."))
            case 400? where failure.code == "invalid_cursor":
                // El cursor ya no sirve (cambió el canal o la sesión): se empieza de nuevo.
                page.reset()
                page.state = .error("Vuelve a abrir el historial para actualizar la lista.")
            default:
                // Sin conexión, Bardo ocupado (429, con la espera que pida) o el texto del servidor.
                page.state = .error(DocsErrorCopy.userFacing(failure, fallback: "No se pudo cargar el historial de documentos."))
            }
        }
    }

    // MARK: Lecturas de detalle

    func document(id: String) async throws -> BardoDocument {
        guard let api else { throw BardoError.sessionEnded }
        do {
            let document = try await api.document(id: id)
            deniedIDs.remove(id)
            upsert(document)
            return document
        } catch {
            let failure = error.asBardoError
            if failure.status == 403 || failure.status == 404 { revoke(id) }
            throw failure
        }
    }

    // MARK: Escrituras

    /// Crea un documento y lo suma a las listas. Un documento del canal creado
    /// por el editor ofrece compartirlo en el canal, como la web.
    func createDocument(_ edit: DocumentEdit) async throws -> BardoDocument {
        try await create(edit, offerSharing: edit.space != "personal")
    }

    func create(_ edit: DocumentEdit, offerSharing: Bool) async throws -> BardoDocument {
        guard let api else { throw BardoError.sessionEnded }
        let created: BardoDocument
        var adopted = false
        do {
            created = try await api.createDocument(edit)
        } catch let error as BardoError where error.status == 409 && error.code == "exists" && edit.id != nil {
            // El alta ya había llegado (se perdió la respuesta): se adopta.
            guard var existing: BardoDocument = error.payloadValue("document") else { throw error }
            // El servidor la describe sin su espacio personal (`serialize` sin acceso).
            if edit.space == "personal" && !existing.isPersonal {
                existing = existing.replacing(space: "personal", role: .some("owner"), linkAccess: .some("none"))
            }
            created = existing
            adopted = cache[existing.id] != nil
        }
        if !adopted { adjustCounts(for: created, active: 1) }
        upsert(created)
        if offerSharing && !created.isPersonal { sharePromptIDs.insert(created.id) }
        return created
    }

    /// Guarda un documento y actualiza su fila en las listas.
    func updateDocument(id: String, _ edit: DocumentEdit) async throws -> BardoDocument {
        guard let api else { throw BardoError.sessionEnded }
        do {
            let saved = try await api.updateDocument(id: id, edit)
            upsert(saved)
            return saved
        } catch {
            let failure = error.asBardoError
            if failure.status == 404 { revoke(id) }
            throw failure
        }
    }

    /// Archiva. Devuelve el documento como quedó (para «Deshacer»).
    @discardableResult
    func archive(_ document: BardoDocument) async throws -> BardoDocument {
        guard let api else { throw BardoError.sessionEnded }
        let response = try await api.archiveDocument(id: document.id)
        var archived = response ?? document.replacing(archived: true)
        if archived.archivedAt == nil { archived.archivedAt = Date().formatted(.iso8601) }
        if !document.isArchived { adjustCounts(for: document, active: -1, archived: 1) }
        upsert(archived)
        if lastOpened?.id == document.id { forgetLastOpened() }
        return archived
    }

    @discardableResult
    func restore(_ document: BardoDocument) async throws -> BardoDocument {
        guard let api else { throw BardoError.sessionEnded }
        let response = try await api.restoreDocument(id: document.id)
        var restored = response ?? document.replacing(archived: false)
        restored.archivedAt = nil
        if document.isArchived { adjustCounts(for: document, active: 1, archived: -1) }
        upsert(restored)
        return restored
    }

    func deletePermanently(_ document: BardoDocument) async throws {
        guard let api else { throw BardoError.sessionEnded }
        try await api.deleteDocumentPermanently(id: document.id)
        adjustCounts(for: document, active: document.isArchived ? 0 : -1, archived: document.isArchived ? -1 : 0)
        remove(document.id)
        importFailures[document.id] = nil
    }

    func setLinkAccess(_ document: BardoDocument, to access: DocsLinkAccess) async throws -> BardoDocument {
        guard let api else { throw BardoError.sessionEnded }
        let updated = try await api.setLinkAccess(id: document.id, access)
        upsert(merged(updated, over: document))
        return updated
    }

    func moveToChannel(_ document: BardoDocument) async throws -> BardoDocument {
        guard let api else { throw BardoError.sessionEnded }
        let moved = try await api.moveDocumentToChannel(id: document.id)
        adjustCounts(for: document, active: -1)
        adjustCounts(for: moved, active: 1)
        upsert(merged(moved, over: document))
        return moved
    }

    @discardableResult
    func publish(_ document: BardoDocument, plannerSessionId: String? = nil) async throws -> String? {
        guard let api else { throw BardoError.sessionEnded }
        let messageID = try await api.publishDocument(id: document.id, plannerSessionId: plannerSessionId)
        sharePromptIDs.remove(document.id)
        return messageID
    }

    func export(_ document: BardoDocument, format: DocsExportFormat) async throws -> DocsExportFile {
        guard let api else { throw BardoError.sessionEnded }
        do {
            return try await api.exportDocument(id: document.id, format: format)
        } catch let error as BardoError where error == .offline && format == .md && document.markdown != nil {
            // Sin conexión, el Markdown se arma aquí (como la web fuera de Discord).
            let text = DocsText.exportMarkdown(document)
            return DocsExportFile(data: Data(text.utf8), fileName: DocsFileNames.fallbackName(title: document.displayTitle, format: .md), mimeType: format.mimeType)
        }
    }

    /// Aviso breve. Sin `style`, lo que empieza con «No se pudo…» se muestra como error.
    func showToast(_ text: String, style: Toast.Style? = nil, systemImage: String? = nil) {
        toasts.show(text, style: style, systemImage: systemImage)
    }

    /// «Documento archivado · Deshacer»: restaura el documento.
    func showArchivedToast(_ document: BardoDocument) {
        toasts.show("Documento archivado", style: .success, systemImage: "archivebox.fill",
                    actionTitle: "Deshacer", tag: "docs-undo-\(document.id)") { [weak self] in
            guard let self else { return }
            Task {
                do {
                    try await self.restore(document)
                    self.showToast("Documento restaurado", style: .success, systemImage: "arrow.uturn.backward.circle.fill")
                } catch {
                    self.showToast(DocsErrorCopy.userFacing(error.asBardoError, fallback: "No se pudo restaurar el documento. Inténtalo de nuevo."), style: .error)
                }
            }
        }
    }

    /// El lector de `id` ofrecerá compartirlo en el canal (un documento recién
    /// creado o importado en el canal).
    func offerSharing(_ id: String) {
        sharePromptIDs.insert(id)
    }

    func dismissSharePrompt(_ id: String) {
        sharePromptIDs.remove(id)
    }

    // MARK: Lectura

    /// Abrió un documento: queda como «Seguir leyendo».
    func noteOpened(_ document: BardoDocument, line: Int?) {
        guard !document.isArchived else { return }
        let entry = DocsLastOpened(document: document, line: line ?? lastOpened.flatMap { $0.id == document.id ? $0.line : nil } ?? 0)
        lastOpened = entry
        memory?.save(entry)
    }

    /// Dónde va la lectura (lo guarda al desplazarse, con calma).
    func noteReadingLine(_ line: Int, for id: String) {
        readingLines[id] = line
        guard var entry = lastOpened, entry.id == id, entry.line != line else { return }
        entry.line = line
        entry.at = Date()
        lastOpened = entry
        memory?.save(entry)
    }

    /// Línea del Markdown (desde 0, contando «# Título») que se veía arriba en
    /// el lector. El editor la usa para abrir en el mismo lugar.
    func readingLine(for id: String) -> Int? { readingLines[id] }

    /// El editor indica dónde quedó al terminar; el lector vuelve ahí.
    func rememberReadingLine(_ line: Int, for id: String) { readingLines[id] = line }

    func forgetLastOpened() {
        lastOpened = nil
        memory?.save(nil)
    }

    // MARK: Cambios locales

    /// El servidor negó el acceso o el documento ya no existe: sale de las
    /// listas sin tocar lo que haya sin enviar.
    func revoke(_ id: String) {
        deniedIDs.insert(id)
        remove(id)
    }

    /// Una versión nueva de un documento: se actualiza en cada lista donde corresponde.
    func upsert(_ document: BardoDocument) {
        deniedIDs.remove(document.id)
        remember(document)
        versions[document.id, default: 0] += 1
        if case .loaded(var list) = documents {
            list.removeAll { $0.id == document.id }
            if !document.isArchived { list.append(listed(document)) }
            documents = .loaded(DocsHistoryMerge.sorted(list, archived: false))
        }
        for page in pages.values { page.apply(listed(document)) }
        if lastOpened?.id == document.id {
            if document.isArchived {
                forgetLastOpened()
            } else if var entry = lastOpened {
                entry.refresh(from: document)
                lastOpened = entry
                memory?.save(entry)
            }
        }
    }

    private func remove(_ id: String) {
        cache[id] = nil
        if case .loaded(var list) = documents {
            list.removeAll { $0.id == id }
            documents = .loaded(list)
        }
        for page in pages.values { page.remove(id) }
        if lastOpened?.id == id { forgetLastOpened() }
        sharePromptIDs.remove(id)
    }

    private func remember(_ document: BardoDocument) {
        if let previous = cache[document.id], document.markdown == nil || document.markdown?.isEmpty == true {
            // Un resumen no borra el Markdown que ya se tenía de la misma versión.
            var merged = document
            if previous.updatedAt == document.updatedAt { merged.markdown = previous.markdown }
            cache[document.id] = merged
        } else {
            cache[document.id] = document
        }
    }

    /// Las filas no guardan el Markdown, como las de la API.
    private func listed(_ document: BardoDocument) -> BardoDocument {
        var row = document
        row.markdown = nil
        return row
    }

    /// Las respuestas de enlace y traslado traen el documento sin cuerpo a veces.
    private func merged(_ update: BardoDocument, over previous: BardoDocument) -> BardoDocument {
        var result = update
        if result.markdown?.isEmpty != false { result.markdown = previous.markdown }
        return result
    }

    private func adjustCounts(for document: BardoDocument, active: Int = 0, archived: Int = 0) {
        let space: DocsSpace = document.isPersonal ? .personal : .channel
        guard var counts = spaceCounts[space] else { return }
        counts.active = max(0, counts.active + active)
        counts.archived = max(0, counts.archived + archived)
        spaceCounts[space] = counts
    }
}

// MARK: Página del historial

struct DocsPageKey: Hashable {
    let space: DocsSpace
    let archived: Bool
    let query: String

    /// La primera página de lo reciente (`documents`): todos, activos, sin búsqueda.
    static let recent = DocsPageKey(space: .all, archived: false, query: "")

    /// Como la web: sin espacios a los lados y hasta 200 caracteres.
    static func normalizedQuery(_ query: String) -> String {
        String(query.trimmingCharacters(in: .whitespacesAndNewlines).prefix(DocsPageRequest.maxQueryLength))
    }
}

/// Una lista del historial (espacio, pestaña y búsqueda) con su cursor.
@Observable
final class DocsHistoryPage {
    enum State: Equatable {
        case idle
        case loading
        case ready
        case error(String)
        case denied(String)
    }

    let key: DocsPageKey
    var rows: [BardoDocument] = []
    var nextCursor: String?
    var state: State = .idle
    var hasLoaded = false
    /// Hay que volver a pedirla al mostrarla (se recargó el canal).
    var isStale = false
    @ObservationIgnored var generation = 0

    init(key: DocsPageKey) {
        self.key = key
    }

    var isWaitingForFirstPage: Bool { !hasLoaded && (state == .loading || state == .idle) }

    func reset() {
        generation += 1
        rows = []
        nextCursor = nil
        hasLoaded = false
        state = .idle
    }

    /// Un cambio hecho en este dispositivo (guardar, archivar, mover…).
    func apply(_ document: BardoDocument) {
        let belongs = DocsHistoryMerge.belongs(document, space: key.space, archived: key.archived)
        if let index = rows.firstIndex(where: { $0.id == document.id }) {
            if belongs {
                rows[index] = document
                if key.query.isEmpty { rows = DocsHistoryMerge.sorted(rows, archived: key.archived) }
            } else {
                rows.remove(at: index)
            }
        } else if belongs, key.query.isEmpty, hasLoaded {
            rows = DocsHistoryMerge.sorted(rows + [document], archived: key.archived)
        }
    }

    func remove(_ id: String) {
        rows.removeAll { $0.id == id }
    }
}

// MARK: Seguir leyendo

/// Borrador de un documento nuevo que el editor guardó en el dispositivo.
struct DocsDraftSummary: Hashable {
    var title: String
    var personal: Bool
}

/// Último documento abierto en un canal: id, dónde se leía y lo necesario
/// para mostrar la fila sin pedirlo («Creado en Bardo · Camila · hace 2 horas»).
struct DocsLastOpened: Codable, Hashable {
    var id: String
    var line: Int
    var at: Date
    var title: String
    var personal: Bool
    var origin: String
    var author: String?
    var updatedAt: String?

    init(document: BardoDocument, line: Int, at: Date = .now) {
        id = document.id
        self.line = line
        self.at = at
        title = document.displayTitle
        personal = document.isPersonal
        origin = DocsFormat.origin(document)
        author = DocsFormat.author(document)
        updatedAt = document.updatedAt ?? document.createdAt
    }

    mutating func refresh(from document: BardoDocument) {
        title = document.displayTitle
        personal = document.isPersonal
        origin = DocsFormat.origin(document)
        author = DocsFormat.author(document)
        updatedAt = document.updatedAt ?? document.createdAt
    }
}

/// Guarda «Seguir leyendo» por servidor, canal y persona (UserDefaults).
struct DocsReadingMemory {
    let key: String
    var defaults: UserDefaults = .standard

    static func key(guildID: String, channelID: String, userID: String?) -> String {
        "bardo.docs.last-opened.v1@\(guildID):\(channelID)\(userID.map { ":\($0)" } ?? "")"
    }

    func load() -> DocsLastOpened? {
        guard let data = defaults.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(DocsLastOpened.self, from: data)
    }

    func save(_ entry: DocsLastOpened?) {
        if let entry, let data = try? JSONEncoder().encode(entry) {
            defaults.set(data, forKey: key)
        } else {
            defaults.removeObject(forKey: key)
        }
    }
}

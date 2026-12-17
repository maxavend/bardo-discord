import Foundation
import Observation

/// Estado de guardado del tablero, con los textos de la web (STATUS_TEXT).
enum KanbanSyncStatus: Equatable {
    case idle, saving, saved, offline

    var text: String? {
        switch self {
        case .saving: "Guardando…"
        case .offline: "Sin conexión · tus cambios se guardarán al reconectar"
        case .idle, .saved: nil
        }
    }
}

/// Aviso breve (el «toast» de la web): conflictos, tareas archivadas por otra
/// persona, rechazos del servidor.
/// Tareas de un canal abierto: el tablero que comparten Inicio, la pestaña
/// Tareas y el detalle. Port del motor de la web (kanban-sync.js):
/// - Lo que se ve = servidor + cambios pendientes (`KanbanEngine.apply`).
/// - Los cambios salen en orden, uno a la vez. Las ediciones de una tarjeta se
///   agrupan y salen 800 ms después del último cambio; altas, movimientos y
///   archivados salen de inmediato.
/// - Sin conexión, 429 y 5xx: se reintenta con espera creciente (respetando
///   Retry-After) y la cola queda guardada en el dispositivo.
/// - 409: fusión por campo; 404/410/422: se descarta el cambio y se avisa.
/// - Poll cada 4 s con `since=rev` mientras el tablero o Inicio están a la vista.
@Observable
final class TasksStore {
    static let pollInterval: TimeInterval = 4
    static let patchDebounce: TimeInterval = 0.8
    static let maxBackoff: TimeInterval = 30

    /// Lo que se ve: servidor + cambios pendientes.
    private(set) var view = KanbanServerState()
    private(set) var capabilities: KanbanCapabilities?
    private(set) var status: KanbanSyncStatus = .idle
    private(set) var loaded = false
    private(set) var loadError: BardoError?
    private(set) var pendingCount = 0
    /// Avisos breves («Tarea #N archivada · Deshacer», conflictos, rechazos):
    /// la cola de la ventana (`ChannelSpace.attachToasts`).
    @ObservationIgnored var toasts = ToastCenter()
    /// Tarea que un aviso pidió abrir («Ver»); el tablero la abre y lo vacía.
    var requestedCardID: String?
    /// Tarea recién archivada desde la app (su detalle se cierra, no se busca).
    @ObservationIgnored private(set) var justArchivedID: String?
    /// Error de una escritura directa de otro módulo (altas masivas), para avisarlo una vez.
    var writeError: BardoError?

    @ObservationIgnored private(set) var server = KanbanServerState()
    @ObservationIgnored private(set) var ops: [KanbanOp] = []
    @ObservationIgnored private var api: (any KanbanAPI)?
    @ObservationIgnored private var scope: String?
    @ObservationIgnored private var userID: String?
    @ObservationIgnored private var accessDenied: BardoError?
    @ObservationIgnored private var accessRevision = 0
    @ObservationIgnored private var flushTimer: Task<Void, Never>?
    @ObservationIgnored private var saveTimer: Task<Void, Never>?
    @ObservationIgnored private var loadTask: Task<Void, Never>?
    @ObservationIgnored private var flushing = false
    @ObservationIgnored private var inFlightOpID: String?
    @ObservationIgnored private var attempt = 0
    @ObservationIgnored private var polling = false
    @ObservationIgnored private var pausedPolls = 0
    @ObservationIgnored private var lastPoll = Date.distantPast
    /// Reloj inyectable para las pruebas.
    @ObservationIgnored var now: () -> Date = { Date() }

    init() {}

    func attach(_ api: any KanbanAPI) {
        self.api = api
        scope = api.kanbanCacheScope
        if let scope, let snapshot = KanbanCache.load(scope: scope) {
            if userID == nil || snapshot.userID == nil || snapshot.userID == userID {
                server = snapshot.server
                ops = snapshot.ops
                userID = userID ?? snapshot.userID
                loaded = server.board != nil
            } else {
                KanbanCache.remove(scope: scope)
            }
        }
        recompute()
    }

    /// La persona de la sesión: la copia local solo se muestra a quien la guardó.
    func bind(userID id: String?) {
        guard let id, id != userID else { return }
        if userID != nil {
            // Otra cuenta en el mismo dispositivo: nada de lo anterior se muestra.
            server = KanbanServerState()
            ops = []
            loaded = false
            if let scope { KanbanCache.remove(scope: scope) }
            recompute()
            Task { await reload() }
        }
        userID = id
        persist()
    }

    /// Borra las copias de todos los canales (al cerrar sesión).
    static func wipeAllCaches() {
        KanbanCache.removeAll()
    }

    // MARK: Lectura

    var kanban: LoadState<KanbanResponse> {
        if loaded, let board = view.board {
            return .loaded(KanbanResponse(board: board, cards: Array(view.cards.values), capabilities: capabilities))
        }
        if let loadError { return .failed(loadError) }
        return .loading
    }

    var board: KanbanBoard? { view.board }
    /// Tareas activas (no archivadas).
    var cards: [KanbanCard] { Array(view.cards.values) }
    func card(_ id: String) -> KanbanCard? { view.cards[id] }
    /// Tarjetas de una columna en su orden.
    func cards(in columnID: String) -> [KanbanCard] { KanbanEngine.cardsInColumn(view.cards, columnID) }
    var hasPendingChanges: Bool { !ops.isEmpty }

    /// Carga completa con capacidades (Inicio y Tareas comparten la misma carga).
    func reload() async {
        if let loadTask {
            await loadTask.value
            return
        }
        let task = Task { await self.load() }
        loadTask = task
        await task.value
        loadTask = nil
    }

    private func load() async {
        guard let api else { return }
        let revision = accessRevision
        do {
            var response = try await api.kanban(since: nil, capabilities: true)
            guard revision == accessRevision else { return }
            guard response.board != nil else { throw BardoError.unexpected }
            response.full = true
            accessDenied = nil
            server = KanbanEngine.applyBoardResponse(server, response)
            capabilities = response.capabilities
            loaded = true
            loadError = nil
            if status == .offline { status = .idle }
            persist()
            recompute()
            scheduleFlush()
        } catch {
            let failure = error.asBardoError
            if handleAccess(failure, boardRead: true) { return }
            guard revision == accessRevision else { return }
            loadError = failure
            loaded = server.board != nil
            recompute()
            if Self.isRetryable(failure) { scheduleFlush() }
        }
    }

    /// Cambios desde el último rev (o `{unchanged:true}`).
    func poll() async {
        guard let api, loaded, !polling, pausedPolls == 0, accessDenied == nil else { return }
        polling = true
        defer { polling = false }
        lastPoll = now()
        let revision = accessRevision
        do {
            let response = try await api.kanban(since: server.cursor, capabilities: false)
            guard revision == accessRevision, accessDenied == nil, pausedPolls == 0 else { return }
            let recovered = loadError != nil
            let changed = response.unchanged != true
            if changed {
                guard response.board != nil else { throw BardoError.unexpected }
                server = KanbanEngine.applyBoardResponse(server, response)
                persist()
            }
            loadError = nil
            if recovered || changed { recompute() }
            if status == .offline { status = .idle }
            if !ops.isEmpty { scheduleFlush() }
        } catch {
            let failure = error.asBardoError
            if handleAccess(failure, boardRead: true) { return }
            if revision == accessRevision, Self.isRetryable(failure) {
                loadError = failure
                status = .offline
            }
        }
    }

    /// Consulta cambios cada 4 s mientras la vista que lo llama esté activa
    /// (`.task` del tablero, del detalle o de Inicio). Al salir, envía lo pendiente.
    func live() async {
        if !loaded, loadTask == nil, accessDenied == nil { await reload() }
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(Self.pollInterval))
            guard !Task.isCancelled else { break }
            if !loaded {
                // La primera carga falló por algo pasajero (sin conexión, 5xx): se
                // reintenta sola en vez de quedarse en el error hasta «Reintentar».
                if accessDenied == nil, loadTask == nil, loadError.map(Self.isRetryable) ?? true { await reload() }
                continue
            }
            // Varias vistas a la vez no multiplican las consultas.
            if now().timeIntervalSince(lastPoll) >= Self.pollInterval - 0.5 { await poll() }
        }
        flushNow()
    }

    /// Se recuperó la conexión: consulta y envía lo pendiente sin esperar.
    func connectivityRestored() {
        guard loaded else {
            Task { await reload() }
            return
        }
        attempt = 0
        Task { await poll() }
        scheduleFlush()
    }

    /// El arrastre no debe pelear con el poll.
    func pausePolling() { pausedPolls += 1 }
    func resumePolling() { pausedPolls = max(0, pausedPolls - 1) }

    // MARK: Altas y ediciones (optimistas, en cola)

    /// Alta optimista: la tarjeta aparece al instante y sale con un id propio.
    @discardableResult
    func enqueueCreate(_ draft: KanbanCardDraft) -> String {
        let id = draft.id ?? KanbanEngine.newID()
        let stamp = now().formatted(.iso8601)
        var card = KanbanCard(
            id: id,
            number: nil,
            columnId: draft.columnId ?? view.board?.defaultColumnID,
            title: KanbanText.clip(draft.title.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "\n", with: " "), KanbanLimits.title),
            assignee: draft.assigneeId.flatMap { $0.isEmpty ? nil : KanbanCard.Assignee(id: $0, name: draft.assigneeName) },
            dueDate: (draft.dueDate?.isEmpty == false) ? draft.dueDate : nil,
            archivedAt: nil
        )
        card.description = KanbanText.clip(draft.description ?? "", KanbanLimits.description)
        card.priority = draft.priority ?? KanbanPriority.normal.rawValue
        card.tagIds = draft.tagIds ?? []
        card.subtasks = draft.subtasks ?? []
        card.docIds = draft.docIds ?? []
        card.projectId = draft.projectId
        card.sourceRef = draft.sourceRef
        card.threadPending = false
        card.notifications = KanbanNotifications(channel: nil, dm: nil)
        card.version = 1
        card.rev = -1
        card.createdAt = stamp
        card.updatedAt = stamp
        dispatch(KanbanOp(opId: KanbanEngine.newID(), kind: .create, card: card, afterId: draft.afterId, beforeId: draft.beforeId))
        return id
    }

    /// Compatibilidad: alta que devuelve la tarjeta optimista (ya visible).
    @discardableResult
    func createCard(_ draft: KanbanCardDraft) async -> KanbanCard? {
        guard view.board != nil else { return nil }
        if view.cards.count >= KanbanLimits.activeCards {
            notify("El tablero llegó al máximo de \(KanbanLimits.activeCards) tareas activas. Archiva las que ya no necesites para crear más.", style: .warning)
            return nil
        }
        let id = enqueueCreate(draft)
        return view.cards[id]
    }

    /// Agrupa ediciones de la misma tarjeta mientras no hayan salido.
    func patchCard(_ id: String, _ fields: KanbanFields) {
        guard !fields.isEmpty, let card = view.cards[id] else { return }
        let serverCard = server.cards[id]
        if let index = ops.firstIndex(where: { $0.kind == .create && $0.card?.id == id }), ops[index].opId != inFlightOpID {
            // La tarjeta aún no existe en el servidor: se edita el alta pendiente.
            ops[index].card = ops[index].card?.applying(fields)
            persist()
            recompute()
            return
        }
        let ready = now().addingTimeInterval(Self.patchDebounce)
        if let last = ops.indices.last, ops[last].kind == .patch, ops[last].id == id, ops[last].opId != inFlightOpID {
            var base = ops[last].base ?? [:]
            for field in fields.keys where base[field] == nil { base[field] = card.fieldValue(field) }
            ops[last].fields = (ops[last].fields ?? [:]).merging(fields) { _, new in new }
            ops[last].base = base
            ops[last].readyAt = ready
            persist()
            recompute()
            scheduleFlush(after: Self.patchDebounce)
            return
        }
        var base: KanbanFields = [:]
        for field in fields.keys { base[field] = card.fieldValue(field) }
        dispatch(KanbanOp(opId: KanbanEngine.newID(), kind: .patch, readyAt: ready, id: id,
                          fields: fields, base: base, baseVersion: serverCard?.version ?? card.version))
    }

    /// Compatibilidad con la API anterior.
    @discardableResult
    func updateCard(id: String, _ patch: KanbanCardPatch) async -> KanbanCard? {
        patchCard(id, patch.fields)
        return view.cards[id]
    }

    /// Mover a una posición; sin vecinos, al final de la columna.
    func moveCard(_ id: String, toColumn columnID: String, afterId: String?, beforeId: String?) {
        if let index = ops.firstIndex(where: { $0.kind == .create && $0.card?.id == id }), ops[index].opId != inFlightOpID {
            // Un alta pendiente se mueve en sí misma, sin otra petición.
            ops[index].card?.columnId = columnID
            ops[index].card?.rank = nil
            ops[index].afterId = afterId
            ops[index].beforeId = beforeId
            persist()
            recompute()
            return
        }
        dispatch(KanbanOp(opId: KanbanEngine.newID(), kind: .move, id: id, columnId: columnID, afterId: afterId, beforeId: beforeId))
    }

    /// «Mover a»: al final de la columna destino, como la web.
    @discardableResult
    func moveCard(id: String, toColumn columnID: String) async -> KanbanCard? {
        let last = cards(in: columnID).filter { $0.id != id }.last
        moveCard(id, toColumn: columnID, afterId: last?.id, beforeId: nil)
        return view.cards[id]
    }

    /// Archiva y deja el «Deshacer» listo.
    @discardableResult
    func archiveCard(id: String) async -> KanbanCard? {
        guard let card = view.cards[id] else { return nil }
        dispatch(KanbanOp(opId: KanbanEngine.newID(), kind: .archive, id: id))
        justArchivedID = card.id
        toasts.show(card.number.map { "Tarea #\($0) archivada" } ?? "Tarea archivada", style: .success,
                    systemImage: "archivebox.fill", actionTitle: "Deshacer", tag: "kanban-undo-\(card.id)") { [weak self] in
            _ = self?.restoreCard(card)
        }
        return card
    }

    /// Devuelve false si no se pudo (tablero lleno): la tarjeta sigue archivada.
    @discardableResult
    func restoreCard(_ card: KanbanCard) -> Bool {
        if view.cards.count >= KanbanLimits.activeCards {
            notify("El tablero llegó al máximo de \(KanbanLimits.activeCards) tareas activas. Archiva las que ya no necesites para crear más.", style: .warning)
            return false
        }
        dispatch(KanbanOp(opId: KanbanEngine.newID(), kind: .restore, card: card))
        toasts.dismiss(tag: "kanban-undo-\(card.id)")
        if justArchivedID == card.id { justArchivedID = nil }
        return true
    }

    // MARK: Avisos

    /// Aviso breve; con `cardID`, ofrece «Ver» para abrir esa tarea.
    func notify(_ message: String, style: Toast.Style? = nil, cardID: String? = nil) {
        if let cardID, card(cardID) != nil {
            toasts.show(message, style: style, actionTitle: "Ver") { [weak self] in
                guard let self, self.card(cardID) != nil else { return }
                self.requestedCardID = cardID
            }
        } else {
            toasts.show(message, style: style)
        }
    }

    // MARK: Estructura

    @discardableResult
    func addColumn(name: String) -> String? {
        let clean = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(KanbanLimits.columnName))
        guard !clean.isEmpty, (view.board?.columns.count ?? 0) < KanbanLimits.columns else { return nil }
        let id = KanbanEngine.newID()
        dispatch(KanbanOp(opId: KanbanEngine.newID(), kind: .addColumn, id: id, name: clean))
        return id
    }

    func renameColumn(_ id: String, name: String) {
        let clean = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(KanbanLimits.columnName))
        guard !clean.isEmpty else { return }
        dispatch(KanbanOp(opId: KanbanEngine.newID(), kind: .renameColumn, id: id, name: clean))
    }

    func setDoneColumn(_ id: String) {
        dispatch(KanbanOp(opId: KanbanEngine.newID(), kind: .setDoneColumn, id: id))
    }

    func reorderColumns(_ order: [String]) {
        dispatch(KanbanOp(opId: KanbanEngine.newID(), kind: .reorderColumns, order: order))
    }

    /// «Mover a la izquierda/derecha».
    func moveColumn(_ id: String, by delta: Int) {
        var order = (view.board?.columns ?? []).map(\.id)
        guard let index = order.firstIndex(of: id), order.indices.contains(index + delta) else { return }
        order.swapAt(index, index + delta)
        reorderColumns(order)
    }

    func deleteColumn(_ id: String, moveTo: String?) {
        dispatch(KanbanOp(opId: KanbanEngine.newID(), kind: .deleteColumn, id: id, moveTo: moveTo))
    }

    func labels(_ kind: KanbanLabelKind) -> [(id: String, name: String, color: String?)] {
        switch kind {
        case .tags: (view.board?.tags ?? []).map { ($0.id, $0.name, $0.color) }
        case .projects: (view.board?.projects ?? []).map { ($0.id, $0.name, $0.color) }
        }
    }

    static func limit(_ kind: KanbanLabelKind) -> Int { kind == .tags ? KanbanLimits.tags : KanbanLimits.projects }
    static func nameLimit(_ kind: KanbanLabelKind) -> Int { kind == .tags ? KanbanLimits.tagName : KanbanLimits.projectName }

    /// Crea una etiqueta o proyecto con id propio, para usarlo de inmediato en una tarjeta.
    @discardableResult
    func addLabel(_ kind: KanbanLabelKind, name: String, color: String) -> String? {
        let clean = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.nameLimit(kind)))
        let existing = labels(kind)
        guard !clean.isEmpty, existing.count < Self.limit(kind),
              !existing.contains(where: { $0.name.lowercased() == clean.lowercased() }) else { return nil }
        let id = KanbanEngine.newID()
        dispatch(KanbanOp(opId: KanbanEngine.newID(), kind: kind == .tags ? .addTag : .addProject, id: id, name: clean, color: color))
        return id
    }

    func updateLabel(_ kind: KanbanLabelKind, id: String, name: String? = nil, color: String? = nil) {
        var fields: KanbanFields = [:]
        if let name {
            let clean = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.nameLimit(kind)))
            guard !clean.isEmpty else { return }
            fields["name"] = .string(clean)
        }
        if let color { fields["color"] = .string(color) }
        guard !fields.isEmpty else { return }
        dispatch(KanbanOp(opId: KanbanEngine.newID(), kind: kind == .tags ? .updateTag : .updateProject, id: id, fields: fields))
    }

    func deleteLabel(_ kind: KanbanLabelKind, id: String) {
        dispatch(KanbanOp(opId: KanbanEngine.newID(), kind: kind == .tags ? .deleteTag : .deleteProject, id: id))
    }

    // MARK: Llamadas directas (no van en la cola)

    /// Crea (o abre) el hilo de Discord de la tarea.
    func openThread(_ id: String) async throws -> (card: KanbanCard, accepted: Bool) {
        let result = try await call { try await $0.openThread(id: id) }
        apply(serverCard: result.card)
        return result
    }

    /// «Reenviar aviso» (202).
    func resendNotice(_ id: String) async throws {
        let card = try await call { try await $0.resendNotice(id: id) }
        apply(serverCard: card)
    }

    /// Una tarjeta por id, archivada incluida (enlaces).
    func fetchCard(_ id: String) async throws -> KanbanCard {
        let card = try await call { try await $0.kanbanCard(id: id) }
        apply(serverCard: card)
        return card
    }

    /// Las 50 últimas tareas archivadas.
    func archivedCards() async throws -> [KanbanCard] {
        try await call { try await $0.archivedCards() }
    }

    /// Tareas creadas desde una reunión («planner:<sessionId>»).
    func cards(fromMeeting sessionID: String) async throws -> [KanbanCard] {
        try await call { try await $0.cards(fromSource: "planner:\(sessionID)") }
    }

    /// Alta masiva: aplica lo creado sobre el tablero.
    func createCards(_ request: KanbanBulkRequest) async throws -> KanbanBulkResult {
        let result = try await call { try await $0.createCards(request) }
        for card in result.created { server = KanbanEngine.applyServerCard(server, card) }
        persist()
        recompute()
        return result
    }

    private func call<T>(_ work: (any KanbanAPI) async throws -> T) async throws -> T {
        guard let api else { throw BardoError.unexpected }
        if let accessDenied { throw accessDenied }
        do {
            return try await work(api)
        } catch {
            let failure = error.asBardoError
            _ = handleAccess(failure, boardRead: false)
            throw failure
        }
    }

    private func apply(serverCard card: KanbanCard) {
        server = KanbanEngine.applyServerCard(server, card)
        persist()
        recompute()
    }

    // MARK: Envío

    /// Envía ya lo pendiente (al cerrar el detalle o salir de la vista).
    func flushNow() {
        var changed = false
        for index in ops.indices where ops[index].readyAt != nil {
            ops[index].readyAt = nil
            changed = true
        }
        if changed { persist() }
        scheduleFlush()
        persistNow()
    }

    private func dispatch(_ op: KanbanOp) {
        ops.append(op)
        persist()
        recompute()
        scheduleFlush(after: op.readyAt.map { max(0, $0.timeIntervalSince(now())) } ?? 0)
    }

    private func scheduleFlush(after delay: TimeInterval = 0) {
        guard api != nil, accessDenied == nil else { return }
        flushTimer?.cancel()
        flushTimer = Task { [weak self] in
            if delay > 0 { try? await Task.sleep(for: .seconds(delay)) }
            guard !Task.isCancelled else { return }
            // La cola corre en su propia tarea: cancelar el temporizador nunca corta un envío.
            Task { await self?.flush() }
        }
    }

    func flush() async {
        guard !flushing, accessDenied == nil, loaded, api != nil else { return }
        flushing = true
        defer { flushing = false }
        while let op = ops.first {
            if let ready = op.readyAt {
                let wait = ready.timeIntervalSince(now())
                if wait > 0 {
                    scheduleFlush(after: wait)
                    return
                }
            }
            setStatus(.saving)
            guard await send(op) else { return }
            persist()
            recompute()
        }
    }

    /// Envía un cambio. Devuelve false si hay que detener la cola (reintento programado o acceso perdido).
    private func send(_ op: KanbanOp) async -> Bool {
        guard let api else { return false }
        let revision = accessRevision
        inFlightOpID = op.opId
        defer { inFlightOpID = nil }
        do {
            let (card, board) = try await perform(op, api)
            guard accessDenied == nil, revision == accessRevision else { return false }
            let confirmed = op.kind.isStructure
                ? (board != nil && (server.board?.id == nil || board?.id == nil || board?.id == server.board?.id))
                : (card?.id != nil && card?.id == op.targetID)
            guard confirmed else {
                throw BardoError.server(status: 503, code: "unconfirmed", message: "El servidor no confirmó el cambio.")
            }
            server = KanbanEngine.applyServerCard(server, card)
            server = KanbanEngine.applyStructure(server, board)
            drop(op)
            attempt = 0
            setStatus(ops.isEmpty ? .saved : .saving)
            if [.deleteColumn, .setDoneColumn, .deleteTag, .deleteProject].contains(op.kind) {
                // La respuesta trae solo la estructura: las tarjetas que el servidor
                // movió o limpió llegan con el poll. Se pide ya, para que no
                // desaparezcan unos segundos bajo una columna que ya no existe.
                Task { await self.poll() }
            }
            return true
        } catch {
            let failure = error.asBardoError
            if handleAccess(failure, boardRead: false) { return false }
            guard revision == accessRevision else { return false }
            if Self.isRetryable(failure) {
                attempt += 1
                setStatus(.offline)
                persist()
                recompute()
                scheduleFlush(after: Self.backoff(attempt: attempt - 1, retryAfter: failure.retryAfter))
                return false
            }
            attempt = 0
            let card: KanbanCard? = failure.payloadValue("card")
            let board: KanbanBoard? = failure.payloadValue("board")
            if failure.status == 409, op.kind == .patch, let card {
                handleConflict(op, card)
            } else {
                server = KanbanEngine.applyServerCard(server, card)
                server = KanbanEngine.applyStructure(server, board)
                drop(op)
                if failure.status == 410, var card {
                    if card.archivedAt == nil { card.archivedAt = "archived" }
                    server = KanbanEngine.applyServerCard(server, card)
                    notify("Otra persona archivó la tarea #\(card.number.map(String.init) ?? "").", style: .warning, cardID: card.id)
                } else if failure.status == 404, [.patch, .move, .archive].contains(op.kind), let id = op.id {
                    server.cards[id] = nil
                    notify(failure.message ?? "Esa tarea ya no existe en este canal.", style: .warning)
                } else {
                    notify(failure.message ?? "No se pudo guardar el cambio. Inténtalo de nuevo.", style: .error, cardID: op.targetID)
                }
            }
            setStatus(.idle)
            return true
        }
    }

    private func perform(_ op: KanbanOp, _ api: any KanbanAPI) async throws -> (KanbanCard?, KanbanBoard?) {
        let id = op.id ?? ""
        switch op.kind {
        case .create:
            guard let card = op.card else { return (nil, nil) }
            return (try await api.createCard(Self.draft(card, afterId: op.afterId, beforeId: op.beforeId)), nil)
        case .patch:
            return (try await api.patchCard(id: id, baseVersion: op.baseVersion, fields: op.fields ?? [:]), nil)
        case .move:
            return (try await api.moveCard(id: id, toColumn: op.columnId ?? "", afterId: op.afterId, beforeId: op.beforeId), nil)
        case .archive:
            return (try await api.archiveCard(id: id), nil)
        case .restore:
            return (try await api.restoreCard(id: op.card?.id ?? id), nil)
        case .addColumn:
            return (nil, try await api.addColumn(id: id, name: op.name ?? "").board)
        case .renameColumn:
            return (nil, try await api.updateColumn(id: id, name: op.name, isDone: nil).board)
        case .setDoneColumn:
            return (nil, try await api.updateColumn(id: id, name: nil, isDone: true).board)
        case .reorderColumns:
            return (nil, try await api.reorderColumns(op.order ?? []).board)
        case .deleteColumn:
            return (nil, try await api.deleteColumn(id: id, moveTo: op.moveTo).board)
        case .addTag, .addProject:
            return (nil, try await api.addLabel(op.kind == .addTag ? .tags : .projects, id: id, name: op.name ?? "", color: op.color ?? KanbanColor.gray.rawValue).board)
        case .updateTag, .updateProject:
            return (nil, try await api.updateLabel(op.kind == .updateTag ? .tags : .projects, id: id, fields: op.fields ?? [:]).board)
        case .deleteTag, .deleteProject:
            return (nil, try await api.deleteLabel(op.kind == .deleteTag ? .tags : .projects, id: id).board)
        }
    }

    /// Cuerpo de alta como createPayload de la web.
    static func draft(_ card: KanbanCard, afterId: String?, beforeId: String?) -> KanbanCardDraft {
        KanbanCardDraft(
            title: card.title ?? "",
            columnId: card.columnId,
            description: card.description ?? "",
            priority: card.priority ?? KanbanPriority.normal.rawValue,
            dueDate: card.dueDate,
            assigneeId: card.assignee?.id,
            assigneeName: card.assignee?.name,
            id: card.id,
            afterId: afterId,
            beforeId: beforeId,
            tagIds: card.tagIds ?? [],
            subtasks: card.subtasks ?? [],
            docIds: card.docIds ?? [],
            projectId: card.projectId,
            sourceRef: card.sourceRef
        )
    }

    private func handleConflict(_ op: KanbanOp, _ card: KanbanCard) {
        server = KanbanEngine.applyServerCard(server, card)
        let merge = KanbanMerge.mergeConflict(fields: op.fields ?? [:], base: op.base ?? [:], server: card)
        drop(op)
        if !merge.retry.isEmpty {
            var base: KanbanFields = [:]
            for field in merge.retry.keys { base[field] = card.fieldValue(field) }
            var retry = op
            retry.opId = KanbanEngine.newID()
            retry.fields = merge.retry
            retry.base = base
            retry.baseVersion = card.version
            retry.readyAt = nil
            ops.insert(retry, at: 0)
        }
        if !merge.lost.isEmpty {
            let number = card.number.map(String.init) ?? ""
            notify(
                "Otra persona cambió \(KanbanMerge.describeLostFields(merge.lost)) de la tarea #\(number) al mismo tiempo que tú. Quedó su cambio; revisa la tarea si quieres volver a aplicar el tuyo.",
                style: .warning,
                cardID: card.id
            )
        }
    }

    private func drop(_ op: KanbanOp) {
        ops.removeAll { $0.opId == op.opId }
    }

    private func setStatus(_ next: KanbanSyncStatus) {
        if status != next { status = next }
    }

    // MARK: Acceso

    /// Sesión terminada (401) o sin acceso al canal (403): se borra la copia
    /// local para que no queden datos privados. Devuelve true si fue el caso.
    private func handleAccess(_ error: BardoError, boardRead: Bool) -> Bool {
        let sessionEnded = error == .sessionEnded || error.status == 401
        let channelDenied = error.status == 403
            && (boardRead || ["forbidden", "channel_required", "channel_forbidden"].contains(error.code ?? ""))
        guard sessionEnded || channelDenied else { return false }
        accessRevision += 1
        accessDenied = error
        loadError = error
        server = KanbanServerState()
        capabilities = nil
        loaded = false
        status = .idle
        flushTimer?.cancel()
        // Sin acceso al canal no queda nada; con la sesión vencida, los cambios
        // pendientes esperan a que la persona vuelva a entrar.
        if channelDenied { ops = [] }
        persistNow()
        recompute()
        return true
    }

    // MARK: Reglas de reintento (planner-sync.js)

    static func isRetryable(_ error: BardoError) -> Bool {
        switch error {
        case .offline, .unexpected: true
        case .server(let status, _, _, _): [0, 408, 429, 500, 502, 503, 504].contains(status)
        default: false
        }
    }

    /// backoffDelay: 1 s, 2 s, 4 s… (tope 30 s) o lo que pida el servidor, lo que sea mayor.
    static func backoff(attempt: Int, retryAfter: TimeInterval?) -> TimeInterval {
        let exponential = min(maxBackoff, pow(2, Double(max(0, attempt))))
        let hinted = (retryAfter ?? 0) > 0 ? min(maxBackoff, retryAfter ?? 0) : 0
        return max(exponential, hinted)
    }

    // MARK: Estado visible y copia local

    private func recompute() {
        let next = loaded ? KanbanEngine.apply(server, ops) : server
        if next != view { view = next }
        if pendingCount != ops.count { pendingCount = ops.count }
    }

    private func persist() {
        guard scope != nil else { return }
        saveTimer?.cancel()
        saveTimer = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(300))
            guard !Task.isCancelled else { return }
            self?.persistNow()
        }
    }

    /// Guarda ya (al pasar a segundo plano).
    func persistNow() {
        guard let scope else { return }
        saveTimer?.cancel()
        if accessDenied != nil && ops.isEmpty {
            KanbanCache.remove(scope: scope)
            return
        }
        let stored = accessDenied == nil ? server : KanbanServerState()
        KanbanCache.save(KanbanCacheSnapshot(userID: userID, server: stored, ops: ops), scope: scope)
    }
}

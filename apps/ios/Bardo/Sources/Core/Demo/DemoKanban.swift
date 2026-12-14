#if DEBUG || BARDO_DEMO
import Foundation

/// Tableros y tarjetas de la demo, por canal. Imita al Worker (src/kanban-api.js
/// y kanban-db.js): rev del tablero para el poll por `since`, versión de
/// contenido con 409, archivadas con 410, límites, columnas, etiquetas,
/// proyectos, altas masivas por `sourceRef`, hilos y avisos.
final class DemoKanbanState {
    var boards: [String: KanbanBoard] = [:]
    var cards: [String: [KanbanCard]] = [:]
    /// Rev del tablero por canal (sube en cada escritura).
    var revs: [String: Int] = [:]
    /// Última edición simulada de un compañero, por canal.
    var teammateEditAt: [String: Date] = [:]

    /// Tablero del canal o, si no tiene, las columnas por defecto de la web.
    /// Las semillas guardan los colores en hex: aquí pasan al nombre del servidor.
    func board(in channelID: String) -> KanbanBoard {
        var board = boards[channelID] ?? DemoStore.board()
        board.id = board.id ?? "board-\(channelID)"
        board.guildId = board.guildId ?? "demo"
        board.channelId = channelID
        board.rev = revs[channelID] ?? 1
        board.columns = KanbanEngine.sortColumns(board.columns)
        board.tags = (board.tags ?? []).map { tag in
            var tag = tag
            tag.color = KanbanColor.named(tag.color)?.rawValue ?? KanbanColor.gray.rawValue
            return tag
        }.sorted { $0.name.lowercased() < $1.name.lowercased() }
        board.projects = (board.projects ?? []).map { project in
            var project = project
            project.color = KanbanColor.named(project.color)?.rawValue ?? KanbanColor.gray.rawValue
            return project
        }.sorted { $0.name.lowercased() < $1.name.lowercased() }
        boards[channelID] = board
        return board
    }
}

extension DemoChannelAPI: KanbanAPI {
    /// La demo no guarda copia local: sus datos viven en memoria.
    var kanbanCacheScope: String? { nil }

    func kanban(since: Int?, capabilities: Bool) async throws -> KanbanResponse {
        try await DemoStore.latency(since == nil ? 280 : 120)
        return DemoStore.shared.kanban(in: channelID, since: since, capabilities: capabilities)
    }

    func kanbanCard(id: String) async throws -> KanbanCard {
        try await DemoStore.latency(160)
        return try DemoStore.shared.demoCard(id, in: channelID)
    }

    func archivedCards() async throws -> [KanbanCard] {
        try await DemoStore.latency(260)
        return DemoStore.shared.archivedCards(in: channelID)
    }

    func cards(fromSource source: String) async throws -> [KanbanCard] {
        try await DemoStore.latency(200)
        return DemoStore.shared.cards(fromSource: source, in: channelID)
    }

    func createCard(_ draft: KanbanCardDraft) async throws -> KanbanCard {
        try await DemoStore.latency(260)
        return try DemoStore.shared.createCard(draft, in: channelID)
    }

    func createCards(_ request: KanbanBulkRequest) async throws -> KanbanBulkResult {
        try await DemoStore.latency(420)
        return try DemoStore.shared.createCards(request, in: channelID)
    }

    func patchCard(id: String, baseVersion: Int?, fields: KanbanFields) async throws -> KanbanCard {
        try await DemoStore.latency(200)
        return try DemoStore.shared.patchCard(id, baseVersion: baseVersion, fields: fields, in: channelID)
    }

    func moveCard(id: String, toColumn columnID: String, afterId: String?, beforeId: String?) async throws -> KanbanCard {
        try await DemoStore.latency(180)
        return try DemoStore.shared.moveCard(id, to: columnID, afterId: afterId, beforeId: beforeId, in: channelID)
    }

    func archiveCard(id: String) async throws -> KanbanCard {
        try await DemoStore.latency(180)
        return try DemoStore.shared.setArchived(id, true, in: channelID)
    }

    func restoreCard(id: String) async throws -> KanbanCard {
        try await DemoStore.latency(220)
        return try DemoStore.shared.setArchived(id, false, in: channelID)
    }

    func openThread(id: String) async throws -> (card: KanbanCard, accepted: Bool) {
        try await DemoStore.latency(700)
        return (try DemoStore.shared.openThread(id, in: channelID), false)
    }

    func resendNotice(id: String) async throws -> KanbanCard {
        try await DemoStore.latency(400)
        return try DemoStore.shared.resendNotice(id, in: channelID)
    }

    func addColumn(id: String, name: String) async throws -> KanbanStructureResponse {
        try await DemoStore.latency(220)
        return try DemoStore.shared.addColumn(id: id, name: name, in: channelID)
    }

    func updateColumn(id: String, name: String?, isDone: Bool?) async throws -> KanbanStructureResponse {
        try await DemoStore.latency(200)
        return try DemoStore.shared.updateColumn(id, name: name, isDone: isDone, in: channelID)
    }

    func reorderColumns(_ order: [String]) async throws -> KanbanStructureResponse {
        try await DemoStore.latency(200)
        return try DemoStore.shared.reorderColumns(order, in: channelID)
    }

    func deleteColumn(id: String, moveTo: String?) async throws -> KanbanStructureResponse {
        try await DemoStore.latency(240)
        return try DemoStore.shared.deleteColumn(id, moveTo: moveTo, in: channelID)
    }

    func addLabel(_ kind: KanbanLabelKind, id: String, name: String, color: String) async throws -> KanbanStructureResponse {
        try await DemoStore.latency(200)
        return try DemoStore.shared.addLabel(kind, id: id, name: name, color: color, in: channelID)
    }

    func updateLabel(_ kind: KanbanLabelKind, id: String, fields: KanbanFields) async throws -> KanbanStructureResponse {
        try await DemoStore.latency(200)
        return try DemoStore.shared.updateLabel(kind, id: id, fields: fields, in: channelID)
    }

    func deleteLabel(_ kind: KanbanLabelKind, id: String) async throws -> KanbanStructureResponse {
        try await DemoStore.latency(200)
        return try DemoStore.shared.deleteLabel(kind, id: id, in: channelID)
    }
}

extension DemoStore {
    // MARK: Lectura

    func kanban(in channelID: String, since: Int? = nil, capabilities: Bool = false) -> KanbanResponse {
        if since != nil { simulateTeammate(in: channelID) }
        let board = kanban.board(in: channelID)
        let rev = board.rev ?? 1
        let all = kanban.cards[channelID] ?? []
        if let since, since == rev, !capabilities {
            return KanbanResponse(board: nil, cards: [], unchanged: true, rev: rev)
        }
        let full = since == nil || (since ?? 0) > rev
        let cards = full
            ? all.filter { $0.archivedAt == nil }
            : all.filter { ($0.rev ?? 0) > (since ?? 0) }
        return KanbanResponse(board: board, cards: cards, full: full, capabilities: capabilities ? demoCapabilities(channelID) : nil)
    }

    /// En #anuncios Bardo no puede crear hilos (para ver el motivo en la app).
    private func demoCapabilities(_ channelID: String) -> KanbanCapabilities {
        if channelID == "c-anuncios" {
            return KanbanCapabilities(threadsSupported: true, canCreateThreads: false, canPostMessages: true, missingPermissions: ["Crear hilos públicos"])
        }
        return KanbanCapabilities(threadsSupported: true, canCreateThreads: true, canPostMessages: true, missingPermissions: [])
    }

    func demoCard(_ id: String, in channelID: String) throws -> KanbanCard {
        guard let card = (kanban.cards[channelID] ?? []).first(where: { $0.id == id }) else { throw Self.cardNotFound }
        return card
    }

    func archivedCards(in channelID: String) -> [KanbanCard] {
        (kanban.cards[channelID] ?? [])
            .filter { $0.archivedAt != nil }
            .sorted { ($0.archivedAt ?? "") > ($1.archivedAt ?? "") }
            .prefix(50)
            .map { $0 }
    }

    func cards(fromSource source: String, in channelID: String) -> [KanbanCard] {
        let prefix = "\(source):"
        return (kanban.cards[channelID] ?? [])
            .filter { $0.sourceRef?.hasPrefix(prefix) == true }
            .sorted { ($0.number ?? 0) < ($1.number ?? 0) }
    }

    /// Un compañero marca una subtarea de vez en cuando: así se ve el poll en vivo.
    private func simulateTeammate(in channelID: String) {
        let last = kanban.teammateEditAt[channelID] ?? now
        guard Date().timeIntervalSince(last) > 90 else {
            if kanban.teammateEditAt[channelID] == nil { kanban.teammateEditAt[channelID] = Date() }
            return
        }
        kanban.teammateEditAt[channelID] = Date()
        var cards = kanban.cards[channelID] ?? []
        guard let index = cards.firstIndex(where: { card in
            card.archivedAt == nil && card.assignee?.id != DemoBardoAPI.user.id
                && card.subtasks?.contains(where: { !$0.done }) == true
        }), let subtask = cards[index].subtasks?.firstIndex(where: { !$0.done }) else { return }
        let rev = bumpRev(channelID)
        cards[index].subtasks?[subtask].done = true
        cards[index].version = (cards[index].version ?? 1) + 1
        cards[index].rev = rev
        cards[index].updatedAt = Self.iso(Date())
        cards[index].updatedBy = "u-tomas"
        kanban.cards[channelID] = cards
    }

    // MARK: Tarjetas

    func createCard(_ draft: KanbanCardDraft, in channelID: String) throws -> KanbanCard {
        let all = kanban.cards[channelID] ?? []
        if let id = draft.id, let existing = all.first(where: { $0.id == id }) { return existing }
        if let id = draft.id, id.range(of: "^[A-Za-z0-9_-]{8,64}$", options: .regularExpression) == nil {
            throw Self.kanbanError(422, "invalid_id", "No se reconoce esa tarea. Recarga el tablero e inténtalo de nuevo.")
        }
        guard all.filter({ $0.archivedAt == nil }).count < KanbanLimits.activeCards else { throw Self.boardFull }
        let board = kanban.board(in: channelID)
        var card = try cardFields(KanbanCard(id: draft.id ?? UUID().uuidString.lowercased(), number: nil, columnId: nil, title: nil, assignee: nil, dueDate: nil, archivedAt: nil),
                                  Self.fields(from: draft), board: board, partial: false, in: channelID)
        let columnID = board.columns.contains(where: { $0.id == draft.columnId }) ? draft.columnId : board.defaultColumnID
        let active = Dictionary((all.filter { $0.archivedAt == nil }).map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let rev = bumpRev(channelID)
        let stamp = Self.iso(Date())
        card.columnId = columnID
        card.rank = KanbanEngine.localRank(active, columnID: columnID ?? "", afterId: draft.afterId, beforeId: draft.beforeId)
        card.number = (all.compactMap(\.number).max() ?? 0) + 1
        card.version = 1
        card.rev = rev
        card.threadPending = false
        card.sourceRef = draft.sourceRef
        card.createdAt = stamp
        card.updatedAt = stamp
        card.createdBy = DemoBardoAPI.user.id
        card.updatedBy = DemoBardoAPI.user.id
        card.completedAt = columnID == board.doneColumnID ? stamp : nil
        card.notifications = notifications(for: card.assignee)
        kanban.cards[channelID] = all + [card]
        touch(channelID)
        return card
    }

    func createCards(_ request: KanbanBulkRequest, in channelID: String) throws -> KanbanBulkResult {
        let session = request.source.sessionId.trimmingCharacters(in: .whitespaces)
        guard !session.isEmpty else {
            throw Self.kanbanError(422, "invalid_source", "No se encontró la reunión de origen. Ábrela de nuevo e inténtalo otra vez.")
        }
        guard !request.cards.isEmpty else { throw Self.kanbanError(422, "no_cards", "Elige al menos un acuerdo.") }
        guard request.cards.count <= 30 else { throw Self.kanbanError(422, "too_many_cards", "Puedes crear hasta 30 tareas a la vez.") }
        let all = kanban.cards[channelID] ?? []
        guard all.filter({ $0.archivedAt == nil }).count + request.cards.count <= KanbanLimits.activeCards else { throw Self.boardFull }
        let prefix = "planner:\(session):"
        for item in request.cards where !(item.sourceRef ?? "").hasPrefix(prefix) || (item.sourceRef ?? "").count > 300 {
            throw Self.kanbanError(422, "invalid_source", "Uno de los acuerdos no pertenece a esta reunión. Cierra la ventana e inténtalo de nuevo.")
        }
        let board = kanban.board(in: channelID)
        let columnID = board.columns.contains(where: { $0.id == request.columnId }) ? request.columnId : board.defaultColumnID
        var created: [KanbanCard] = []
        var existing: [KanbanCard] = []
        for item in request.cards {
            if let found = (kanban.cards[channelID] ?? []).first(where: { $0.sourceRef == item.sourceRef }) {
                existing.append(found)
                continue
            }
            var draft = item
            draft.id = UUID().uuidString.lowercased()
            draft.columnId = columnID
            let lastID = KanbanEngine.cardsInColumn(activeCards(channelID), columnID ?? "").last?.id
            draft.afterId = lastID
            draft.beforeId = nil
            created.append(try createCard(draft, in: channelID))
        }
        return KanbanBulkResult(created: created, existing: existing)
    }

    func patchCard(_ id: String, baseVersion: Int?, fields: KanbanFields, in channelID: String) throws -> KanbanCard {
        try updateCard(id, in: channelID) { card, board, rev in
            if card.archivedAt != nil { throw Self.archivedError(card) }
            if let baseVersion, baseVersion != (card.version ?? 1) { throw Self.conflictError(card) }
            var next = try cardFields(card, fields, board: board, partial: true, in: channelID)
            let assigneeChanged = fields["assignee"] != nil && next.assignee?.id != card.assignee?.id
            if assigneeChanged { next.notifications = notifications(for: next.assignee) }
            next.version = (card.version ?? 1) + 1
            next.rev = rev
            next.updatedAt = Self.iso(Date())
            next.updatedBy = DemoBardoAPI.user.id
            card = next
        }
    }

    func moveCard(_ id: String, to columnID: String, afterId: String?, beforeId: String?, in channelID: String) throws -> KanbanCard {
        let active = activeCards(channelID)
        return try updateCard(id, in: channelID) { card, board, rev in
            if card.archivedAt != nil { throw Self.archivedError(card) }
            guard let column = board.columns.first(where: { $0.id == columnID }) else {
                throw Self.kanbanError(404, "column_not_found", "Esa columna ya no existe.", ["card": KanbanJSON(encoding: card)])
            }
            let wasDone = card.columnId == board.doneColumnID
            card.rank = KanbanEngine.localRank(active, columnID: columnID, afterId: afterId, beforeId: beforeId, excluding: id)
            card.columnId = columnID
            if column.isDone == true && !wasDone { card.completedAt = Self.iso(Date()) }
            if column.isDone != true { card.completedAt = nil }
            // Mover no cambia la versión: un movimiento nunca choca con una edición.
            card.rev = rev
            card.updatedAt = Self.iso(Date())
        }
    }

    func setArchived(_ id: String, _ archived: Bool, in channelID: String) throws -> KanbanCard {
        if !archived, activeCards(channelID).count >= KanbanLimits.activeCards,
           (kanban.cards[channelID] ?? []).first(where: { $0.id == id })?.archivedAt != nil {
            throw Self.boardFull
        }
        return try updateCard(id, in: channelID) { card, _, rev in
            card.archivedAt = archived ? (card.archivedAt ?? Self.iso(Date())) : nil
            card.rev = rev
            card.updatedAt = Self.iso(Date())
        }
    }

    func openThread(_ id: String, in channelID: String) throws -> KanbanCard {
        let current = try demoCard(id, in: channelID)
        if current.threadId != nil { return current }
        if current.archivedAt != nil { throw Self.archivedError(current) }
        let capabilities = demoCapabilities(channelID)
        if capabilities.canCreateThreads != true {
            let missing = capabilities.missingPermissions ?? []
            throw Self.kanbanError(403, "bot_missing_permissions",
                                   "Bardo necesita estos permisos en el canal: \(missing.joined(separator: ", ")). Pídeselos a quien administra el servidor.",
                                   ["missing": .array(missing.map(KanbanJSON.string))])
        }
        return try updateCard(id, in: channelID) { card, _, rev in
            card.threadId = "demo-thread-\(card.number ?? 0)"
            card.threadPending = false
            card.rev = rev
        }
    }

    func resendNotice(_ id: String, in channelID: String) throws -> KanbanCard {
        let current = try demoCard(id, in: channelID)
        guard current.assignee != nil else {
            throw Self.kanbanError(422, "no_assignee", "Esta tarea no tiene responsable a quien avisar.")
        }
        return try updateCard(id, in: channelID) { card, _, rev in
            card.notifications = self.notifications(for: card.assignee, retry: true)
            card.rev = rev
        }
    }

    /// Avisos de la demo: Diego tiene cerrados los mensajes directos.
    private func notifications(for assignee: KanbanCard.Assignee?, retry: Bool = false) -> KanbanNotifications {
        guard let assignee, assignee.id != DemoBardoAPI.user.id else { return KanbanNotifications(channel: nil, dm: nil) }
        let dm = assignee.id == "u-diego"
            ? KanbanNotifications.Status(status: "failed", errorCode: "dm_closed")
            : KanbanNotifications.Status(status: "sent", errorCode: nil)
        return KanbanNotifications(channel: .init(status: "sent", errorCode: nil), dm: dm)
    }

    /// Campos de una tarjeta como cardFieldsFromPayload del Worker (mismos errores).
    private func cardFields(_ card: KanbanCard, _ fields: KanbanFields, board: KanbanBoard, partial: Bool, in channelID: String) throws -> KanbanCard {
        var card = card
        if !partial || fields["title"] != nil {
            let title = (fields["title"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !title.isEmpty else { throw Self.kanbanError(422, "title_required", "La tarea necesita un título.") }
            card.title = String(title.prefix(KanbanLimits.title))
        }
        if let value = fields["description"] { card.description = String((value.stringValue ?? "").prefix(KanbanLimits.description)) }
        else if !partial { card.description = "" }
        if let value = fields["priority"] {
            guard let priority = value.stringValue, KanbanPriority(rawValue: priority) != nil else {
                throw Self.kanbanError(422, "invalid_priority", "Elige una prioridad: baja, normal, alta o urgente.")
            }
            card.priority = priority
        } else if !partial { card.priority = "normal" }
        if let value = fields["dueDate"] {
            let due = value.stringValue.flatMap { $0.isEmpty ? nil : $0 }
            if let due, !KanbanDates.isISODate(due) {
                throw Self.kanbanError(422, "invalid_date", "La fecha límite no es válida. Elige una fecha en el calendario.")
            }
            card.dueDate = due
        }
        if let value = fields["tagIds"] {
            let ids = Self.uniqueIDs(value.decode([String].self) ?? [])
            guard ids.count <= KanbanLimits.tags else {
                throw Self.kanbanError(422, "invalid_tags", "Una tarea puede tener hasta \(KanbanLimits.tags) etiquetas.")
            }
            let known = Set((board.tags ?? []).map(\.id))
            card.tagIds = ids.filter { known.contains($0) }
        } else if !partial { card.tagIds = [] }
        if let value = fields["subtasks"] {
            guard let subtasks = KanbanSubtasks.normalize(value.decode([KanbanSubtask].self) ?? []) else {
                throw Self.kanbanError(422, "subtask_limit", "Una tarea puede tener hasta \(KanbanLimits.subtasks) subtareas.")
            }
            card.subtasks = subtasks
        } else if !partial { card.subtasks = [] }
        if let value = fields["docIds"] {
            let ids = Self.uniqueIDs(value.decode([String].self) ?? [])
            guard ids.count <= KanbanLimits.docs else {
                throw Self.kanbanError(422, "doc_limit", "Puedes enlazar hasta \(KanbanLimits.docs) documentos.")
            }
            let channelDocs = Set((docs.documents[channelID] ?? []).filter { $0.space != "personal" }.map(\.id))
            if ids.contains(where: { !channelDocs.contains($0) }) {
                throw Self.kanbanError(422, "doc_not_in_channel", "Ese documento no está compartido en este canal. Elige otro.")
            }
            card.docIds = ids
        } else if !partial { card.docIds = [] }
        if let value = fields["projectId"] {
            let id = value.stringValue
            card.projectId = (board.projects ?? []).contains(where: { $0.id == id }) ? id : nil
        } else if !partial { card.projectId = nil }
        if let value = fields["assignee"] {
            if case .object(let object) = value, let id = object["id"]?.stringValue, !id.isEmpty {
                let name = (object["name"]?.stringValue ?? "").trimmingCharacters(in: .whitespaces)
                card.assignee = KanbanCard.Assignee(id: id, name: String((name.isEmpty ? (Self.memberName(id) ?? "Miembro") : name).prefix(KanbanLimits.assigneeName)))
            } else {
                card.assignee = nil
            }
        }
        return card
    }

    /// Campos del alta (createPayload) en el formato de la web.
    private static func fields(from draft: KanbanCardDraft) -> KanbanFields {
        var fields: KanbanFields = [
            "title": .string(draft.title),
            "description": .string(draft.description ?? ""),
            "priority": .string(draft.priority ?? "normal"),
            "dueDate": draft.dueDate.map(KanbanJSON.string) ?? .null,
            "tagIds": .array((draft.tagIds ?? []).map(KanbanJSON.string)),
            "subtasks": KanbanJSON(encoding: draft.subtasks ?? []),
            "docIds": .array((draft.docIds ?? []).map(KanbanJSON.string)),
            "projectId": draft.projectId.map(KanbanJSON.string) ?? .null,
        ]
        if let id = draft.assigneeId, !id.isEmpty {
            fields["assignee"] = .object(["id": .string(id), "name": draft.assigneeName.map(KanbanJSON.string) ?? .null])
        } else {
            fields["assignee"] = .null
        }
        return fields
    }

    private static func uniqueIDs(_ ids: [String]) -> [String] {
        var seen = Set<String>()
        return ids.map { String($0.trimmingCharacters(in: .whitespaces).prefix(128)) }
            .filter { !$0.isEmpty && seen.insert($0).inserted }
    }

    private func activeCards(_ channelID: String) -> [String: KanbanCard] {
        Dictionary((kanban.cards[channelID] ?? []).filter { $0.archivedAt == nil }.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    }

    // MARK: Columnas

    func addColumn(id: String, name: String, in channelID: String) throws -> KanbanStructureResponse {
        var board = kanban.board(in: channelID)
        if board.columns.contains(where: { $0.id == id }) { return KanbanStructureResponse(board: board, columnId: id) }
        guard board.columns.count < KanbanLimits.columns else {
            throw Self.kanbanError(422, "column_limit", "El tablero puede tener hasta \(KanbanLimits.columns) columnas.")
        }
        let clean = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(KanbanLimits.columnName))
        guard !clean.isEmpty else { throw Self.kanbanError(422, "name_required", "La columna necesita un nombre.") }
        board.columns.append(KanbanColumn(id: id, name: clean, isDone: false, position: board.columns.count))
        return KanbanStructureResponse(board: saveBoard(board, in: channelID), columnId: id)
    }

    func updateColumn(_ id: String, name: String?, isDone: Bool?, in channelID: String) throws -> KanbanStructureResponse {
        var board = kanban.board(in: channelID)
        guard let index = board.columns.firstIndex(where: { $0.id == id }) else { throw columnNotFound(board) }
        if let name {
            let clean = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(KanbanLimits.columnName))
            guard !clean.isEmpty else { throw Self.kanbanError(422, "name_required", "La columna necesita un nombre.") }
            board.columns[index].name = clean
        }
        if isDone == false, board.columns[index].isDone == true {
            throw Self.kanbanError(422, "done_required", "El tablero siempre necesita una columna «Hecho». Para cambiarla, marca otra columna como «Hecho».")
        }
        if isDone == true, board.columns[index].isDone != true {
            for i in board.columns.indices { board.columns[i].isDone = board.columns[i].id == id }
            // setKanbanDoneColumn: recalcula completedAt de todas las tarjetas.
            let rev = (revs(channelID)) + 1
            kanban.cards[channelID] = (kanban.cards[channelID] ?? []).map { card in
                var card = card
                let done = card.columnId == id
                if done && card.completedAt == nil { card.completedAt = Self.iso(Date()); card.rev = rev }
                if !done && card.completedAt != nil { card.completedAt = nil; card.rev = rev }
                return card
            }
        }
        return KanbanStructureResponse(board: saveBoard(board, in: channelID))
    }

    func reorderColumns(_ order: [String], in channelID: String) throws -> KanbanStructureResponse {
        var board = kanban.board(in: channelID)
        let known = board.columns.map(\.id)
        guard order.count == known.count, Set(order).count == order.count, order.allSatisfy(known.contains) else {
            throw Self.kanbanError(409, "columns_changed", "Otra persona cambió las columnas. Revisa el tablero e inténtalo de nuevo.",
                                   ["board": KanbanJSON(encoding: board)])
        }
        for index in board.columns.indices {
            board.columns[index].position = order.firstIndex(of: board.columns[index].id) ?? index
        }
        return KanbanStructureResponse(board: saveBoard(board, in: channelID))
    }

    func deleteColumn(_ id: String, moveTo: String?, in channelID: String) throws -> KanbanStructureResponse {
        var board = kanban.board(in: channelID)
        guard let column = board.columns.first(where: { $0.id == id }) else { throw columnNotFound(board) }
        if column.isDone == true {
            throw Self.kanbanError(422, "done_required", "No puedes eliminar la columna «Hecho». Primero marca otra columna como «Hecho».")
        }
        guard board.columns.count > 1 else { throw Self.kanbanError(422, "last_column", "El tablero necesita al menos una columna.") }
        let all = kanban.cards[channelID] ?? []
        let hasCards = all.contains { $0.columnId == id }
        let target = board.columns.first { $0.id == moveTo && $0.id != id }
        if hasCards && target == nil {
            throw Self.kanbanError(422, "move_target_required", "Elige a qué columna mover las tareas de esta columna.")
        }
        let rev = revs(channelID) + 1
        if let target {
            // Las archivadas también se mueven (deleteKanbanColumn).
            var last = all.filter { $0.columnId == target.id }.sorted(by: KanbanOrder.precedes).last?.rank
            kanban.cards[channelID] = all.sorted(by: KanbanOrder.precedes).map { card in
                guard card.columnId == id else { return card }
                var card = card
                last = (try? KanbanRank.between(KanbanRank.isValid(last) ? last : nil, nil)) ?? last
                card.columnId = target.id
                card.rank = last
                card.completedAt = target.isDone == true ? (card.completedAt ?? Self.iso(Date())) : nil
                card.rev = rev
                return card
            }
        }
        board.columns = board.columns.filter { $0.id != id }.enumerated().map { item in
            var column = item.element
            column.position = item.offset
            return column
        }
        return KanbanStructureResponse(board: saveBoard(board, in: channelID))
    }

    private func columnNotFound(_ board: KanbanBoard) -> BardoError {
        Self.kanbanError(404, "column_not_found", "Esa columna ya no existe.", ["board": KanbanJSON(encoding: board)])
    }

    // MARK: Etiquetas y proyectos

    private static func labelText(_ kind: KanbanLabelKind) -> (required: String, color: String, exists: String, limit: String, notFound: String) {
        kind == .tags
            ? ("La etiqueta necesita un nombre.", "Elige uno de los colores disponibles para la etiqueta.", "Ya existe una etiqueta con ese nombre.",
               "El tablero puede tener hasta \(KanbanLimits.tags) etiquetas.", "Esa etiqueta ya no existe.")
            : ("El proyecto necesita un nombre.", "Elige uno de los colores disponibles para el proyecto.", "Ya existe un proyecto con ese nombre.",
               "El tablero puede tener hasta \(KanbanLimits.projects) proyectos.", "Ese proyecto ya no existe.")
    }

    private static func code(_ kind: KanbanLabelKind) -> String { kind == .tags ? "tag" : "project" }

    func addLabel(_ kind: KanbanLabelKind, id: String, name: String, color: String, in channelID: String) throws -> KanbanStructureResponse {
        var board = kanban.board(in: channelID)
        let text = Self.labelText(kind)
        let items = kind == .tags ? (board.tags ?? []).map { ($0.id, $0.name) } : (board.projects ?? []).map { ($0.id, $0.name) }
        let response = { (board: KanbanBoard) in
            kind == .tags ? KanbanStructureResponse(board: board, tagId: id) : KanbanStructureResponse(board: board, projectId: id)
        }
        if items.contains(where: { $0.0 == id }) { return response(board) }
        guard items.count < TasksStore.limit(kind) else { throw Self.kanbanError(422, "\(Self.code(kind))_limit", text.limit) }
        let clean = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(TasksStore.nameLimit(kind)))
        guard !clean.isEmpty else { throw Self.kanbanError(422, "name_required", text.required) }
        guard KanbanColor(rawValue: color) != nil else { throw Self.kanbanError(422, "invalid_color", text.color) }
        guard !items.contains(where: { $0.1.lowercased() == clean.lowercased() }) else {
            throw Self.kanbanError(409, "\(Self.code(kind))_exists", text.exists)
        }
        if kind == .tags {
            board.tags = (board.tags ?? []) + [KanbanTag(id: id, name: clean, color: color)]
        } else {
            board.projects = (board.projects ?? []) + [KanbanProject(id: id, name: clean, color: color)]
        }
        return response(saveBoard(board, in: channelID))
    }

    func updateLabel(_ kind: KanbanLabelKind, id: String, fields: KanbanFields, in channelID: String) throws -> KanbanStructureResponse {
        var board = kanban.board(in: channelID)
        let text = Self.labelText(kind)
        let items = kind == .tags ? (board.tags ?? []).map { ($0.id, $0.name) } : (board.projects ?? []).map { ($0.id, $0.name) }
        guard items.contains(where: { $0.0 == id }) else { throw Self.kanbanError(404, "\(Self.code(kind))_not_found", text.notFound) }
        var clean: KanbanFields = [:]
        if let name = fields["name"] {
            let value = String((name.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines).prefix(TasksStore.nameLimit(kind)))
            guard !value.isEmpty else { throw Self.kanbanError(422, "name_required", text.required) }
            guard !items.contains(where: { $0.0 != id && $0.1.lowercased() == value.lowercased() }) else {
                throw Self.kanbanError(409, "\(Self.code(kind))_exists", text.exists)
            }
            clean["name"] = .string(value)
        }
        if let color = fields["color"] {
            guard KanbanColor(rawValue: color.stringValue ?? "") != nil else { throw Self.kanbanError(422, "invalid_color", text.color) }
            clean["color"] = color
        }
        if kind == .tags {
            board.tags = board.tags?.map { $0.id == id ? $0.applyingLabel(clean) : $0 }
        } else {
            board.projects = board.projects?.map { $0.id == id ? $0.applyingLabel(clean) : $0 }
        }
        return KanbanStructureResponse(board: saveBoard(board, in: channelID))
    }

    func deleteLabel(_ kind: KanbanLabelKind, id: String, in channelID: String) throws -> KanbanStructureResponse {
        var board = kanban.board(in: channelID)
        let text = Self.labelText(kind)
        let exists = kind == .tags ? board.tags?.contains(where: { $0.id == id }) == true : board.projects?.contains(where: { $0.id == id }) == true
        guard exists else { throw Self.kanbanError(404, "\(Self.code(kind))_not_found", text.notFound) }
        let rev = revs(channelID) + 1
        kanban.cards[channelID] = (kanban.cards[channelID] ?? []).map { card in
            var card = card
            if kind == .tags, card.tagIds?.contains(id) == true {
                card.tagIds = card.tagIds?.filter { $0 != id }
                card.rev = rev
            }
            if kind == .projects, card.projectId == id {
                card.projectId = nil
                card.rev = rev
            }
            return card
        }
        if kind == .tags { board.tags = board.tags?.filter { $0.id != id } } else { board.projects = board.projects?.filter { $0.id != id } }
        return KanbanStructureResponse(board: saveBoard(board, in: channelID))
    }

    // MARK: Ayudas

    private func revs(_ channelID: String) -> Int { kanban.revs[channelID] ?? 1 }

    @discardableResult
    private func bumpRev(_ channelID: String) -> Int {
        let next = revs(channelID) + 1
        kanban.revs[channelID] = next
        return next
    }

    /// Guarda la estructura con un rev nuevo y la devuelve como la envía el servidor.
    private func saveBoard(_ board: KanbanBoard, in channelID: String) -> KanbanBoard {
        bumpRev(channelID)
        kanban.boards[channelID] = board
        touch(channelID)
        return kanban.board(in: channelID)
    }

    /// Cambia una tarjeta; si el cambio falla, no queda nada a medias.
    private func updateCard(_ id: String, in channelID: String, _ change: (inout KanbanCard, KanbanBoard, Int) throws -> Void) throws -> KanbanCard {
        var cards = kanban.cards[channelID] ?? []
        guard let index = cards.firstIndex(where: { $0.id == id }) else { throw Self.cardNotFound }
        let board = kanban.board(in: channelID)
        var card = cards[index]
        try change(&card, board, revs(channelID) + 1)
        bumpRev(channelID)
        cards[index] = card
        kanban.cards[channelID] = cards
        touch(channelID)
        return card
    }

    /// Error con el mismo JSON que el Worker ({error, message, …extra}).
    static func kanbanError(_ status: Int, _ code: String, _ message: String, _ extra: [String: KanbanJSON] = [:]) -> BardoError {
        var body: [String: KanbanJSON] = ["error": .string(code), "message": .string(message)]
        body.merge(extra) { _, new in new }
        let payload = try? JSONEncoder().encode(KanbanJSON.object(body))
        return .server(status: status, code: code, message: message, detail: ServerErrorDetail(retryAfter: nil, payload: payload))
    }

    private static func archivedError(_ card: KanbanCard) -> BardoError {
        kanbanError(410, "archived", "Esta tarea está archivada. Puedes restaurarla desde «Tareas archivadas».", ["card": KanbanJSON(encoding: card)])
    }

    private static func conflictError(_ card: KanbanCard) -> BardoError {
        kanbanError(409, "conflict", "Otra persona cambió esta tarea al mismo tiempo. Revisa sus cambios e inténtalo de nuevo.", ["card": KanbanJSON(encoding: card)])
    }

    private static var boardFull: BardoError {
        kanbanError(422, "board_full", "El tablero llegó al máximo de \(KanbanLimits.activeCards) tareas activas. Archiva las que ya no necesites para crear más.")
    }

    private static var cardNotFound: BardoError {
        kanbanError(404, "not_found", "Esta tarea ya no existe en este canal.")
    }
}
#endif

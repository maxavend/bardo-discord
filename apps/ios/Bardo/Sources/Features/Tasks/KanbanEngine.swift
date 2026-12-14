import Foundation

// Estado del tablero, en funciones puras (port de kanban-store.js y
// kanban-merge.js). Lo que se ve = servidor + cambios pendientes aplicados
// encima: la interfaz responde al instante y, si un cambio falla, basta con
// descartarlo para volver a la verdad del servidor.

/// Copia del servidor: tablero, tarjetas activas y cursor del poll.
struct KanbanServerState: Codable, Equatable {
    var board: KanbanBoard?
    var cards: [String: KanbanCard] = [:]
    /// Último `board.rev` visto: el `since` del próximo poll.
    var cursor: Int?
    /// Rev de la estructura aplicada (columnas, etiquetas, proyectos).
    var structureRev = 0
}

/// Un cambio local pendiente de enviar. Mismos tipos que la web.
struct KanbanOp: Codable, Hashable {
    enum Kind: String, Codable {
        case create, patch, move, archive, restore
        case addColumn, renameColumn, setDoneColumn, reorderColumns, deleteColumn
        case addTag, updateTag, deleteTag, addProject, updateProject, deleteProject

        var isStructure: Bool {
            switch self {
            case .create, .patch, .move, .archive, .restore: false
            default: true
            }
        }
    }

    var opId: String
    var kind: Kind
    /// No sale antes de este momento (ediciones agrupadas 800 ms).
    var readyAt: Date? = nil
    /// Tarjeta, columna, etiqueta o proyecto.
    var id: String? = nil
    /// Alta o restauración: la tarjeta completa.
    var card: KanbanCard? = nil
    var columnId: String? = nil
    var afterId: String? = nil
    var beforeId: String? = nil
    var fields: KanbanFields? = nil
    /// Valores que vio la persona al editar (para la fusión en un 409).
    var base: KanbanFields? = nil
    var baseVersion: Int? = nil
    var name: String? = nil
    var color: String? = nil
    var order: [String]? = nil
    var moveTo: String? = nil

    var targetID: String? { card?.id ?? id }
}

enum KanbanEngine {
    static func newID() -> String { UUID().uuidString.lowercased() }

    // MARK: Respuestas del servidor

    /// Aplica la respuesta de GET /board (completa o delta). applyBoardResponse.
    static func applyBoardResponse(_ state: KanbanServerState, _ response: KanbanResponse) -> KanbanServerState {
        if response.unchanged == true { return state }
        var next = applyStructure(state, response.board)
        let full = response.full == true
        var cards = full ? [:] : next.cards
        for card in response.cards {
            if let current = cards[card.id], let currentRev = current.rev, let incoming = card.rev, currentRev > incoming {
                continue // ya tenemos algo más nuevo
            }
            if card.archivedAt != nil { cards[card.id] = nil } else { cards[card.id] = card }
        }
        if full {
            // Una carga completa no debe borrar tarjetas más nuevas que la foto.
            let boardRev = response.board?.rev ?? 0
            for card in next.cards.values where cards[card.id] == nil {
                if let rev = card.rev, rev > boardRev { cards[card.id] = card }
            }
        }
        next.cards = cards
        next.cursor = max(next.cursor ?? 0, response.board?.rev ?? 0)
        return next
    }

    /// Columnas, etiquetas y proyectos, si no son más viejos que los que ya hay.
    static func applyStructure(_ state: KanbanServerState, _ board: KanbanBoard?) -> KanbanServerState {
        guard let board else { return state }
        if state.board != nil, let rev = board.rev, rev < state.structureRev { return state }
        var next = state
        next.board = KanbanBoard(
            id: board.id,
            rev: board.rev,
            guildId: board.guildId ?? state.board?.guildId,
            channelId: board.channelId ?? state.board?.channelId,
            columns: sortColumns(board.columns),
            tags: board.tags ?? [],
            projects: board.projects ?? []
        )
        next.structureRev = max(state.structureRev, board.rev ?? 0)
        return next
    }

    /// Tarjeta devuelta por una escritura. applyServerCard.
    static func applyServerCard(_ state: KanbanServerState, _ card: KanbanCard?) -> KanbanServerState {
        guard let card else { return state }
        if let current = state.cards[card.id], let currentRev = current.rev, let incoming = card.rev, currentRev > incoming {
            return state
        }
        var next = state
        next.cards[card.id] = card.archivedAt != nil ? nil : card
        return next
    }

    static func sortColumns(_ columns: [KanbanColumn]) -> [KanbanColumn] {
        columns.sorted { a, b in
            let pa = a.position ?? 0, pb = b.position ?? 0
            if pa != pb { return pa < pb }
            return KanbanRank.less(a.id, b.id)
        }
    }

    // MARK: Columnas y posiciones

    static func cardsInColumn(_ cards: [String: KanbanCard], _ columnID: String) -> [KanbanCard] {
        cards.values.filter { $0.columnId == columnID }.sorted(by: KanbanOrder.precedes)
    }

    /// Rank local para una posición. Si los vecinos no sirven (otra persona movió
    /// algo entretanto), cae al final de la columna; el servidor decide igual.
    static func localRank(_ cards: [String: KanbanCard], columnID: String, afterId: String? = nil, beforeId: String? = nil, excluding excludeID: String? = nil) -> String {
        let list = cardsInColumn(cards, columnID).filter { $0.id != excludeID }
        let afterIndex = afterId.flatMap { id in list.firstIndex { $0.id == id } }
        let beforeIndex = beforeId.flatMap { id in list.firstIndex { $0.id == id } }
        let upper: Int
        if let afterIndex { upper = afterIndex }
        else if let beforeIndex { upper = beforeIndex - 1 }
        else if afterId == nil && beforeId != nil { upper = -1 }
        else { upper = list.count - 1 }
        // Una tarjeta sin rank cuenta como rank inválido (""), no como «sin vecino».
        let upperRank: String? = upper >= 0 ? (list[upper].rank ?? "") : nil
        var lower = upper + 1
        var lowerRank: String? = lower < list.count ? (list[lower].rank ?? "") : nil
        while let l = lowerRank, let u = upperRank, !KanbanRank.less(u, l) {
            lower += 1
            lowerRank = lower < list.count ? (list[lower].rank ?? "") : nil
        }
        if (upperRank == nil || KanbanRank.isValid(upperRank)) && (lowerRank == nil || KanbanRank.isValid(lowerRank)),
           let rank = try? KanbanRank.between(upperRank, lowerRank) {
            return rank
        }
        let last = list.last?.rank
        return (try? KanbanRank.between(KanbanRank.isValid(last) ? last : nil, nil)) ?? "V"
    }

    /// Vecinos (arriba/abajo) de una tarjeta tras soltarla en `index` de una lista.
    static func neighbors(in list: [KanbanCard], at index: Int, moving movingID: String) -> (afterId: String?, beforeId: String?) {
        let others = list.filter { $0.id != movingID }
        let clamped = max(0, min(index, others.count))
        return (clamped > 0 ? others[clamped - 1].id : nil, clamped < others.count ? others[clamped].id : nil)
    }

    /// neighborsAt de la web: sobre la columna completa del estado.
    static func neighborsAt(_ cards: [String: KanbanCard], columnID: String, index: Int, moving movingID: String) -> (afterId: String?, beforeId: String?) {
        neighbors(in: cardsInColumn(cards, columnID), at: index, moving: movingID)
    }

    // MARK: Cambios locales

    private static func nowISO() -> String { Date().formatted(.iso8601) }

    /// Aplica un cambio local (vista optimista). applyOp.
    static func apply(_ state: KanbanServerState, _ op: KanbanOp) -> KanbanServerState {
        var next = state
        switch op.kind {
        case .create:
            guard var card = op.card, next.cards[card.id] == nil else { return state }
            if card.rank == nil, let column = card.columnId {
                card.rank = localRank(next.cards, columnID: column, afterId: op.afterId, beforeId: op.beforeId)
            }
            if card.number == nil {
                card.number = (next.cards.values.compactMap(\.number).max() ?? 0) + 1
            }
            card.pending = true
            next.cards[card.id] = card
            return next
        case .patch:
            guard let id = op.id, let card = next.cards[id] else { return state }
            var patched = card.applying(op.fields ?? [:])
            patched.pending = true
            next.cards[id] = patched
            return next
        case .move:
            guard let id = op.id, var card = next.cards[id], let columnID = op.columnId,
                  let column = next.board?.columns.first(where: { $0.id == columnID }) else { return state }
            card.rank = localRank(next.cards, columnID: columnID, afterId: op.afterId, beforeId: op.beforeId, excluding: id)
            card.columnId = columnID
            card.completedAt = column.isDone == true ? (card.completedAt ?? nowISO()) : nil
            card.pending = true
            next.cards[id] = card
            return next
        case .archive:
            if let id = op.id { next.cards[id] = nil }
            return next
        case .restore:
            if var card = op.card {
                card.archivedAt = nil
                card.pending = true
                next.cards[card.id] = card
            }
            return next
        default:
            return applyStructureOp(state, op)
        }
    }

    private static func applyStructureOp(_ state: KanbanServerState, _ op: KanbanOp) -> KanbanServerState {
        guard var board = state.board else { return state }
        var cards = state.cards
        var tags = board.tags ?? []
        var projects = board.projects ?? []
        var columns = board.columns
        switch op.kind {
        case .addColumn:
            guard let id = op.id else { return state }
            columns.append(KanbanColumn(id: id, name: op.name ?? "", isDone: false, position: columns.count))
        case .renameColumn:
            columns = columns.map { column in
                var column = column
                if column.id == op.id { column.name = op.name ?? column.name }
                return column
            }
        case .setDoneColumn:
            columns = columns.map { column in
                var column = column
                column.isDone = column.id == op.id
                return column
            }
            for (id, card) in cards {
                var card = card
                card.completedAt = card.columnId == op.id ? (card.completedAt ?? nowISO()) : nil
                cards[id] = card
            }
        case .reorderColumns:
            let order = op.order ?? []
            columns = columns.map { column in
                var column = column
                if let index = order.firstIndex(of: column.id) { column.position = index }
                return column
            }
        case .deleteColumn:
            columns = columns.filter { $0.id != op.id }.enumerated().map { item in
                var column = item.element
                column.position = item.offset
                return column
            }
            if let id = op.id, let target = op.moveTo {
                var last = cardsInColumn(cards, target).last?.rank
                for card in cardsInColumn(cards, id) {
                    last = (try? KanbanRank.between(KanbanRank.isValid(last) ? last : nil, nil)) ?? last
                    var moved = card
                    moved.columnId = target
                    moved.rank = last
                    cards[card.id] = moved
                }
            }
        case .addTag:
            guard let id = op.id else { return state }
            tags.append(KanbanTag(id: id, name: op.name ?? "", color: op.color))
        case .updateTag:
            tags = tags.map { $0.id == op.id ? $0.applyingLabel(op.fields ?? [:]) : $0 }
        case .deleteTag:
            tags = tags.filter { $0.id != op.id }
            for (cardID, card) in cards where card.tagIds?.contains(op.id ?? "") == true {
                var card = card
                card.tagIds = card.tagIds?.filter { $0 != op.id }
                cards[cardID] = card
            }
        case .addProject:
            guard let id = op.id else { return state }
            projects.append(KanbanProject(id: id, name: op.name ?? "", color: op.color))
        case .updateProject:
            projects = projects.map { $0.id == op.id ? $0.applyingLabel(op.fields ?? [:]) : $0 }
        case .deleteProject:
            projects = projects.filter { $0.id != op.id }
            for (cardID, card) in cards where card.projectId != nil && card.projectId == op.id {
                var card = card
                card.projectId = nil
                cards[cardID] = card
            }
        default:
            return state
        }
        board.columns = sortColumns(columns)
        board.tags = tags
        board.projects = projects
        var next = state
        next.board = board
        next.cards = cards
        return next
    }

    static func apply(_ state: KanbanServerState, _ ops: [KanbanOp]) -> KanbanServerState {
        ops.reduce(state, apply)
    }

    // MARK: Filtros (filterCards)

    struct Filter: Equatable {
        enum Show: String, CaseIterable { case all, mine, overdue }
        enum Project: Hashable { case project(String), unassigned }

        var show: Show = .all
        var userID: String? = nil
        var tagID: String? = nil
        var project: Project? = nil
        var query = ""
        var today = ""
        var doneID: String? = nil
    }

    static func matches(_ card: KanbanCard, _ filter: Filter) -> Bool {
        switch filter.show {
        case .all: break
        case .mine:
            guard card.assignee?.id != nil, card.assignee?.id == filter.userID else { return false }
        case .overdue:
            guard let due = card.dueDate, !due.isEmpty, KanbanRank.less(due, filter.today), card.columnId != filter.doneID else { return false }
        }
        if let tag = filter.tagID, card.tagIds?.contains(tag) != true { return false }
        switch filter.project {
        case .none: break
        case .unassigned?: if card.projectId != nil { return false }
        case .project(let id)?: if card.projectId != id { return false }
        }
        let text = filter.query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if !text.isEmpty {
            let number = card.number.map(String.init) ?? "undefined"
            let haystack = "#\(number) \(card.title ?? "") \(card.description ?? "") \(card.assignee?.name ?? "")".lowercased()
            if !haystack.contains(text) { return false }
        }
        return true
    }

    /// Tareas abiertas asignadas a una persona, por fecha límite (assignedOpenCards).
    static func assignedOpenCards(_ state: KanbanServerState, userID: String?, limit: Int = 4) -> [KanbanCard] {
        guard let userID, let board = state.board else { return [] }
        let done = board.doneColumnID
        return state.cards.values
            .filter { $0.assignee?.id == userID && $0.columnId != done }
            .sorted { a, b in
                let da = a.dueDate ?? "9999", db = b.dueDate ?? "9999"
                if da != db { return da < db }
                return (a.number ?? 0) < (b.number ?? 0)
            }
            .prefix(limit)
            .map { $0 }
    }
}

// MARK: Campos de una tarjeta como JSON (cardFieldValue)

extension KanbanCard {
    /// Valor de un campo como lo ve la fusión de la web: assignee → {id, name}.
    func fieldValue(_ field: String) -> KanbanJSON {
        switch field {
        case "title": title.map(KanbanJSON.string) ?? .null
        case "description": description.map(KanbanJSON.string) ?? .null
        case "priority": priority.map(KanbanJSON.string) ?? .null
        case "dueDate": dueDate.map(KanbanJSON.string) ?? .null
        case "tagIds": tagIds.map { .array($0.map(KanbanJSON.string)) } ?? .null
        case "subtasks": subtasks.map { KanbanJSON(encoding: $0) } ?? .null
        case "docIds": docIds.map { .array($0.map(KanbanJSON.string)) } ?? .null
        case "projectId": projectId.map(KanbanJSON.string) ?? .null
        case "assignee":
            assignee.map { .object(["id": .string($0.id), "name": $0.name.map(KanbanJSON.string) ?? .null]) } ?? .null
        default: .null
        }
    }

    /// La tarjeta con los campos de una edición aplicados (`{...card, ...fields}`).
    func applying(_ fields: KanbanFields) -> KanbanCard {
        var card = self
        for (field, value) in fields {
            switch field {
            case "title": card.title = value.stringValue
            case "description": card.description = value.stringValue
            case "priority": card.priority = value.stringValue
            case "dueDate": card.dueDate = value.stringValue
            case "tagIds": card.tagIds = value.decode([String].self)
            case "subtasks": card.subtasks = value.decode([KanbanSubtask].self)
            case "docIds": card.docIds = value.decode([String].self)
            case "projectId": card.projectId = value.stringValue
            case "assignee":
                if case .object(let object) = value, let id = object["id"]?.stringValue {
                    card.assignee = Assignee(id: id, name: object["name"]?.stringValue)
                } else {
                    card.assignee = nil
                }
            default: break
            }
        }
        return card
    }
}

extension KanbanTag {
    func applyingLabel(_ fields: KanbanFields) -> KanbanTag {
        var tag = self
        if let name = fields["name"]?.stringValue { tag.name = name }
        if let color = fields["color"]?.stringValue { tag.color = color }
        return tag
    }
}

extension KanbanProject {
    func applyingLabel(_ fields: KanbanFields) -> KanbanProject {
        var project = self
        if let name = fields["name"]?.stringValue { project.name = name }
        if let color = fields["color"]?.stringValue { project.color = color }
        return project
    }
}

// MARK: Fusión de conflictos (kanban-merge.js)

enum KanbanMerge {
    /// Mismos textos que KANBAN_FIELD_LABELS.
    static let fieldLabels: [String: String] = [
        "title": "el título",
        "description": "la descripción",
        "priority": "la prioridad",
        "dueDate": "la fecha límite",
        "tagIds": "las etiquetas",
        "subtasks": "las subtareas",
        "docIds": "los documentos",
        "projectId": "el proyecto",
        "assignee": "el responsable",
    ]

    /// Igualdad de la web: dos personas son la misma si coincide el id.
    static func same(_ a: KanbanJSON?, _ b: KanbanJSON?) -> Bool {
        let a = a ?? .null, b = b ?? .null
        if a == b { return true }
        if case .object(let oa) = a, case .object(let ob) = b,
           let ida = oa["id"], let idb = ob["id"], oa.count <= 2 {
            return ida == idb
        }
        return false
    }

    /// Fusiona checklists por id: agrega lo nuevo, quita lo borrado y aplica ediciones propias.
    static func mergeSubtasks(base: [KanbanSubtask], mine: [KanbanSubtask], theirs: [KanbanSubtask]) -> [KanbanSubtask] {
        let baseByID = Dictionary(base.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let mineByID = Dictionary(mine.map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
        var merged: [KanbanSubtask] = []
        for item in theirs {
            let original = baseByID[item.id]
            let own = mineByID[item.id]
            if original != nil && own == nil { continue } // la persona lo borró
            if let own, let original, own != original { merged.append(own) } else { merged.append(item) }
        }
        let theirIDs = Set(theirs.map(\.id))
        for item in mine where baseByID[item.id] == nil && !theirIDs.contains(item.id) {
            merged.append(item)
        }
        return merged
    }

    /// Qué reintentar y qué se perdió. `retry` respeta el orden de los campos.
    static func mergeConflict(fields: KanbanFields, base: KanbanFields, server card: KanbanCard) -> (retry: KanbanFields, lost: [String]) {
        var retry: KanbanFields = [:]
        var lost: [String] = []
        for field in fields.keys.sorted(by: fieldOrder) {
            let mine = fields[field] ?? .null
            let original = base[field] ?? .null
            let theirs = card.fieldValue(field)
            if same(theirs, mine) { continue }
            if same(theirs, original) {
                retry[field] = mine
            } else if field == "subtasks" {
                let merged = mergeSubtasks(
                    base: original.decode([KanbanSubtask].self) ?? [],
                    mine: mine.decode([KanbanSubtask].self) ?? [],
                    theirs: theirs.decode([KanbanSubtask].self) ?? []
                )
                retry["subtasks"] = KanbanJSON(encoding: merged)
            } else {
                lost.append(field)
            }
        }
        return (retry, lost)
    }

    /// «la descripción y las etiquetas», «el título, la prioridad y el proyecto».
    static func describeLostFields(_ fields: [String]) -> String {
        let labels = fields.map { fieldLabels[$0] ?? $0 }
        guard labels.count > 1 else { return labels.first ?? "" }
        return labels.dropLast().joined(separator: ", ") + " y " + labels[labels.count - 1]
    }

    /// Orden estable de los campos (el de la web al editarlos).
    private static let order = ["title", "description", "priority", "dueDate", "tagIds", "subtasks", "docIds", "projectId", "assignee"]
    private static func fieldOrder(_ a: String, _ b: String) -> Bool {
        (order.firstIndex(of: a) ?? order.count) < (order.firstIndex(of: b) ?? order.count)
    }
}

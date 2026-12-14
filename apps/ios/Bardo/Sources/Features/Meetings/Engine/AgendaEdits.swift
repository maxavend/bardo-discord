import Foundation

/// Port de activity-app/src/planner/agenda-edits.js: quitar y restaurar
/// bloques, temas y acuerdos (para «Deshacer») y crear bloques nuevos.
nonisolated enum AgendaEdits {
    /// Lo que se quitó y dónde estaba, para poder deshacerlo.
    enum Removed: Hashable {
        case block(MeetingBlock, index: Int)
        case topic(blockID: String, point: MeetingPoint, index: Int)
        case agreement(blockID: String, decision: MeetingDecision, index: Int)

        /// «Bloque eliminado», «Descanso eliminado», «Tema eliminado», «Acuerdo eliminado».
        var undoMessage: String {
            switch self {
            case .block(let block, _): TimeEngine.isBreakBlock(block) ? "Descanso eliminado" : "Bloque eliminado"
            case .topic: "Tema eliminado"
            case .agreement: "Acuerdo eliminado"
            }
        }
    }

    struct Result {
        var meeting: Meeting
        var removed: Removed?
    }

    private static func insert<T>(_ list: [T], _ item: T, at index: Int) -> [T] {
        var next = list
        next.insert(item, at: max(0, min(index, next.count)))
        return next
    }

    static func removeBlock(_ meeting: Meeting, blockID: String) -> Result {
        let blocks = meeting.blocks ?? []
        guard let index = blocks.firstIndex(where: { $0.id == blockID }) else { return Result(meeting: meeting) }
        var next = meeting
        next.blocks = blocks.filter { $0.id != blockID }
        return Result(meeting: next, removed: .block(blocks[index], index: index))
    }

    static func removeTopic(_ meeting: Meeting, blockID: String, pointID: String) -> Result {
        let blocks = meeting.blocks ?? []
        guard let block = blocks.first(where: { $0.id == blockID }) else { return Result(meeting: meeting) }
        let points = block.subpoints ?? []
        guard let index = points.firstIndex(where: { $0.id == pointID }) else { return Result(meeting: meeting) }
        var next = meeting
        next.blocks = blocks.map { candidate in
            guard candidate.id == blockID else { return candidate }
            var updated = candidate
            updated.subpoints = points.filter { $0.id != pointID }
            return updated
        }
        return Result(meeting: next, removed: .topic(blockID: blockID, point: points[index], index: index))
    }

    static func removeAgreement(_ meeting: Meeting, blockID: String, decisionID: String) -> Result {
        let blocks = meeting.blocks ?? []
        guard let block = blocks.first(where: { $0.id == blockID }) else { return Result(meeting: meeting) }
        let decisions = block.decisions ?? []
        guard let index = decisions.firstIndex(where: { $0.id == decisionID }) else { return Result(meeting: meeting) }
        var next = meeting
        next.blocks = blocks.map { candidate in
            guard candidate.id == blockID else { return candidate }
            var updated = candidate
            updated.decisions = decisions.filter { $0.id != decisionID }
            return updated
        }
        return Result(meeting: next, removed: .agreement(blockID: blockID, decision: decisions[index], index: index))
    }

    /// Devuelve lo quitado a su lugar. No duplica si ya volvió y no hace nada
    /// si el bloque donde estaba ya no existe.
    static func restore(_ meeting: Meeting, _ removed: Removed?) -> Meeting {
        guard let removed else { return meeting }
        let blocks = meeting.blocks ?? []
        var next = meeting
        switch removed {
        case .block(let block, let index):
            guard !blocks.contains(where: { $0.id == block.id }) else { return meeting }
            next.blocks = insert(blocks, block, at: index)
        case .topic(let blockID, let point, let index):
            guard blocks.contains(where: { $0.id == blockID }) else { return meeting }
            next.blocks = blocks.map { block in
                guard block.id == blockID else { return block }
                let list = block.subpoints ?? []
                guard !list.contains(where: { $0.id == point.id }) else { return block }
                var updated = block
                updated.subpoints = insert(list, point, at: index)
                return updated
            }
        case .agreement(let blockID, let decision, let index):
            guard blocks.contains(where: { $0.id == blockID }) else { return meeting }
            next.blocks = blocks.map { block in
                guard block.id == blockID else { return block }
                let list = block.decisions ?? []
                guard !list.contains(where: { $0.id == decision.id }) else { return block }
                var updated = block
                updated.decisions = insert(list, decision, at: index)
                return updated
            }
        }
        return next
    }

    /// Devuelve un acuerdo quitado del estado en vivo.
    static func restoreSessionAgreement(_ state: MeetingLiveState, _ decision: MeetingDecision) -> MeetingLiveState {
        let decisions = state.decisions ?? []
        guard !decisions.contains(where: { $0.id == decision.id }) else { return state }
        var next = state
        next.decisions = decisions + [decision]
        return next
    }

    /// Bloque nuevo como la web: «Nuevo bloque», 30 min y un tema vacío.
    static func createBlock(id: String, title: String = "Nuevo bloque", durationMinutes: Int = 30, withTopic: Bool = true, topicID: String? = nil) -> MeetingBlock {
        var block = MeetingBlock(raw: [
            "id": .string(id),
            "type": .string("block"),
            "isBreak": .bool(false),
            "title": .string(title),
            "durationMinutes": .number(Double(durationMinutes)),
            "leader": .string(""),
            "participants": .string(""),
            "subpoints": .array([]),
            "decisions": .array([]),
        ])
        if withTopic {
            block.subpoints = [MeetingPoint(raw: [
                "id": .string(SessionRunner.orNull(topicID) ?? "\(id)-p1"),
                "title": .string(""),
                "presenter": .string(""),
                "status": .string("pending"),
            ])]
        }
        return block
    }

    static func createBreak(id: String, durationMinutes: Int = 10) -> MeetingBlock {
        MeetingBlock(raw: [
            "id": .string(id),
            "type": .string("break"),
            "isBreak": .bool(true),
            "title": .string("Descanso"),
            "durationMinutes": .number(Double(durationMinutes)),
            "leader": .string(""),
            "participants": .string(""),
            "subpoints": .array([]),
            "decisions": .array([]),
        ])
    }

    /// Tema vacío nuevo (PlannerModule.jsx, addSubpoint).
    static func createTopic(id: String) -> MeetingPoint {
        MeetingPoint(raw: [
            "id": .string(id),
            "title": .string(""),
            "presenter": .string(""),
            "status": .string("pending"),
        ])
    }

    /// Mueve un bloque una posición (arriba: -1, abajo: +1).
    static func moveBlock(_ meeting: Meeting, blockID: String, by offset: Int) -> Meeting {
        var blocks = meeting.blocks ?? []
        guard let index = blocks.firstIndex(where: { $0.id == blockID }) else { return meeting }
        let target = index + offset
        guard blocks.indices.contains(target) else { return meeting }
        blocks.swapAt(index, target)
        var next = meeting
        next.blocks = blocks
        return next
    }

    /// Mueve un tema una posición dentro de su bloque.
    static func moveTopic(_ meeting: Meeting, blockID: String, pointID: String, by offset: Int) -> Meeting {
        var next = meeting
        next.blocks = (meeting.blocks ?? []).map { block in
            guard block.id == blockID else { return block }
            var points = block.subpoints ?? []
            guard let index = points.firstIndex(where: { $0.id == pointID }), points.indices.contains(index + offset) else { return block }
            points.swapAt(index, index + offset)
            var updated = block
            updated.subpoints = points
            return updated
        }
        return next
    }
}

/// Ids como los crea la web: `b-<base36>`, `p-<base36>`, `sess-<base36>`.
enum PlannerIDs {
    static func base36(_ value: Int64) -> String { String(value, radix: 36) }

    private static var lastStamp: Int64 = 0

    /// Milisegundos actuales, siempre crecientes, para que dos ids seguidos no choquen.
    private static func stamp() -> Int64 {
        let now = Int64(PlannerClock.nowMs)
        lastStamp = max(now, lastStamp + 1)
        return lastStamp
    }

    static func block() -> String { "b-\(base36(stamp()))" }
    /// Tema del bloque nuevo (`p-<base36>`).
    static func topic() -> String { "p-\(base36(stamp()))" }
    /// Tema agregado a un bloque existente (`p-<ms>`, como addSubpoint).
    static func addedTopic() -> String { "p-\(stamp())" }
    static func meeting() -> String { "sess-\(base36(stamp()))" }

    /// Id de la copia en conflicto: `sess-<base36>-<8 de un UUID>`.
    static func conflictCopy() -> String {
        "sess-\(base36(stamp()))-\(UUID().uuidString.lowercased().prefix(8))"
    }
}

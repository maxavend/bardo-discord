import Foundation

/// Puerta de Tareas para otros módulos (Reuniones convierte acuerdos en
/// tareas). Se llama sobre el `TasksStore` del canal.
extension TasksStore {
    /// Acuerdos de una reunión → tareas, en una sola llamada (POST
    /// /api/kanban/cards/bulk). Idempotente por `sourceRef`: repetirla nunca
    /// duplica tareas. Devuelve `{created, existing}`. Cada borrador debe traer
    /// `sourceRef` = `KanbanSourceRef.agreement(sessionID:…)`. Máximo 30.
    func createCards(fromMeeting sessionID: String, sessionTitle: String?, columnID: String?, drafts: [KanbanCardDraft]) async throws -> KanbanBulkResult {
        let request = KanbanBulkRequest(
            source: .init(sessionId: sessionID),
            sessionTitle: sessionTitle,
            columnId: columnID,
            cards: drafts.map { draft in
                var item = draft
                item.title = KanbanText.clip(draft.title, KanbanLimits.title)
                item.description = draft.description.map { KanbanText.clip($0, KanbanLimits.description) }
                // El servidor ubica las tarjetas al final de la columna; el id lo pone él.
                item.id = nil
                item.columnId = nil
                return item
            }
        )
        let result = try await createCards(request)
        // Como la web: si algún acuerdo no volvió confirmado, se avisa para reintentar.
        let confirmed = Set((result.created + result.existing).compactMap(\.sourceRef))
        if drafts.contains(where: { !confirmed.contains($0.sourceRef ?? "") }) {
            throw BardoError.server(status: 503, code: "unconfirmed", message: "Algunos acuerdos siguen sin confirmar. Vuelve a intentarlo.")
        }
        return result
    }

    /// Crea varias tareas y devuelve las que quedaron en el tablero, en orden.
    /// Si todas vienen de la misma reunión (`sourceRef` «planner:<id>:…»), usa
    /// el alta masiva del servidor; si no, las encola una por una (optimistas).
    /// Un error queda en `writeError`.
    @discardableResult
    func createCards(_ drafts: [KanbanCardDraft]) async -> [KanbanCard] {
        guard !drafts.isEmpty else { return [] }
        let sessions = Set(drafts.compactMap { KanbanSourceRef.sessionID(of: $0.sourceRef) })
        if sessions.count == 1, drafts.allSatisfy({ $0.sourceRef != nil }), let session = sessions.first {
            var all: [KanbanCard] = []
            // El servidor acepta hasta 30 por llamada.
            for start in stride(from: 0, to: drafts.count, by: 30) {
                let chunk = Array(drafts[start..<min(drafts.count, start + 30)])
                do {
                    let result = try await createCards(fromMeeting: session, sessionTitle: nil, columnID: chunk.first?.columnId, drafts: chunk)
                    let bySource = Dictionary((result.created + result.existing).map { ($0.sourceRef ?? $0.id, $0) }, uniquingKeysWith: { first, _ in first })
                    all += chunk.compactMap { bySource[$0.sourceRef ?? ""] }
                } catch {
                    writeError = error.asBardoError
                    return all
                }
            }
            return all
        }
        var created: [KanbanCard] = []
        for draft in drafts {
            if let card = await createCard(draft) { created.append(card) }
        }
        return created
    }
}

/// Origen estable de una tarea creada desde un acuerdo (RecapToCardsDialog.jsx).
/// Debe coincidir byte a byte con la web: si no, iOS y la web crearían la
/// misma tarea dos veces.
enum KanbanSourceRef {
    /// djb2 con `>>> 0` (aritmética de 32 bits sin signo) y salida en base 36.
    /// Como la web, recorre el texto por puntos de código y usa la primera
    /// unidad UTF-16 de cada uno (`char.charCodeAt(0)`).
    static func stableHash(_ text: String) -> String {
        var hash: UInt32 = 5381
        for scalar in text.unicodeScalars {
            let unit = UTF16.leadSurrogate(scalar) ?? UInt16(scalar.value)
            hash = (hash &<< 5) &+ hash &+ UInt32(unit)
        }
        return String(hash, radix: 36)
    }

    /// `planner:<sessionId>:<id del acuerdo o hash de blockId|contenido>`, con
    /// «:» → «_» y la clave cortada a 120 unidades UTF-16.
    static func agreement(sessionID: String, agreementID: String?, blockID: String?, content: String) -> String {
        let key: String
        if let agreementID, !agreementID.isEmpty {
            key = agreementID
        } else {
            key = stableHash("\(blockID ?? "")|\(content)")
        }
        let cleaned = key.replacingOccurrences(of: ":", with: "_")
        let units = Array(cleaned.utf16.prefix(120))
        return "planner:\(sessionID):\(String(decoding: units, as: UTF16.self))"
    }

    /// Id de la reunión de un origen «planner:<id>:…».
    static func sessionID(of sourceRef: String?) -> String? {
        guard let sourceRef, sourceRef.hasPrefix("planner:") else { return nil }
        let rest = sourceRef.dropFirst("planner:".count)
        guard let colon = rest.firstIndex(of: ":") else { return nil }
        let id = String(rest[..<colon])
        return id.isEmpty ? nil : id
    }
}

private extension UTF16 {
    /// Primera unidad UTF-16 de un punto de código fuera del plano básico.
    static func leadSurrogate(_ scalar: Unicode.Scalar) -> UInt16? {
        guard scalar.value > 0xFFFF else { return nil }
        return UInt16(0xD800 + ((scalar.value - 0x10000) >> 10))
    }
}

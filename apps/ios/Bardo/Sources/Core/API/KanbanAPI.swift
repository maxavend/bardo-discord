import Foundation

/// Tablero de Tareas del canal (src/kanban-api.js). Las escrituras de la cola
/// (`TasksStore`) no se reintentan aquí: la cola espera y reintenta sola, con
/// los ids del cliente que hacen idempotentes las altas.
protocol KanbanAPI {
    /// Dónde guardar la copia local del tablero; nil = no guardarla (demo).
    var kanbanCacheScope: String? { get }

    /// GET /board[?since=N][&capabilities=1]. Con `since` igual al rev: `{unchanged:true}`.
    func kanban(since: Int?, capabilities: Bool) async throws -> KanbanResponse
    /// GET /cards/:id (incluye archivadas).
    func kanbanCard(id: String) async throws -> KanbanCard
    /// GET /cards?archived=1 (las 50 últimas).
    func archivedCards() async throws -> [KanbanCard]
    /// GET /cards?source=planner:<sessionId>.
    func cards(fromSource source: String) async throws -> [KanbanCard]

    func createCard(_ draft: KanbanCardDraft) async throws -> KanbanCard
    func createCards(_ request: KanbanBulkRequest) async throws -> KanbanBulkResult
    /// PATCH con los campos de la web (`assignee` → assigneeId/assigneeName) y `baseVersion`.
    func patchCard(id: String, baseVersion: Int?, fields: KanbanFields) async throws -> KanbanCard
    func moveCard(id: String, toColumn columnID: String, afterId: String?, beforeId: String?) async throws -> KanbanCard
    func archiveCard(id: String) async throws -> KanbanCard
    func restoreCard(id: String) async throws -> KanbanCard
    /// POST /cards/:id/thread. `accepted` = 202 (otra petición lo está creando).
    func openThread(id: String) async throws -> (card: KanbanCard, accepted: Bool)
    /// POST /cards/:id/notify (202).
    func resendNotice(id: String) async throws -> KanbanCard

    func addColumn(id: String, name: String) async throws -> KanbanStructureResponse
    func updateColumn(id: String, name: String?, isDone: Bool?) async throws -> KanbanStructureResponse
    func reorderColumns(_ order: [String]) async throws -> KanbanStructureResponse
    func deleteColumn(id: String, moveTo: String?) async throws -> KanbanStructureResponse

    func addLabel(_ kind: KanbanLabelKind, id: String, name: String, color: String) async throws -> KanbanStructureResponse
    func updateLabel(_ kind: KanbanLabelKind, id: String, fields: KanbanFields) async throws -> KanbanStructureResponse
    func deleteLabel(_ kind: KanbanLabelKind, id: String) async throws -> KanbanStructureResponse
}

extension ChannelConnection: KanbanAPI {
    private struct CardResponse: Decodable { let card: KanbanCard }
    private struct CardsResponse: Decodable {
        let cards: [KanbanCard]
        init(from decoder: Decoder) throws {
            enum Keys: String, CodingKey { case cards }
            let c = try decoder.container(keyedBy: Keys.self)
            cards = (try? c.decode(Lossy<KanbanCard>.self, forKey: .cards).items) ?? []
        }
    }
    private struct Empty: Encodable {}

    var kanbanCacheScope: String? { "\(channel.guildId)-\(channel.channelId)" }

    private static func segment(_ id: String) -> String {
        id.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_"))) ?? id
    }

    func kanban(since: Int?, capabilities: Bool) async throws -> KanbanResponse {
        var query: [URLQueryItem] = []
        if let since { query.append(URLQueryItem(name: "since", value: String(since))) }
        if capabilities { query.append(URLQueryItem(name: "capabilities", value: "1")) }
        // El poll no se reintenta: vuelve a preguntar en 4 s.
        return try await get("api/kanban/board", query: query, retry: since == nil ? .interactive : .none)
    }

    func kanbanCard(id: String) async throws -> KanbanCard {
        let response: CardResponse = try await get("api/kanban/cards/\(Self.segment(id))")
        return response.card
    }

    func archivedCards() async throws -> [KanbanCard] {
        let response: CardsResponse = try await get("api/kanban/cards", query: [URLQueryItem(name: "archived", value: "1")])
        return response.cards
    }

    func cards(fromSource source: String) async throws -> [KanbanCard] {
        let response: CardsResponse = try await get("api/kanban/cards", query: [URLQueryItem(name: "source", value: source)])
        return response.cards
    }

    func createCard(_ draft: KanbanCardDraft) async throws -> KanbanCard {
        let response: CardResponse = try await send("POST", "api/kanban/cards", body: draft, retry: .none)
        return response.card
    }

    func createCards(_ request: KanbanBulkRequest) async throws -> KanbanBulkResult {
        // Idempotente por sourceRef: se puede repetir sin duplicar tareas.
        try await send("POST", "api/kanban/cards/bulk", body: request, retry: .interactive)
    }

    func patchCard(id: String, baseVersion: Int?, fields: KanbanFields) async throws -> KanbanCard {
        let response: CardResponse = try await send("PATCH", "api/kanban/cards/\(Self.segment(id))",
                                                    body: KanbanPayloads.patch(baseVersion: baseVersion, fields: fields), retry: .none)
        return response.card
    }

    func moveCard(id: String, toColumn columnID: String, afterId: String?, beforeId: String?) async throws -> KanbanCard {
        let body: [String: KanbanJSON] = [
            "columnId": .string(columnID),
            "afterId": afterId.map(KanbanJSON.string) ?? .null,
            "beforeId": beforeId.map(KanbanJSON.string) ?? .null,
        ]
        let response: CardResponse = try await send("POST", "api/kanban/cards/\(Self.segment(id))/move", body: body, retry: .none)
        return response.card
    }

    func archiveCard(id: String) async throws -> KanbanCard {
        let response: CardResponse = try await send("POST", "api/kanban/cards/\(Self.segment(id))/archive", body: Empty(), retry: .none)
        return response.card
    }

    func restoreCard(id: String) async throws -> KanbanCard {
        let response: CardResponse = try await send("POST", "api/kanban/cards/\(Self.segment(id))/restore", body: Empty(), retry: .none)
        return response.card
    }

    func openThread(id: String) async throws -> (card: KanbanCard, accepted: Bool) {
        let (data, response) = try await sendForData("POST", "api/kanban/cards/\(Self.segment(id))/thread",
                                                     body: Empty(), accept: "application/json", retry: .interactiveCreate)
        let decoded: CardResponse = try BardoHTTP.decode(data, response)
        return (decoded.card, response.statusCode == 202)
    }

    func resendNotice(id: String) async throws -> KanbanCard {
        let response: CardResponse = try await send("POST", "api/kanban/cards/\(Self.segment(id))/notify", body: Empty(), retry: .interactiveCreate)
        return response.card
    }

    func addColumn(id: String, name: String) async throws -> KanbanStructureResponse {
        try await send("POST", "api/kanban/columns", body: ["id": id, "name": name], retry: .none)
    }

    func updateColumn(id: String, name: String?, isDone: Bool?) async throws -> KanbanStructureResponse {
        var body: [String: KanbanJSON] = [:]
        if let name { body["name"] = .string(name) }
        if let isDone { body["isDone"] = .bool(isDone) }
        return try await send("PATCH", "api/kanban/columns/\(Self.segment(id))", body: body, retry: .none)
    }

    func reorderColumns(_ order: [String]) async throws -> KanbanStructureResponse {
        try await send("POST", "api/kanban/columns/reorder", body: ["order": order], retry: .none)
    }

    func deleteColumn(id: String, moveTo: String?) async throws -> KanbanStructureResponse {
        let query = moveTo.map { [URLQueryItem(name: "moveTo", value: $0)] } ?? []
        return try await send("DELETE", "api/kanban/columns/\(Self.segment(id))", query: query, body: Optional<Empty>.none, retry: .none)
    }

    func addLabel(_ kind: KanbanLabelKind, id: String, name: String, color: String) async throws -> KanbanStructureResponse {
        try await send("POST", "api/kanban/\(kind.rawValue)", body: ["id": id, "name": name, "color": color], retry: .none)
    }

    func updateLabel(_ kind: KanbanLabelKind, id: String, fields: KanbanFields) async throws -> KanbanStructureResponse {
        try await send("PATCH", "api/kanban/\(kind.rawValue)/\(Self.segment(id))", body: fields, retry: .none)
    }

    func deleteLabel(_ kind: KanbanLabelKind, id: String) async throws -> KanbanStructureResponse {
        try await send("DELETE", "api/kanban/\(kind.rawValue)/\(Self.segment(id))", body: Optional<Empty>.none, retry: .none)
    }
}

/// Cuerpos de las escrituras, iguales a los de la web (kanban-sync.js).
enum KanbanPayloads {
    /// patchPayload: `{baseVersion, ...fields}` con `assignee` → assigneeId/assigneeName.
    static func patch(baseVersion: Int?, fields: KanbanFields) -> [String: KanbanJSON] {
        var payload: [String: KanbanJSON] = ["baseVersion": baseVersion.map { .number(Double($0)) } ?? .null]
        for (field, value) in fields {
            if field == "assignee" {
                if case .object(let object) = value {
                    payload["assigneeId"] = object["id"].flatMap { $0.stringValue.map(KanbanJSON.string) } ?? .null
                    payload["assigneeName"] = object["name"].flatMap { $0.stringValue.map(KanbanJSON.string) } ?? .null
                } else {
                    payload["assigneeId"] = .null
                    payload["assigneeName"] = .null
                }
            } else {
                payload[field] = value
            }
        }
        return payload
    }
}

extension BardoError {
    /// En un 409 «conflict», 410 «archived» o 404 «column_not_found» de Tareas:
    /// la tarjeta como está ahora en el servidor.
    @MainActor var currentCard: KanbanCard? {
        guard let status, [404, 409, 410].contains(status) else { return nil }
        return payloadValue("card")
    }

    /// En un 409 «columns_changed» o 404 «column_not_found»: el tablero actual.
    @MainActor var currentBoard: KanbanBoard? { payloadValue("board") }
}

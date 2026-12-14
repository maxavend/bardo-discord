import Foundation

// Modelos de Tareas. Los nombres de los campos son los del JSON del Worker
// (src/kanban-db.js rowToCard, src/kanban-api.js boardPayload). Todo es
// Codable: el tablero y la cola de cambios se guardan en el dispositivo.

// MARK: Respuesta del tablero (GET /api/kanban/board)

struct KanbanResponse: Codable {
    let board: KanbanBoard?
    let cards: [KanbanCard]
    /// true: la lista de tarjetas es completa (activas). false: delta desde `since`,
    /// con las archivadas como «lápidas».
    var full: Bool? = nil
    /// `{unchanged:true, rev}`: nada cambió desde `since` (sin board ni cards).
    var unchanged: Bool? = nil
    var rev: Int? = nil
    var capabilities: KanbanCapabilities? = nil

    init(board: KanbanBoard?, cards: [KanbanCard], full: Bool? = nil, unchanged: Bool? = nil, rev: Int? = nil, capabilities: KanbanCapabilities? = nil) {
        self.board = board
        self.cards = cards
        self.full = full
        self.unchanged = unchanged
        self.rev = rev
        self.capabilities = capabilities
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        board = try? c.decodeIfPresent(KanbanBoard.self, forKey: .board)
        cards = (try? c.decodeIfPresent(Lossy<KanbanCard>.self, forKey: .cards))?.items ?? []
        full = try? c.decodeIfPresent(Bool.self, forKey: .full)
        unchanged = try? c.decodeIfPresent(Bool.self, forKey: .unchanged)
        rev = try? c.decodeIfPresent(Int.self, forKey: .rev)
        capabilities = try? c.decodeIfPresent(KanbanCapabilities.self, forKey: .capabilities)
    }

    enum CodingKeys: String, CodingKey { case board, cards, full, unchanged, rev, capabilities }
}

/// Lo que el bot puede hacer en el canal (hilos y avisos), con ?capabilities=1.
struct KanbanCapabilities: Codable, Hashable, Sendable {
    var threadsSupported: Bool?
    var canCreateThreads: Bool?
    var canPostMessages: Bool?
    var missingPermissions: [String]?
    var unknown: Bool?
}

struct KanbanBoard: Codable, Hashable {
    var id: String? = nil
    var rev: Int? = nil
    var guildId: String? = nil
    var channelId: String? = nil
    var columns: [KanbanColumn]
    var tags: [KanbanTag]? = nil
    var projects: [KanbanProject]? = nil

    var doneColumn: KanbanColumn? { columns.first { $0.isDone == true } }
    func tag(_ id: String) -> KanbanTag? { tags?.first { $0.id == id } }
    func project(_ id: String?) -> KanbanProject? { projects?.first { $0.id == id } }

    var doneColumnID: String? { columns.first { $0.isDone == true }?.id }
    func columnName(_ id: String?) -> String { columns.first { $0.id == id }?.name ?? "" }
    /// Primera columna que no es «Hecho» (o la primera), como defaultColumnId de la web.
    var defaultColumnID: String? { (columns.first { $0.isDone != true } ?? columns.first)?.id }

    init(id: String? = nil, rev: Int? = nil, guildId: String? = nil, channelId: String? = nil,
         columns: [KanbanColumn], tags: [KanbanTag]? = nil, projects: [KanbanProject]? = nil) {
        self.id = id
        self.rev = rev
        self.guildId = guildId
        self.channelId = channelId
        self.columns = columns
        self.tags = tags
        self.projects = projects
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try? c.decodeIfPresent(String.self, forKey: .id)
        rev = try? c.decodeIfPresent(Int.self, forKey: .rev)
        guildId = try? c.decodeIfPresent(String.self, forKey: .guildId)
        channelId = try? c.decodeIfPresent(String.self, forKey: .channelId)
        columns = (try? c.decodeIfPresent(Lossy<KanbanColumn>.self, forKey: .columns))?.items ?? []
        tags = (try? c.decodeIfPresent(Lossy<KanbanTag>.self, forKey: .tags))?.items
        projects = (try? c.decodeIfPresent(Lossy<KanbanProject>.self, forKey: .projects))?.items
    }

    enum CodingKeys: String, CodingKey { case id, rev, guildId, channelId, columns, tags, projects }
}

struct KanbanColumn: Codable, Hashable, Identifiable {
    let id: String
    var name: String
    var isDone: Bool?
    var position: Int? = nil
}

struct KanbanCard: Codable, Identifiable, Hashable {
    let id: String
    var number: Int?
    var columnId: String?
    var title: String?
    var assignee: Assignee?
    /// "YYYY-MM-DD" en la zona del espacio.
    var dueDate: String?
    var archivedAt: String?
    /// Detalle de la tarjeta (mismos campos que /api/kanban/cards).
    var description: String? = nil
    /// low | normal | high | urgent
    var priority: String? = nil
    var tagIds: [String]? = nil
    var subtasks: [KanbanSubtask]? = nil
    var projectId: String? = nil
    var docIds: [String]? = nil
    var threadId: String? = nil
    var rank: String? = nil
    /// Versión de contenido: va como `baseVersion` en cada PATCH (409 si cambió).
    var version: Int? = nil
    var completedAt: String? = nil
    var createdAt: String? = nil
    /// Origen estable (acuerdos de reuniones: «planner:<id>:<clave>»).
    var sourceRef: String? = nil
    var messageId: String? = nil
    /// Otra petición está creando el hilo (202).
    var threadPending: Bool? = nil
    var notifications: KanbanNotifications? = nil
    /// Rev del tablero en el último cambio de la tarjeta (regla «quedarse con lo más nuevo»).
    var rev: Int? = nil
    var updatedAt: String? = nil
    var createdBy: String? = nil
    var updatedBy: String? = nil
    /// Solo en el dispositivo: hay un cambio local sin confirmar.
    var pending: Bool? = nil

    var priorityLevel: KanbanPriority { KanbanPriority(rawValue: priority ?? "normal") ?? .normal }
    var subtaskProgress: (done: Int, total: Int)? {
        guard let subtasks, !subtasks.isEmpty else { return nil }
        return (subtasks.filter(\.done).count, subtasks.count)
    }

    struct Assignee: Codable, Hashable {
        let id: String
        let name: String?
    }

    var displayTitle: String { (title?.isEmpty == false ? title : nil) ?? "Tarea sin título" }
    var isPending: Bool { pending == true }
}

/// Estado de los avisos de asignación (canal y mensaje directo).
struct KanbanNotifications: Codable, Hashable {
    var channel: Status?
    var dm: Status?

    struct Status: Codable, Hashable {
        /// pending | sent | failed
        var status: String?
        var errorCode: String?
    }
}

enum KanbanPriority: String, CaseIterable, Identifiable, Codable {
    case low, normal, high, urgent

    var id: String { rawValue }
    /// Mismas etiquetas que la web (kanban-shared.js).
    var label: String {
        switch self {
        case .low: "Baja"
        case .normal: "Normal"
        case .high: "Alta"
        case .urgent: "Urgente"
        }
    }
}

struct KanbanSubtask: Codable, Hashable, Identifiable {
    let id: String
    var text: String
    var done: Bool
}

struct KanbanTag: Codable, Hashable, Identifiable {
    let id: String
    var name: String
    /// Uno de los 8 nombres de color del tablero ('gray', 'blue'…). Las semillas
    /// antiguas de la demo traen hex; `Color(tasksHex:)` acepta ambos.
    var color: String?
}

struct KanbanProject: Codable, Hashable, Identifiable {
    let id: String
    var name: String
    var color: String?
}

// MARK: Límites y colores (activity-app/src/kanban/kanban-shared.js)

enum KanbanLimits {
    static let columns = 6
    static let tags = 8
    static let projects = 12
    static let subtasks = 30
    static let docs = 5
    static let activeCards = 500
    static let title = 200
    static let description = 2000
    static let columnName = 40
    static let tagName = 24
    static let projectName = 40
    static let subtaskText = 200
    static let assigneeName = 100
    /// GET /api/kanban/cards?archived=1 devuelve las más recientes.
    static let archivedList = 50
    /// Cuerpo máximo de /api/kanban (413 too_large).
    static let jsonBytes = 64 * 1024
}

/// Los 8 colores del tablero, con el nombre que guarda el servidor.
enum KanbanColor: String, CaseIterable, Identifiable, Codable {
    case gray, blue, green, yellow, orange, red, purple, pink

    var id: String { rawValue }
    var hex: String {
        switch self {
        case .gray: "949BA4"
        case .blue: "5865F2"
        case .green: "57F287"
        case .yellow: "FEE75C"
        case .orange: "E67E22"
        case .red: "ED4245"
        case .purple: "9B59B6"
        case .pink: "EB459E"
        }
    }
    /// Mismas etiquetas que la web (TAG_COLOR_LABELS).
    var label: String {
        switch self {
        case .gray: "Gris"
        case .blue: "Azul"
        case .green: "Verde"
        case .yellow: "Amarillo"
        case .orange: "Naranja"
        case .red: "Rojo"
        case .purple: "Morado"
        case .pink: "Rosado"
        }
    }

    /// Nombre a partir de un valor guardado: nombre o hex (semillas antiguas).
    static func named(_ value: String?) -> KanbanColor? {
        guard let raw = value?.trimmingCharacters(in: .whitespaces).lowercased(), !raw.isEmpty else { return nil }
        if let color = KanbanColor(rawValue: raw) { return color }
        let hex = raw.hasPrefix("#") ? String(raw.dropFirst()) : raw
        return allCases.first { $0.hex.lowercased() == hex }
    }

    /// Primer color que nadie usa todavía (sin gris), como nextLabelColor de la web.
    static func next(after used: [String?]) -> KanbanColor {
        let taken = Set(used.compactMap { named($0) })
        return allCases.first { $0 != .gray && !taken.contains($0) } ?? .blue
    }
}

// MARK: Escrituras

/// Alta de una tarea (POST /api/kanban/cards). El `id` lo genera el cliente
/// (UUID): así un reintento nunca duplica la tarea ni sus avisos.
struct KanbanCardDraft: Encodable {
    var title: String
    var columnId: String?
    var description: String?
    var priority: String?
    var dueDate: String?
    var assigneeId: String?
    var assigneeName: String?
    var id: String? = nil
    var afterId: String? = nil
    var beforeId: String? = nil
    var tagIds: [String]? = nil
    var subtasks: [KanbanSubtask]? = nil
    var docIds: [String]? = nil
    var projectId: String? = nil
    /// Solo en altas masivas desde Reuniones (POST /cards/bulk).
    var sourceRef: String? = nil

    /// Mismo cuerpo que createPayload de la web: todos los campos, null explícito.
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        if let id { try c.encode(id, forKey: .id)}
        try c.encode(columnId, forKey: .columnId)
        try c.encode(afterId, forKey: .afterId)
        try c.encode(beforeId, forKey: .beforeId)
        try c.encode(title, forKey: .title)
        try c.encode(description ?? "", forKey: .description)
        try c.encode(priority ?? "normal", forKey: .priority)
        try c.encode((dueDate?.isEmpty == false) ? dueDate : nil, forKey: .dueDate)
        try c.encode(tagIds ?? [], forKey: .tagIds)
        try c.encode(subtasks ?? [], forKey: .subtasks)
        try c.encode(docIds ?? [], forKey: .docIds)
        try c.encode(projectId, forKey: .projectId)
        try c.encode((assigneeId?.isEmpty == false) ? assigneeId : nil, forKey: .assigneeId)
        try c.encode(assigneeName, forKey: .assigneeName)
        if let sourceRef { try c.encode(sourceRef, forKey: .sourceRef) }
    }

    enum CodingKeys: String, CodingKey {
        case id, columnId, afterId, beforeId, title, description, priority, dueDate, tagIds, subtasks, docIds, projectId, assigneeId, assigneeName, sourceRef
    }
}

/// Cambios a una tarea (PATCH /api/kanban/cards/:id). Solo se envía lo que no
/// es nil; `clear…` quita el valor. Se traduce a los campos de la web
/// (`KanbanFields`) para la cola de cambios.
struct KanbanCardPatch {
    var title: String?
    var description: String?
    var priority: String?
    var dueDate: String?
    var clearDueDate = false
    var assigneeId: String?
    var assigneeName: String?
    var clearAssignee = false
    var tagIds: [String]?
    var subtasks: [KanbanSubtask]?
    var projectId: String? = nil
    var clearProject = false
    var docIds: [String]? = nil

    /// Campos con el nombre de la web: title, description, priority, dueDate,
    /// tagIds, subtasks, docIds, projectId, assignee.
    var fields: KanbanFields {
        var fields: KanbanFields = [:]
        if let title { fields["title"] = .string(title) }
        if let description { fields["description"] = .string(description) }
        if let priority { fields["priority"] = .string(priority) }
        if clearDueDate { fields["dueDate"] = .null } else if let dueDate { fields["dueDate"] = .string(dueDate) }
        if clearAssignee {
            fields["assignee"] = .null
        } else if let assigneeId {
            fields["assignee"] = .object(["id": .string(assigneeId), "name": assigneeName.map(KanbanJSON.string) ?? .null])
        }
        if let tagIds { fields["tagIds"] = .array(tagIds.map(KanbanJSON.string)) }
        if let subtasks { fields["subtasks"] = KanbanJSON(encoding: subtasks) }
        if clearProject { fields["projectId"] = .null } else if let projectId { fields["projectId"] = .string(projectId) }
        if let docIds { fields["docIds"] = .array(docIds.map(KanbanJSON.string)) }
        return fields
    }
}

/// Campos de una edición, como objeto JSON (mismo formato que `op.fields` de la web).
typealias KanbanFields = [String: KanbanJSON]

/// Valor JSON con igualdad, para fusionar ediciones y guardarlas en la cola.
enum KanbanJSON: Codable, Hashable, Sendable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([KanbanJSON])
    case object([String: KanbanJSON])

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let v = try? c.decode(Bool.self) { self = .bool(v) }
        else if let v = try? c.decode(Double.self) { self = .number(v) }
        else if let v = try? c.decode(String.self) { self = .string(v) }
        else if let v = try? c.decode([KanbanJSON].self) { self = .array(v) }
        else { self = .object(try c.decode([String: KanbanJSON].self)) }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .null: try c.encodeNil()
        case .bool(let v): try c.encode(v)
        case .number(let v):
            if v.rounded() == v, abs(v) < 1e15 { try c.encode(Int(v)) } else { try c.encode(v) }
        case .string(let v): try c.encode(v)
        case .array(let v): try c.encode(v)
        case .object(let v): try c.encode(v)
        }
    }

    /// Cualquier valor Encodable como JSON (null si no se puede).
    init<T: Encodable>(encoding value: T) {
        guard let data = try? JSONEncoder().encode(value),
              let json = try? JSONDecoder().decode(KanbanJSON.self, from: data) else {
            self = .null
            return
        }
        self = json
    }

    /// Decodifica el valor como `T`.
    func decode<T: Decodable>(_ type: T.Type = T.self) -> T? {
        guard let data = try? JSONEncoder().encode(self) else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }

    var stringValue: String? { if case .string(let v) = self { v } else { nil } }
    var isNull: Bool { if case .null = self { true } else { false } }
}

// MARK: Otras respuestas

/// Alta masiva desde Reuniones (POST /api/kanban/cards/bulk).
struct KanbanBulkRequest: Encodable {
    struct Source: Encodable {
        var type = "planner"
        var sessionId: String
    }
    var source: Source
    var sessionTitle: String?
    var columnId: String?
    var cards: [KanbanCardDraft]
}

/// `{created, existing}`: lo que se creó y lo que ya existía con el mismo origen.
struct KanbanBulkResult: Codable {
    var created: [KanbanCard]
    var existing: [KanbanCard]
}

/// Respuesta de una escritura de estructura (columnas, etiquetas, proyectos).
struct KanbanStructureResponse: Codable {
    var board: KanbanBoard
    var columnId: String? = nil
    var tagId: String? = nil
    var projectId: String? = nil
}

/// Etiquetas y proyectos son la misma pieza en el servidor (nombre + color).
enum KanbanLabelKind: String, Codable, Hashable, Identifiable {
    case tags, projects
    var id: String { rawValue }
}

// MARK: Lectura tolerante de tarjetas

extension KanbanCard {
    /// Un campo raro no descarta la tarjeta entera: se lee lo que se pueda.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        number = try? c.decodeIfPresent(Int.self, forKey: .number)
        columnId = try? c.decodeIfPresent(String.self, forKey: .columnId)
        title = try? c.decodeIfPresent(String.self, forKey: .title)
        assignee = try? c.decodeIfPresent(Assignee.self, forKey: .assignee)
        dueDate = try? c.decodeIfPresent(String.self, forKey: .dueDate)
        archivedAt = try? c.decodeIfPresent(String.self, forKey: .archivedAt)
        description = try? c.decodeIfPresent(String.self, forKey: .description)
        priority = try? c.decodeIfPresent(String.self, forKey: .priority)
        tagIds = (try? c.decodeIfPresent(Lossy<String>.self, forKey: .tagIds))?.items
        subtasks = (try? c.decodeIfPresent(Lossy<KanbanSubtask>.self, forKey: .subtasks))?.items
        projectId = try? c.decodeIfPresent(String.self, forKey: .projectId)
        docIds = (try? c.decodeIfPresent(Lossy<String>.self, forKey: .docIds))?.items
        threadId = try? c.decodeIfPresent(String.self, forKey: .threadId)
        rank = try? c.decodeIfPresent(String.self, forKey: .rank)
        version = try? c.decodeIfPresent(Int.self, forKey: .version)
        completedAt = try? c.decodeIfPresent(String.self, forKey: .completedAt)
        createdAt = try? c.decodeIfPresent(String.self, forKey: .createdAt)
        sourceRef = try? c.decodeIfPresent(String.self, forKey: .sourceRef)
        messageId = try? c.decodeIfPresent(String.self, forKey: .messageId)
        threadPending = try? c.decodeIfPresent(Bool.self, forKey: .threadPending)
        notifications = try? c.decodeIfPresent(KanbanNotifications.self, forKey: .notifications)
        rev = try? c.decodeIfPresent(Int.self, forKey: .rev)
        updatedAt = try? c.decodeIfPresent(String.self, forKey: .updatedAt)
        createdBy = try? c.decodeIfPresent(String.self, forKey: .createdBy)
        updatedBy = try? c.decodeIfPresent(String.self, forKey: .updatedBy)
        pending = try? c.decodeIfPresent(Bool.self, forKey: .pending)
    }
}

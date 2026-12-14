import Foundation

// Modelos de Reuniones. Los nombres de los campos son los del JSON del Worker
// (src/planner-api.js, src/db.js) y del cliente web (session-runner.js).
//
// El servidor guarda la agenda (`blocks`) y el estado en vivo tal cual los
// manda el cliente, y los REEMPLAZA enteros en cada PATCH / POST /live. Por eso
// cada modelo guarda el objeto JSON completo (`raw`) y expone los campos
// conocidos como propiedades calculadas: lo que iOS no conoce (por ejemplo
// `phases`, `manualDuration` o los metadatos de grabación de la web) vuelve al
// servidor intacto, y un campo con un tipo inesperado no hace fallar el resto.

// MARK: JSON que se conserva

/// Valor JSON que se decodifica y se vuelve a codificar sin perder nada.
nonisolated enum PlannerJSON: Codable, Hashable, Sendable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([PlannerJSON])
    case object([String: PlannerJSON])

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let value = try? container.decode(Bool.self) {
            self = .bool(value)
        } else if let value = try? container.decode(Double.self) {
            self = .number(value)
        } else if let value = try? container.decode(String.self) {
            self = .string(value)
        } else if let value = try? container.decode([PlannerJSON].self) {
            self = .array(value)
        } else {
            self = .object(try container.decode([String: PlannerJSON].self))
        }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .null: try container.encodeNil()
        case .bool(let value): try container.encode(value)
        case .number(let value):
            // Los instantes de la web son milisegundos enteros: se escriben sin «.0».
            if value.rounded() == value, abs(value) < 9_007_199_254_740_992 {
                try container.encode(Int64(value))
            } else {
                try container.encode(value)
            }
        case .string(let value): try container.encode(value)
        case .array(let value): try container.encode(value)
        case .object(let value): try container.encode(value)
        }
    }

    var stringValue: String? {
        switch self {
        case .string(let value): value
        case .number(let value): value.rounded() == value ? String(Int64(value)) : String(value)
        default: nil
        }
    }

    /// Número tolerante: también acepta un texto numérico («30»).
    var doubleValue: Double? {
        switch self {
        case .number(let value): value.isFinite ? value : nil
        case .string(let value): Double(value.trimmingCharacters(in: .whitespaces)).flatMap { $0.isFinite ? $0 : nil }
        default: nil
        }
    }

    var boolValue: Bool? {
        if case .bool(let value) = self { return value }
        return nil
    }

    var arrayValue: [PlannerJSON]? {
        if case .array(let value) = self { return value }
        return nil
    }

    var objectValue: [String: PlannerJSON]? {
        if case .object(let value) = self { return value }
        return nil
    }

    var isNull: Bool { self == .null }

    /// JSON de cualquier valor codificable (para guardar modelos dentro de otros).
    static func from<T: Encodable>(_ value: T) -> PlannerJSON {
        guard let data = try? JSONEncoder().encode(value),
              let decoded = try? JSONDecoder().decode(PlannerJSON.self, from: data) else { return .null }
        return decoded
    }

    func decoded<T: Decodable>(as type: T.Type = T.self) -> T? {
        guard let data = try? JSONEncoder().encode(self) else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }
}

/// Un objeto JSON de Reuniones con campos conocidos y el resto intacto.
nonisolated protocol PlannerRecord: Hashable, Sendable {
    var raw: [String: PlannerJSON] { get set }
}

nonisolated extension PlannerRecord {
    func string(_ key: String) -> String? { raw[key]?.stringValue }
    func double(_ key: String) -> Double? { raw[key]?.doubleValue }
    func int(_ key: String) -> Int? { double(key).map { Int($0.rounded()) } }
    func bool(_ key: String) -> Bool? { raw[key]?.boolValue }
    func has(_ key: String) -> Bool { raw[key] != nil }

    /// `nil` se guarda como null explícito, igual que la web.
    mutating func set(_ key: String, _ value: String?) { raw[key] = value.map(PlannerJSON.string) ?? .null }
    mutating func set(_ key: String, _ value: Double?) { raw[key] = value.map(PlannerJSON.number) ?? .null }
    mutating func set(_ key: String, _ value: Int?) { raw[key] = value.map { .number(Double($0)) } ?? .null }
    mutating func set(_ key: String, _ value: Bool?) { raw[key] = value.map(PlannerJSON.bool) ?? .null }

    func records<T: PlannerRecordInit>(_ key: String) -> [T]? {
        guard let items = raw[key]?.arrayValue else { return nil }
        return items.compactMap { $0.objectValue.map(T.init(raw:)) }
    }

    mutating func setRecords<T: PlannerRecord>(_ key: String, _ items: [T]?) {
        raw[key] = items.map { .array($0.map { .object($0.raw) }) } ?? .null
    }

    func stringMap(_ key: String) -> [String: String]? {
        guard let object = raw[key]?.objectValue else { return nil }
        return object.compactMapValues(\.stringValue)
    }

    func stringList(_ key: String) -> [String]? {
        raw[key]?.arrayValue?.compactMap(\.stringValue)
    }
}

nonisolated protocol PlannerRecordInit: PlannerRecord {
    init(raw: [String: PlannerJSON])
}

nonisolated private func decodeObject(_ decoder: Decoder) throws -> [String: PlannerJSON] {
    let value = try decoder.singleValueContainer().decode(PlannerJSON.self)
    guard case .object(let object) = value else {
        throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Se esperaba un objeto"))
    }
    return object
}

nonisolated private func encodeObject(_ raw: [String: PlannerJSON], _ encoder: Encoder) throws {
    var container = encoder.singleValueContainer()
    try container.encode(PlannerJSON.object(raw))
}

// MARK: Lista

/// Página del historial (GET /api/planner/sessions → {sessions, nextCursor}).
struct MeetingsPage: Decodable, Hashable {
    var sessions: [Meeting]
    var nextCursor: String?

    init(sessions: [Meeting], nextCursor: String? = nil) {
        self.sessions = sessions
        self.nextCursor = nextCursor
    }

    init(from decoder: Decoder) throws {
        enum Keys: String, CodingKey { case sessions, nextCursor }
        let c = try decoder.container(keyedBy: Keys.self)
        guard let list = try? c.decode(Lossy<Meeting>.self, forKey: .sessions) else {
            throw BardoError.server(status: 200, code: "invalid_response", message: "No se recibió el historial de reuniones.")
        }
        sessions = list.items
        nextCursor = (try? c.decodeIfPresent(String.self, forKey: .nextCursor)) ?? nil
    }
}

/// Compatibilidad: la primera página como lista.
struct MeetingsResponse: Decodable {
    let sessions: [Meeting]

    init(sessions: [Meeting]) { self.sessions = sessions }

    init(from decoder: Decoder) throws {
        sessions = try MeetingsPage(from: decoder).sessions
    }
}

/// POST devuelve {...session, session}; PATCH, {session}; GET, la reunión plana.
struct MeetingEnvelope: Decodable {
    let meeting: Meeting

    init(from decoder: Decoder) throws {
        let raw = try decodeObject(decoder)
        if let inner = raw["session"]?.objectValue, inner["id"]?.stringValue != nil {
            meeting = Meeting(raw: inner)
        } else if raw["id"]?.stringValue != nil {
            meeting = Meeting(raw: raw)
        } else {
            throw BardoError.unexpected
        }
    }
}

// MARK: Reunión

/// Reunión (PlannerSession, src/db.js): encabezado y agenda.
nonisolated struct Meeting: Codable, Identifiable, PlannerRecordInit {
    var raw: [String: PlannerJSON]

    init(raw: [String: PlannerJSON]) { self.raw = raw }

    init(
        id: String,
        title: String?,
        date: String?,
        startTime: String?,
        timeZone: String?,
        scheduledAt: String?,
        targetDuration: Double?,
        status: String?,
        hostName: String? = nil,
        description: String? = nil,
        mentions: String? = nil,
        blocks: [MeetingBlock]? = nil
    ) {
        raw = ["id": .string(id)]
        if let title { raw["title"] = .string(title) }
        if let date { raw["date"] = .string(date) }
        if let startTime { raw["startTime"] = .string(startTime) }
        raw["timeZone"] = timeZone.map(PlannerJSON.string) ?? .null
        raw["scheduledAt"] = scheduledAt.map(PlannerJSON.string) ?? .null
        if let targetDuration { raw["targetDuration"] = .number(targetDuration) }
        if let status { raw["status"] = .string(status) }
        if let hostName { raw["hostName"] = .string(hostName) }
        if let description { raw["description"] = .string(description) }
        if let mentions { raw["mentions"] = .string(mentions) }
        if let blocks { setRecords("blocks", blocks) }
    }

    init(from decoder: Decoder) throws {
        let object = try decodeObject(decoder)
        guard let id = object["id"]?.stringValue, !id.isEmpty else {
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Reunión sin id"))
        }
        raw = object
        raw["id"] = .string(id)
    }

    func encode(to encoder: Encoder) throws { try encodeObject(raw, encoder) }

    var id: String {
        get { string("id") ?? "" }
        set { raw["id"] = .string(newValue) }
    }
    var guildId: String? { string("guildId") }
    var channelId: String? { string("channelId") }
    var title: String? {
        get { string("title") }
        set { set("title", newValue) }
    }
    /// "YYYY-MM-DD" en la zona de la reunión.
    var date: String? {
        get { string("date") }
        set { set("date", newValue) }
    }
    /// "HH:MM" en la zona de la reunión.
    var startTime: String? {
        get { string("startTime") }
        set { set("startTime", newValue) }
    }
    var timeZone: String? {
        get { string("timeZone").flatMap { $0.isEmpty ? nil : $0 } }
        set { set("timeZone", newValue) }
    }
    /// Instante ISO (UTC) que corresponde a fecha, hora y zona.
    var scheduledAt: String? {
        get { string("scheduledAt").flatMap { $0.isEmpty ? nil : $0 } }
        set { set("scheduledAt", newValue) }
    }
    /// Si la fila trae la clave `scheduledAt` (aunque sea null): filas reales.
    var hasScheduledAtKey: Bool { has("scheduledAt") }
    /// Minutos reservados (1 a 1440 en el servidor).
    var targetDuration: Double? {
        get { double("targetDuration") }
        set { set("targetDuration", newValue) }
    }
    /// scheduled | live | completed | archived (in_progress / finished: alias antiguos).
    var status: String? {
        get { string("status") }
        set { set("status", newValue) }
    }
    var hostId: String? { string("hostId") }
    /// Quién facilita: nombres separados por coma. La web lo llama `host`.
    var hostName: String? {
        get { string("hostName") ?? string("host") }
        set {
            set("hostName", newValue)
            if has("host") { set("host", newValue) }
        }
    }
    var description: String? {
        get { string("description") }
        set { set("description", newValue) }
    }
    /// «@Ana @Diseño & SD»: participantes y roles.
    var mentions: String? {
        get { string("mentions") }
        set { set("mentions", newValue) }
    }
    var blocks: [MeetingBlock]? {
        get {
            guard let items = raw["blocks"]?.arrayValue else { return nil }
            var result: [MeetingBlock] = []
            for (index, item) in items.enumerated() {
                guard let object = item.objectValue else { continue }
                var block = MeetingBlock(raw: object)
                if block.string("id")?.isEmpty ?? true { block.id = "b-legacy-\(index + 1)" }
                result.append(block)
            }
            return result
        }
        set { setRecords("blocks", newValue) }
    }
    var createdAt: String? { string("createdAt") }
    var createdBy: String? { string("createdBy") }
    var updatedAt: String? {
        get { string("updatedAt") }
        set { set("updatedAt", newValue) }
    }
    var updatedBy: String? { string("updatedBy") }

    /// Mismas etiquetas que la web (copy-tokens.js).
    var statusLabel: String {
        if isLive { return "En curso" }
        if isClosed { return status == "archived" ? "Archivada" : "Terminada" }
        return "Programada"
    }

    /// Participantes sin «@», como los muestra la web (PlannerSessionHeader.jsx).
    var participants: [String] {
        PlannerPeople.mentions(mentions).map { $0.hasPrefix("@") ? String($0.dropFirst()) : $0 }
    }

    /// Facilitadores (separados por coma, sin «@»).
    var hosts: [String] { PlannerPeople.split(hostName) }

    /// Tiempo planificado: el mayor entre lo reservado y la suma de los bloques
    /// (con 30 min por bloque y 10 por descanso cuando falta la duración).
    var plannedMinutes: Int {
        TimeEngine.plannedSchedule(TimeEngine.computePlannerTimes(self)).plannedMinutes
    }

    var isLive: Bool { status == "live" || status == "in_progress" }
    var isClosed: Bool { ["finished", "completed", "archived"].contains(status ?? "") }
    var isArchived: Bool { status == "archived" }
    var displayTitle: String { (title?.isEmpty == false ? title : nil) ?? "Reunión sin título" }
}

// MARK: Agenda

/// Bloque de la agenda (o «Descanso»).
nonisolated struct MeetingBlock: Codable, Identifiable, PlannerRecordInit {
    var raw: [String: PlannerJSON]

    init(raw: [String: PlannerJSON]) { self.raw = raw }

    init(
        id: String,
        type: String? = nil,
        isBreak: Bool? = nil,
        title: String? = nil,
        durationMinutes: Int? = nil,
        leader: String? = nil,
        participants: String? = nil,
        introDesc: String? = nil,
        subpoints: [MeetingPoint]? = nil,
        decisions: [MeetingDecision]? = nil
    ) {
        raw = ["id": .string(id)]
        if let type { raw["type"] = .string(type) }
        if let isBreak { raw["isBreak"] = .bool(isBreak) }
        if let title { raw["title"] = .string(title) }
        if let durationMinutes { raw["durationMinutes"] = .number(Double(durationMinutes)) }
        if let leader { raw["leader"] = .string(leader) }
        if let participants { raw["participants"] = .string(participants) }
        if let introDesc { raw["introDesc"] = .string(introDesc) }
        if let subpoints { setRecords("subpoints", subpoints) }
        if let decisions { setRecords("decisions", decisions) }
    }

    init(from decoder: Decoder) throws { raw = try decodeObject(decoder) }
    func encode(to encoder: Encoder) throws { try encodeObject(raw, encoder) }

    var id: String {
        get { string("id") ?? "" }
        set { raw["id"] = .string(newValue) }
    }
    /// block | break
    var type: String? {
        get { string("type") }
        set { set("type", newValue) }
    }
    var isBreak: Bool? {
        get { bool("isBreak") }
        set { set("isBreak", newValue) }
    }
    var title: String? {
        get { string("title") }
        set { set("title", newValue) }
    }
    var durationMinutes: Int? {
        get { int("durationMinutes") }
        set { set("durationMinutes", newValue) }
    }
    /// Duración antigua («Otra…» de versiones previas); la web la usa si falta `durationMinutes`.
    var manualDuration: PlannerJSON? { raw["manualDuration"] }
    /// «Facilita» (una persona).
    var leader: String? {
        get { string("leader") }
        set { set("leader", newValue) }
    }
    /// «Participan»: nombres separados por coma.
    var participants: String? {
        get { string("participants") }
        set { set("participants", newValue) }
    }
    var introDesc: String? {
        get { string("introDesc") }
        set { set("introDesc", newValue) }
    }
    var subpoints: [MeetingPoint]? {
        get {
            guard let items = raw["subpoints"]?.arrayValue else { return nil }
            var result: [MeetingPoint] = []
            for (index, item) in items.enumerated() {
                guard let object = item.objectValue else { continue }
                var point = MeetingPoint(raw: object)
                if point.string("id")?.isEmpty ?? true { point.id = "\(id)-p-legacy-\(index + 1)" }
                result.append(point)
            }
            return result
        }
        set { setRecords("subpoints", newValue) }
    }
    var decisions: [MeetingDecision]? {
        get {
            raw["decisions"]?.arrayValue?.compactMap { item in
                item.objectValue.map { MeetingDecision(raw: $0, fallbackBlockID: id) }
            }
        }
        set { setRecords("decisions", newValue) }
    }

    /// Descanso como lo decide la web (time-engine.js, isBreakBlock).
    var isPause: Bool { TimeEngine.isBreakBlock(self) }
    var displayTitle: String {
        if isPause { return plannerNonEmpty(title) ?? "Descanso" }
        return plannerNonEmpty(title) ?? "Bloque sin título"
    }
}

/// Tema de un bloque.
nonisolated struct MeetingPoint: Codable, Identifiable, PlannerRecordInit {
    var raw: [String: PlannerJSON]

    init(raw: [String: PlannerJSON]) { self.raw = raw }

    init(id: String, title: String? = nil, presenter: String? = nil, description: String? = nil, status: String? = nil) {
        raw = ["id": .string(id)]
        if let title { raw["title"] = .string(title) }
        if let presenter { raw["presenter"] = .string(presenter) }
        if let description { raw["description"] = .string(description) }
        if let status { raw["status"] = .string(status) }
    }

    init(from decoder: Decoder) throws { raw = try decodeObject(decoder) }
    func encode(to encoder: Encoder) throws { try encodeObject(raw, encoder) }

    var id: String {
        get { string("id") ?? "" }
        set { raw["id"] = .string(newValue) }
    }
    var title: String? {
        get { string("title") }
        set { set("title", newValue) }
    }
    /// Responsables, separados por coma.
    var presenter: String? {
        get { string("presenter") }
        set { set("presenter", newValue) }
    }
    var description: String? {
        get { string("description") ?? string("desc") }
        set { set("description", newValue) }
    }
    /// pending | done | skipped (el estado en vivo manda).
    var status: String? {
        get { string("status") }
        set { set("status", newValue) }
    }

    var displayTitle: String { (title?.isEmpty == false ? title : nil) ?? "(Tema sin título)" }
}

/// Acuerdo tomado en la reunión.
nonisolated struct MeetingDecision: Codable, Identifiable, PlannerRecordInit {
    var raw: [String: PlannerJSON]
    /// Bloque donde está guardado, para el id de los acuerdos antiguos sin id.
    private var fallbackBlockID: String?

    init(raw: [String: PlannerJSON]) { self.raw = raw }

    init(raw: [String: PlannerJSON], fallbackBlockID: String?) {
        self.raw = raw
        self.fallbackBlockID = fallbackBlockID
    }

    init(
        id: String,
        content: String,
        owner: String? = nil,
        ownerId: String? = nil,
        blockId: String? = nil,
        pointId: String? = nil,
        triage: String? = nil
    ) {
        raw = ["id": .string(id), "content": .string(content)]
        if let owner { raw["owner"] = .string(owner) }
        if let ownerId { raw["ownerId"] = .string(ownerId) }
        if let blockId { raw["blockId"] = .string(blockId) }
        if let pointId { raw["pointId"] = .string(pointId) }
        if let triage { raw["triage"] = .string(triage) }
    }

    init(from decoder: Decoder) throws { raw = try decodeObject(decoder) }
    func encode(to encoder: Encoder) throws { try encodeObject(raw, encoder) }

    static func == (lhs: MeetingDecision, rhs: MeetingDecision) -> Bool { lhs.raw == rhs.raw }
    func hash(into hasher: inout Hasher) { hasher.combine(raw) }

    /// Id guardado, o el mismo que usa la web para los antiguos: «bloque|texto».
    var id: String {
        storedID ?? "\(blockId ?? fallbackBlockID ?? "")|\(content)"
    }
    var storedID: String? { string("id").flatMap { $0.isEmpty ? nil : $0 } }
    var content: String {
        get { string("content") ?? "" }
        set { raw["content"] = .string(newValue) }
    }
    /// Nombre sin «@».
    var owner: String? {
        get { string("owner") }
        set { set("owner", newValue) }
    }
    /// Id numérico de Discord, o nil.
    var ownerId: String? {
        get { string("ownerId") }
        set { set("ownerId", newValue) }
    }
    var blockId: String? {
        get { string("blockId") }
        set { set("blockId", newValue) }
    }
    var pointId: String? {
        get { string("pointId") }
        set { set("pointId", newValue) }
    }
    var sessionId: String? {
        get { string("sessionId") }
        set { set("sessionId", newValue) }
    }
    /// Milisegundos epoch.
    var timestamp: Double? {
        get { double("timestamp") }
        set { set("timestamp", newValue) }
    }
    /// task | dm | discarded | nil
    var triage: String? {
        get { string("triage") }
        set { set("triage", newValue) }
    }

    /// Igual que la web: «En Tareas», «Enviado por MD», «Descartado».
    var triageLabel: String? {
        switch triage {
        case "task": "En Tareas"
        case "dm": "Enviado por MD"
        case "discarded": "Descartado"
        default: nil
        }
    }
}

/// Grabación de la reunión (los metadatos; el audio vive en el dispositivo que grabó).
nonisolated struct MeetingRecording: Codable, Identifiable, PlannerRecordInit {
    var raw: [String: PlannerJSON]

    init(raw: [String: PlannerJSON]) { self.raw = raw }

    init(
        id: String,
        name: String? = nil,
        durationMs: Double? = nil,
        sourcesLabel: String? = nil,
        pointTitle: String? = nil,
        blockTitle: String? = nil
    ) {
        raw = ["id": .string(id)]
        if let name { raw["name"] = .string(name) }
        if let durationMs { raw["durationMs"] = .number(durationMs) }
        if let sourcesLabel { raw["sourcesLabel"] = .string(sourcesLabel) }
        if let pointTitle { raw["pointTitle"] = .string(pointTitle) }
        if let blockTitle { raw["blockTitle"] = .string(blockTitle) }
    }

    init(from decoder: Decoder) throws { raw = try decodeObject(decoder) }
    func encode(to encoder: Encoder) throws { try encodeObject(raw, encoder) }

    var id: String {
        get { string("id") ?? "" }
        set { raw["id"] = .string(newValue) }
    }
    var name: String? {
        get { string("name") }
        set { set("name", newValue) }
    }
    var durationMs: Double? { double("durationMs") }
    var sourcesLabel: String? { string("sourcesLabel") }
    var pointTitle: String? { string("pointTitle") }
    var blockTitle: String? { string("blockTitle") }
    var blockId: String? { string("blockId") }
    var pointId: String? { string("pointId") }
    var sessionId: String? { string("sessionId") }
    /// indexeddb (web), ios (este iPhone) u otro almacenamiento local; el audio no está en el servidor.
    var binaryStorage: String? { string("binaryStorage") }
    var status: String? { string("status") }
    var persistenceError: String? { string("persistenceError") }
    var mimeType: String? { string("mimeType") }
    var fileSize: Double? { double("fileSize") }
    var segmentsCount: Int? { int("segmentsCount") }
    /// Milisegundos epoch.
    var startedAt: Double? { double("startedAt") }
    var endedAt: Double? { double("endedAt") }
    var createdAt: Double? { double("createdAt") }

    /// Nombre visible: el guardado, o el tema, o el bloque.
    var displayName: String {
        plannerNonEmpty(name) ?? plannerNonEmpty(pointTitle) ?? plannerNonEmpty(blockTitle) ?? "Grabación"
    }

    /// Grabada en un iPhone o iPad con Bardo (el audio vive en ese dispositivo).
    var isFromIOS: Bool { binaryStorage == MeetingRecording.iosStorage }

    /// Valor de `binaryStorage` de las grabaciones hechas en iOS.
    static let iosStorage = "ios"
    /// Lo que la web muestra en otros dispositivos (recording-storage.js usa `persistenceError`).
    static let iosPersistenceNote = "El audio de esta grabación quedó en el iPhone que la grabó."
}

// MARK: Acuerdos por MD

/// Un acuerdo y a quién enviarlo (POST /api/planner/sessions/:id/agreements/dm).
nonisolated struct AgreementDMItem: Codable, Hashable, Sendable {
    var agreementId: String
    var assigneeId: String
}

/// Resultado por acuerdo y persona. `code`: already_sent, delivery_pending,
/// rate_limited, opted_out, no_access, dm_closed, not_saved…
nonisolated struct AgreementDMItemResult: Codable, Hashable, Sendable {
    var assigneeId: String
    var agreementId: String
    var ok: Bool
    var code: String?

    init(assigneeId: String, agreementId: String, ok: Bool, code: String? = nil) {
        self.assigneeId = assigneeId
        self.agreementId = agreementId
        self.ok = ok
        self.code = code
    }

    init(from decoder: Decoder) throws {
        enum Keys: String, CodingKey { case assigneeId, agreementId, ok, code }
        let c = try decoder.container(keyedBy: Keys.self)
        assigneeId = (try? c.decode(String.self, forKey: .assigneeId)) ?? ""
        agreementId = (try? c.decode(String.self, forKey: .agreementId)) ?? ""
        ok = (try? c.decode(Bool.self, forKey: .ok)) ?? false
        code = try? c.decodeIfPresent(String.self, forKey: .code)
    }
}

// MARK: Estado en vivo

/// Estado en vivo de una reunión (GET /api/planner/sessions/:id/live → {liveState}).
/// El servidor lo guarda tal cual y POST /live lo reemplaza entero: todos los
/// campos de la web (session-runner.js, DEFAULT_LIVE_SESSION) se conservan.
/// Todos los instantes, salvo `updatedAt` (ISO), son milisegundos epoch.
nonisolated struct MeetingLiveState: Codable, PlannerRecordInit {
    var raw: [String: PlannerJSON]

    init(raw: [String: PlannerJSON]) { self.raw = raw }

    init(
        status: String? = nil,
        sessionStartedAt: Double? = nil,
        sessionEndedAt: Double? = nil,
        liveActiveBlockId: String? = nil,
        liveActivePointId: String? = nil,
        pointStatuses: [String: String]? = nil,
        decisions: [MeetingDecision]? = nil,
        recordings: [MeetingRecording]? = nil
    ) {
        raw = [:]
        if let status { raw["status"] = .string(status) }
        if let sessionStartedAt { raw["sessionStartedAt"] = .number(sessionStartedAt) }
        if let sessionEndedAt { raw["sessionEndedAt"] = .number(sessionEndedAt) }
        if let liveActiveBlockId { raw["liveActiveBlockId"] = .string(liveActiveBlockId) }
        if let liveActivePointId { raw["liveActivePointId"] = .string(liveActivePointId) }
        if let pointStatuses { raw["pointStatuses"] = .object(pointStatuses.mapValues(PlannerJSON.string)) }
        if let decisions { setRecords("decisions", decisions) }
        if let recordings { setRecords("recordings", recordings) }
    }

    init(from decoder: Decoder) throws { raw = try decodeObject(decoder) }
    func encode(to encoder: Encoder) throws { try encodeObject(raw, encoder) }

    // Identidad y tiempos
    var sessionId: String? {
        get { string("sessionId") }
        set { set("sessionId", newValue) }
    }
    var plannerSessionId: String? {
        get { string("plannerSessionId") }
        set { set("plannerSessionId", newValue) }
    }
    /// ISO de la última modificación: sirve para conciliar con el servidor.
    var updatedAt: String? {
        get { string("updatedAt") }
        set { set("updatedAt", newValue) }
    }
    /// idle | running | paused | completed | interrupted
    var status: String? {
        get { string("status") }
        set { set("status", newValue) }
    }
    var scheduledStartAt: PlannerJSON? {
        get { raw["scheduledStartAt"] }
        set { raw["scheduledStartAt"] = newValue ?? .null }
    }
    var sessionStartedAt: Double? {
        get { double("sessionStartedAt") }
        set { set("sessionStartedAt", newValue) }
    }
    var sessionEndedAt: Double? {
        get { double("sessionEndedAt") }
        set { set("sessionEndedAt", newValue) }
    }

    // Posición
    var liveActiveBlockId: String? {
        get { string("liveActiveBlockId") }
        set { set("liveActiveBlockId", newValue) }
    }
    var liveActivePointId: String? {
        get { string("liveActivePointId") }
        set { set("liveActivePointId", newValue) }
    }
    var activeBlockStartedAt: Double? {
        get { double("activeBlockStartedAt") }
        set { set("activeBlockStartedAt", newValue) }
    }
    var activePointStartedAt: Double? {
        get { double("activePointStartedAt") }
        set { set("activePointStartedAt", newValue) }
    }

    // Pausas
    var pausedAt: Double? {
        get { double("pausedAt") }
        set { set("pausedAt", newValue) }
    }
    var accumulatedPausedMs: Double {
        get { double("accumulatedPausedMs") ?? 0 }
        set { set("accumulatedPausedMs", newValue) }
    }
    var activeBlockAccumulatedPausedMs: Double {
        get { double("activeBlockAccumulatedPausedMs") ?? 0 }
        set { set("activeBlockAccumulatedPausedMs", newValue) }
    }
    var activePointAccumulatedPausedMs: Double {
        get { double("activePointAccumulatedPausedMs") ?? 0 }
        set { set("activePointAccumulatedPausedMs", newValue) }
    }

    // Avance
    var completedBlockIds: [String] {
        get { stringList("completedBlockIds") ?? [] }
        set { raw["completedBlockIds"] = .array(newValue.map(PlannerJSON.string)) }
    }
    var skippedBlockIds: [String] {
        get { stringList("skippedBlockIds") ?? [] }
        set { raw["skippedBlockIds"] = .array(newValue.map(PlannerJSON.string)) }
    }
    /// id del tema → pending | done | skipped («active» se deriva, no se guarda).
    var pointStatuses: [String: String]? {
        get { stringMap("pointStatuses") }
        set { raw["pointStatuses"] = newValue.map { .object($0.mapValues(PlannerJSON.string)) } ?? .null }
    }
    /// Minutos sumados por bloque y si sigue sin límite.
    var blockExtensions: [String: BlockExtension] {
        get {
            (raw["blockExtensions"]?.objectValue ?? [:]).compactMapValues { value in
                value.objectValue.map { BlockExtension(raw: $0) }
            }
        }
        set { raw["blockExtensions"] = .object(newValue.mapValues { .object($0.raw) }) }
    }
    /// «point:<id>» | «block:<id>» → true.
    var recordingPromptsDismissed: [String: Bool] {
        get { (raw["recordingPromptsDismissed"]?.objectValue ?? [:]).compactMapValues(\.boolValue) }
        set { raw["recordingPromptsDismissed"] = .object(newValue.mapValues(PlannerJSON.bool)) }
    }

    // Contenido
    var recordings: [MeetingRecording]? {
        get { records("recordings") }
        set { setRecords("recordings", newValue) }
    }
    var decisions: [MeetingDecision]? {
        get { records("decisions") }
        set { setRecords("decisions", newValue) }
    }
    /// Tareas creadas durante la reunión (formato de la web, se conservan tal cual).
    var tasks: [PlannerJSON] {
        get { raw["tasks"]?.arrayValue ?? [] }
        set { raw["tasks"] = .array(newValue) }
    }

    /// Mismas etiquetas que la web (session-runner.js, copy-tokens.js).
    var statusLabel: String { PlannerCopy.liveStatusLabel(status) }
    var startedDate: Date? { sessionStartedAt.map { Date(timeIntervalSince1970: $0 / 1000) } }
    var endedDate: Date? { sessionEndedAt.map { Date(timeIntervalSince1970: $0 / 1000) } }
    var isActive: Bool { status == "running" || status == "paused" }
}

/// Extensión de un bloque en vivo (+5 min, sin límite).
nonisolated struct BlockExtension: Codable, PlannerRecordInit {
    var raw: [String: PlannerJSON]

    init(raw: [String: PlannerJSON]) { self.raw = raw }

    init(extensionMinutes: Double, isUnlimited: Bool) {
        raw = ["extensionMinutes": .number(extensionMinutes), "isUnlimited": .bool(isUnlimited)]
    }

    init(from decoder: Decoder) throws { raw = try decodeObject(decoder) }
    func encode(to encoder: Encoder) throws { try encodeObject(raw, encoder) }

    var extensionMinutes: Double {
        get { double("extensionMinutes") ?? 0 }
        set { set("extensionMinutes", newValue) }
    }
    var isUnlimited: Bool {
        get { bool("isUnlimited") ?? false }
        set { set("isUnlimited", newValue) }
    }
}

// MARK: Personas en los campos de texto

/// Cómo guarda la web a las personas: `host`, `leader`, `participants` y
/// `presenter` son nombres separados por coma (sin «@»); `mentions` son
/// etiquetas «@nombre» separadas por espacio.
nonisolated enum PlannerPeople {
    /// Nombres separados por coma, sin «@» (PlannerMemberPicker.jsx, splitPeople).
    static func split(_ value: String?) -> [String] {
        (value ?? "").split(separator: ",").map {
            var name = $0.trimmingCharacters(in: .whitespacesAndNewlines)
            if name.hasPrefix("@") { name.removeFirst() }
            return name
        }.filter { !$0.isEmpty }
    }

    static func join(_ names: [String]) -> String {
        names.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }.joined(separator: ", ")
    }

    /// Etiquetas «@…» de `mentions` como la web (/@[^@\n\r\t,]+/g); sin «@»,
    /// se separa por espacios.
    static func mentions(_ value: String?) -> [String] {
        let text = value ?? ""
        guard !text.isEmpty else { return [] }
        var tags: [String] = []
        var current: String?
        for character in text {
            if character == "@" {
                if let tag = current?.trimmingCharacters(in: .whitespaces), tag.count > 1 { tags.append(tag) }
                current = "@"
            } else if character == "\n" || character == "\r" || character == "\t" || character == "," {
                if let tag = current?.trimmingCharacters(in: .whitespaces), tag.count > 1 { tags.append(tag) }
                current = nil
            } else if current != nil {
                current?.append(character)
            }
        }
        if let tag = current?.trimmingCharacters(in: .whitespaces), tag.count > 1 { tags.append(tag) }
        if !tags.isEmpty { return tags }
        return text.split(whereSeparator: \.isWhitespace).map(String.init)
    }

    /// «@Ana @Diseño & SD».
    static func joinMentions(_ tags: [String]) -> String {
        tags.map { tag in
            let clean = tag.trimmingCharacters(in: .whitespaces)
            return clean.hasPrefix("@") ? clean : "@\(clean)"
        }.filter { $0.count > 1 }.joined(separator: " ")
    }
}

/// Texto sin espacios a los lados, o nil si queda vacío.
nonisolated func plannerNonEmpty(_ text: String?) -> String? {
    guard let trimmed = text?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else { return nil }
    return trimmed
}

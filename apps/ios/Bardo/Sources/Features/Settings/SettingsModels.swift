import Foundation

// Ajustes en tres niveles, como el Worker (src/settings-api.js, settings-db.js):
// - Personal: de cada persona (tema y mensajes directos).
// - Espacio: del canal (nombre, zona horaria, avisos). Quien gestiona el canal.
// - Servidor: valores para los canales sin ajuste propio. Quien administra el servidor.
// En los niveles de canal y servidor, null significa «hereda del nivel de arriba».

/// Tema de la persona. Se guarda en su cuenta y en el dispositivo.
enum ThemePreference: String, CaseIterable, Identifiable, Codable, Sendable {
    case light, dark, system

    var id: String { rawValue }

    /// Como la web (discord-theme.js, DEFAULT_THEME): oscuro salvo que la
    /// persona elija otro. Solo «Como el sistema» sigue al iPhone.
    static let fallback: ThemePreference = .dark

    var label: String {
        switch self {
        case .light: "Claro"
        case .dark: "Oscuro"
        case .system: "Como el sistema"
        }
    }

    /// Texto corto del selector de Ajustes (la web dice «Sistema»).
    var shortLabel: String {
        switch self {
        case .light: "Claro"
        case .dark: "Oscuro"
        case .system: "Sistema"
        }
    }

    var symbol: String {
        switch self {
        case .light: "sun.max"
        case .dark: "moon"
        case .system: "circle.lefthalf.filled"
        }
    }

    /// nil sigue al sistema.
    var colorSchemeValue: String? {
        switch self {
        case .light: "light"
        case .dark: "dark"
        case .system: nil
        }
    }

    /// Acepta solo los valores que conoce el servidor (USER_THEMES).
    init?(serverValue: String?) {
        guard let value = serverValue?.trimmingCharacters(in: .whitespaces).lowercased(),
              let theme = ThemePreference(rawValue: value) else { return nil }
        self = theme
    }
}

/// De dónde sale un valor efectivo.
enum SettingsSource: String, Sendable {
    case space, server, `default`

    /// Mismos textos que la web (SOURCE_TEXT).
    var text: String {
        switch self {
        case .space: "Elegido para este canal"
        case .server: "Igual que el servidor"
        case .default: "Valor de Bardo"
        }
    }
}

struct PersonalSettings: Decodable, Hashable, Sendable {
    var taskDmNotices: Bool = true
    var theme: ThemePreference? = nil

    init(taskDmNotices: Bool = true, theme: ThemePreference? = nil) {
        self.taskDmNotices = taskDmNotices
        self.theme = theme
    }

    enum CodingKeys: String, CodingKey { case taskDmNotices, theme }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        // El servidor manda true cuando no hay fila: un null también es «sí».
        taskDmNotices = (try? c.decodeIfPresent(Bool.self, forKey: .taskDmNotices)) ?? true
        theme = ThemePreference(serverValue: try? c.decodeIfPresent(String.self, forKey: .theme))
    }
}

struct SpaceSettings: Decodable, Hashable, Sendable {
    var timeZone: String? = nil
    var taskChannelNotices: Bool? = nil
    var taskDmNotices: Bool? = nil
    var name: String? = nil

    enum CodingKeys: String, CodingKey { case timeZone, taskChannelNotices, taskDmNotices, name }

    init(timeZone: String? = nil, taskChannelNotices: Bool? = nil, taskDmNotices: Bool? = nil, name: String? = nil) {
        self.timeZone = timeZone
        self.taskChannelNotices = taskChannelNotices
        self.taskDmNotices = taskDmNotices
        self.name = name
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        timeZone = SettingsDecoding.text(c, .timeZone)
        taskChannelNotices = try? c.decodeIfPresent(Bool.self, forKey: .taskChannelNotices)
        taskDmNotices = try? c.decodeIfPresent(Bool.self, forKey: .taskDmNotices)
        name = SettingsDecoding.text(c, .name)
    }
}

struct ServerSettings: Decodable, Hashable, Sendable {
    var timeZone: String? = nil
    var timeZoneDetected: Bool = false
    var taskChannelNotices: Bool? = nil
    var taskDmNotices: Bool? = nil

    enum CodingKeys: String, CodingKey { case timeZone, timeZoneDetected, taskChannelNotices, taskDmNotices }

    init(timeZone: String? = nil, timeZoneDetected: Bool = false, taskChannelNotices: Bool? = nil, taskDmNotices: Bool? = nil) {
        self.timeZone = timeZone
        self.timeZoneDetected = timeZoneDetected
        self.taskChannelNotices = taskChannelNotices
        self.taskDmNotices = taskDmNotices
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        timeZone = SettingsDecoding.text(c, .timeZone)
        timeZoneDetected = (try? c.decodeIfPresent(Bool.self, forKey: .timeZoneDetected)) ?? false
        taskChannelNotices = try? c.decodeIfPresent(Bool.self, forKey: .taskChannelNotices)
        taskDmNotices = try? c.decodeIfPresent(Bool.self, forKey: .taskDmNotices)
    }
}

struct SettingsDefaults: Decodable, Hashable, Sendable {
    var timeZone: String = "America/Santiago"
    var taskChannelNotices: Bool = true
    var taskDmNotices: Bool = true

    enum CodingKeys: String, CodingKey { case timeZone, taskChannelNotices, taskDmNotices }

    init(timeZone: String = "America/Santiago", taskChannelNotices: Bool = true, taskDmNotices: Bool = true) {
        self.timeZone = timeZone
        self.taskChannelNotices = taskChannelNotices
        self.taskDmNotices = taskDmNotices
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        timeZone = SettingsDecoding.text(c, .timeZone) ?? "America/Santiago"
        taskChannelNotices = (try? c.decodeIfPresent(Bool.self, forKey: .taskChannelNotices)) ?? true
        taskDmNotices = (try? c.decodeIfPresent(Bool.self, forKey: .taskDmNotices)) ?? true
    }
}

struct EffectiveSettings: Decodable, Hashable, Sendable {
    struct Sources: Decodable, Hashable, Sendable {
        var timeZone: SettingsSource = .default
        var taskChannelNotices: SettingsSource = .default
        var taskDmNotices: SettingsSource = .default

        enum CodingKeys: String, CodingKey { case timeZone, taskChannelNotices, taskDmNotices }

        init(timeZone: SettingsSource = .default, taskChannelNotices: SettingsSource = .default, taskDmNotices: SettingsSource = .default) {
            self.timeZone = timeZone
            self.taskChannelNotices = taskChannelNotices
            self.taskDmNotices = taskDmNotices
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            func source(_ key: CodingKeys) -> SettingsSource {
                SettingsDecoding.text(c, key).flatMap(SettingsSource.init(rawValue:)) ?? .default
            }
            timeZone = source(.timeZone)
            taskChannelNotices = source(.taskChannelNotices)
            taskDmNotices = source(.taskDmNotices)
        }
    }

    var timeZone: String = "America/Santiago"
    var taskChannelNotices: Bool = true
    var taskDmNotices: Bool = true
    var sources = Sources()

    enum CodingKeys: String, CodingKey { case timeZone, taskChannelNotices, taskDmNotices, sources }

    init(timeZone: String = "America/Santiago", taskChannelNotices: Bool = true, taskDmNotices: Bool = true, sources: Sources = Sources()) {
        self.timeZone = timeZone
        self.taskChannelNotices = taskChannelNotices
        self.taskDmNotices = taskDmNotices
        self.sources = sources
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        timeZone = SettingsDecoding.text(c, .timeZone) ?? "America/Santiago"
        taskChannelNotices = (try? c.decodeIfPresent(Bool.self, forKey: .taskChannelNotices)) ?? true
        taskDmNotices = (try? c.decodeIfPresent(Bool.self, forKey: .taskDmNotices)) ?? true
        sources = (try? c.decodeIfPresent(Sources.self, forKey: .sources)) ?? Sources()
    }

    /// Mismo cálculo que el Worker (resolveSettings): canal → servidor → Bardo.
    static func resolve(server: ServerSettings, space: SpaceSettings, defaults: SettingsDefaults) -> EffectiveSettings {
        func pick<T>(_ space: T?, _ server: T?, _ fallback: T) -> (T, SettingsSource) {
            if let space { return (space, .space) }
            if let server { return (server, .server) }
            return (fallback, .default)
        }
        let zone = pick(space.timeZone, server.timeZone, defaults.timeZone)
        let channel = pick(space.taskChannelNotices, server.taskChannelNotices, defaults.taskChannelNotices)
        let dm = pick(space.taskDmNotices, server.taskDmNotices, defaults.taskDmNotices)
        return EffectiveSettings(timeZone: zone.0, taskChannelNotices: channel.0, taskDmNotices: dm.0,
                                 sources: Sources(timeZone: zone.1, taskChannelNotices: channel.1, taskDmNotices: dm.1))
    }
}

struct SettingsPermissions: Decodable, Hashable, Sendable {
    var canEditServer: Bool = false
    var canEditSpace: Bool = false

    enum CodingKeys: String, CodingKey { case canEditServer, canEditSpace }

    init(canEditServer: Bool = false, canEditSpace: Bool = false) {
        self.canEditServer = canEditServer
        self.canEditSpace = canEditSpace
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        canEditServer = (try? c.decodeIfPresent(Bool.self, forKey: .canEditServer)) ?? false
        canEditSpace = (try? c.decodeIfPresent(Bool.self, forKey: .canEditSpace)) ?? false
    }
}

/// Lo que Bardo puede hacer en el canal (settings-api.js, botChecks).
struct BotHealth: Decodable, Hashable, Sendable {
    struct Check: Decodable, Hashable, Identifiable, Sendable {
        var id: String
        var label: String
        /// true funciona, false no funciona, nil depende (informativo).
        var ok: Bool?
        var detail: String?

        enum CodingKeys: String, CodingKey { case id, label, ok, detail }

        init(id: String, label: String, ok: Bool?, detail: String?) {
            self.id = id
            self.label = label
            self.ok = ok
            self.detail = detail
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            label = SettingsDecoding.text(c, .label) ?? id
            ok = try? c.decodeIfPresent(Bool.self, forKey: .ok)
            detail = SettingsDecoding.text(c, .detail)
        }
    }

    var available: Bool = false
    var checks: [Check] = []
    /// Discord no respondió.
    var unavailable: Bool = false

    enum CodingKeys: String, CodingKey { case available, checks, unavailable }

    init(available: Bool = false, checks: [Check] = [], unavailable: Bool = false) {
        self.available = available
        self.checks = checks
        self.unavailable = unavailable
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        available = (try? c.decodeIfPresent(Bool.self, forKey: .available)) ?? false
        checks = (try? c.decodeIfPresent(Lossy<Check>.self, forKey: .checks))?.items ?? []
        unavailable = (try? c.decodeIfPresent(Bool.self, forKey: .unavailable)) ?? false
    }
}

/// GET /api/settings y los PATCH de espacio y servidor: la foto completa.
struct SettingsSnapshot: Decodable, Hashable, Sendable {
    var personal: PersonalSettings
    var space: SpaceSettings
    var server: ServerSettings
    var defaults: SettingsDefaults
    var effective: EffectiveSettings
    var permissions: SettingsPermissions
    var bot: BotHealth?

    enum CodingKeys: String, CodingKey { case personal, space, server, defaults, effective, permissions, bot }

    init(personal: PersonalSettings, space: SpaceSettings, server: ServerSettings, defaults: SettingsDefaults,
         effective: EffectiveSettings, permissions: SettingsPermissions, bot: BotHealth?) {
        self.personal = personal
        self.space = space
        self.server = server
        self.defaults = defaults
        self.effective = effective
        self.permissions = permissions
        self.bot = bot
    }

    /// Como la web (settingsRequest): sin personal, espacio, servidor, efectivos
    /// y permisos, la respuesta no se acepta.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        do {
            personal = try c.decode(PersonalSettings.self, forKey: .personal)
            space = try c.decode(SpaceSettings.self, forKey: .space)
            server = try c.decode(ServerSettings.self, forKey: .server)
            effective = try c.decode(EffectiveSettings.self, forKey: .effective)
            permissions = try c.decode(SettingsPermissions.self, forKey: .permissions)
        } catch {
            throw SettingsDecoding.unconfirmed
        }
        defaults = (try? c.decodeIfPresent(SettingsDefaults.self, forKey: .defaults)) ?? SettingsDefaults()
        bot = try? c.decodeIfPresent(BotHealth.self, forKey: .bot)
    }

    /// Zona del servidor para «Igual que el servidor (…)».
    var serverTimeZone: String { server.timeZone ?? defaults.timeZone }
}

/// GET /api/settings/personal, y PATCH personal: solo el tema devuelve
/// `{personal}`; con `taskDmNotices`, la foto completa.
struct PersonalSettingsResponse: Decodable, Sendable {
    var personal: PersonalSettings
    /// Solo cuando el servidor devolvió todo.
    var snapshot: SettingsSnapshot?

    enum CodingKeys: String, CodingKey { case personal, space }

    init(personal: PersonalSettings, snapshot: SettingsSnapshot? = nil) {
        self.personal = personal
        self.snapshot = snapshot
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let personal = try? c.decode(PersonalSettings.self, forKey: .personal) else {
            throw SettingsDecoding.unconfirmed
        }
        self.personal = personal
        snapshot = c.contains(.space) ? try? SettingsSnapshot(from: decoder) : nil
    }
}

struct DetectedTimeZoneResponse: Decodable, Sendable {
    var saved: Bool

    enum CodingKeys: String, CodingKey { case saved }

    init(saved: Bool) { self.saved = saved }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        saved = (try? c.decodeIfPresent(Bool.self, forKey: .saved)) ?? false
    }
}

enum SettingsDecoding {
    /// La respuesta llegó, pero sin lo que hace falta para mostrar los ajustes.
    static let unconfirmed = BardoError.server(
        status: 502, code: "settings_unconfirmed",
        message: "Bardo no pudo confirmar los ajustes. Vuelve a intentarlo."
    )

    static func text<K: CodingKey>(_ c: KeyedDecodingContainer<K>, _ key: K) -> String? {
        guard let value = try? c.decodeIfPresent(String.self, forKey: key) else { return nil }
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}

// MARK: Cambios

/// Campos de un PATCH de ajustes. Los niveles de canal y servidor aceptan
/// null («heredar»), así que cada campo se codifica tal cual, null incluido.
struct SettingsPatch: Encodable, Hashable, Sendable {
    enum Value: Hashable, Sendable {
        case string(String)
        case bool(Bool)
        case null
    }

    private(set) var fields: [String: Value] = [:]

    init() {}

    static func timeZone(_ value: String?) -> SettingsPatch { SettingsPatch().setting("timeZone", value.map(Value.string) ?? .null) }
    static func name(_ value: String) -> SettingsPatch { SettingsPatch().setting("name", .string(value)) }
    static func taskChannelNotices(_ value: Bool?) -> SettingsPatch { SettingsPatch().setting("taskChannelNotices", value.map(Value.bool) ?? .null) }
    static func taskDmNotices(_ value: Bool?) -> SettingsPatch { SettingsPatch().setting("taskDmNotices", value.map(Value.bool) ?? .null) }
    static func theme(_ value: ThemePreference) -> SettingsPatch { SettingsPatch().setting("theme", .string(value.rawValue)) }

    func setting(_ key: String, _ value: Value) -> SettingsPatch {
        var copy = self
        copy.fields[key] = value
        return copy
    }

    /// El PATCH personal sin `taskDmNotices` devuelve solo `{personal}`.
    var isThemeOnly: Bool { fields["taskDmNotices"] == nil }

    func encode(to encoder: Encoder) throws {
        struct Key: CodingKey {
            var stringValue: String
            var intValue: Int? { nil }
            init(stringValue: String) { self.stringValue = stringValue }
            init?(intValue: Int) { nil }
        }
        var container = encoder.container(keyedBy: Key.self)
        for (key, value) in fields.sorted(by: { $0.key < $1.key }) {
            switch value {
            case .string(let text): try container.encode(text, forKey: Key(stringValue: key))
            case .bool(let flag): try container.encode(flag, forKey: Key(stringValue: key))
            case .null: try container.encodeNil(forKey: Key(stringValue: key))
            }
        }
    }
}

/// Nombre del espacio como lo guarda el Worker: espacios colapsados y sin bordes.
enum WorkspaceIdentity {
    static let maxLength = 60

    static func normalized(_ raw: String) -> String {
        raw.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
    }

    /// Largo como lo cuentan el Worker (`name.length`) y el `maxLength` de la
    /// web: en unidades UTF-16, así un emoji cuenta 2 y no se pasa del límite.
    static func length(_ text: String) -> Int { text.utf16.count }

    /// Recorta a `maxLength` unidades UTF-16 sin partir un carácter.
    static func clamped(_ text: String, to limit: Int = maxLength) -> String {
        guard length(text) > limit else { return text }
        var result = ""
        var used = 0
        for character in text {
            let size = String(character).utf16.count
            guard used + size <= limit else { break }
            result.append(character)
            used += size
        }
        return result
    }

    /// Nombre a mostrar: el propio, o «#canal», o «Bardo».
    static func display(custom: String?, channelName: String?) -> String {
        if let custom, !normalized(custom).isEmpty { return normalized(custom) }
        if let channelName, !channelName.isEmpty { return "#\(channelName)" }
        return "Bardo"
    }

    /// «#canal en Servidor» con nombre propio; sin él, el nombre ya es «#canal» y basta el servidor.
    static func whereLabel(custom: String?, channelName: String?, guildName: String?) -> String? {
        let hasCustom = custom.map { !normalized($0).isEmpty } ?? false
        if hasCustom, let channelName, !channelName.isEmpty {
            return "#\(channelName)" + (guildName.map { " en \($0)" } ?? "")
        }
        return guildName
    }
}

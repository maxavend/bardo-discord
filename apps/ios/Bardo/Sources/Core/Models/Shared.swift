import Foundation

/// Arreglo que descarta los elementos mal formados en vez de fallar entero,
/// como hace la web con los servidores (WebGate.jsx).
struct Lossy<Element: Decodable>: Decodable {
    let items: [Element]

    init(from decoder: Decoder) throws {
        var container = try decoder.unkeyedContainer()
        var items: [Element] = []
        while !container.isAtEnd {
            if let item = try? container.decode(Element.self) {
                items.append(item)
            } else {
                _ = try? container.decode(Discarded.self)
            }
        }
        self.items = items
    }

    private struct Discarded: Decodable {}
}

// MARK: Directorio de servidores y canales (/api/app/channels)

struct Guild: Decodable, Identifiable, Hashable {
    let id: String
    let name: String
    let icon: String?
    /// null en el directorio ligero: hay que pedir el servidor para ver sus canales.
    let channels: [DiscordChannel]?

    enum CodingKeys: String, CodingKey { case id, name, icon, channels }

    init(id: String, name: String, icon: String?, channels: [DiscordChannel]?) {
        self.id = id
        self.name = name
        self.icon = icon
        self.channels = channels
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        icon = try c.decodeIfPresent(String.self, forKey: .icon)
        channels = try c.decodeIfPresent(Lossy<DiscordChannel>.self, forKey: .channels)?.items
    }
}

struct DiscordChannel: Decodable, Identifiable, Hashable {
    let id: String
    let name: String
    let type: Int
    let category: String?

    /// Voz (2) y escenario (13) llevan micrófono; el resto, #.
    var isVoice: Bool { type == 2 || type == 13 }
    var symbol: String { isVoice ? "mic" : "number" }
}

struct ChannelDirectory: Decodable {
    let guilds: [Guild]
    let truncated: Bool
    let partial: Bool

    enum CodingKeys: String, CodingKey { case guilds, truncated, partial }

    init(guilds: [Guild], truncated: Bool = false, partial: Bool = false) {
        self.guilds = guilds
        self.truncated = truncated
        self.partial = partial
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guilds = try c.decode(Lossy<Guild>.self, forKey: .guilds).items
        truncated = (try? c.decode(Bool.self, forKey: .truncated)) ?? false
        partial = (try? c.decode(Bool.self, forKey: .partial)) ?? false
    }
}

/// Resumen de contenido por canal (/api/app/channel-content).
struct ChannelContentSummary: Decodable {
    let guildId: String
    let channels: [ChannelContent]
}

struct ChannelContent: Decodable, Hashable {
    let id: String
    let documents: Int
    let meetings: Int
    let tasks: Int
    /// Milisegundos epoch, no ISO.
    let updatedAt: Double?

    var hasContent: Bool { documents + meetings + tasks > 0 }
    var updatedDate: Date? { updatedAt.map { Date(timeIntervalSince1970: $0 / 1000) } }
}

/// Canal abierto: la app lo identifica con ids y conserva los nombres para mostrarlos.
struct ChannelRef: Codable, Hashable, Identifiable {
    let guildId: String
    let guildName: String
    let guildIcon: String?
    let channelId: String
    let channelName: String

    var id: String { "\(guildId)/\(channelId)" }
}

struct ChannelSessionResponse: Decodable {
    let bardo_token: String
    let expires_at: String
}

// MARK: Contexto del canal (GET /api/discord/channel-context)

/// Contexto del canal abierto (planner-api.js y discord-permissions.js). Todo
/// es opcional y se decodifica con tolerancia: un campo raro no impide abrir
/// el canal. `members` y `roles` sirven para el perfil (avatar del servidor y
/// rol más alto); `timeZoneSource` para detectar la zona del servidor.
struct ChannelContext: Decodable {
    struct Permissions: Decodable, Hashable {
        var canView: Bool?
        var canManage: Bool?
        var isHost: Bool?
        var isOwner: Bool?
    }

    struct Directory: Decodable, Hashable {
        var mode: String?
        var complete: Bool?
    }

    var guildId: String? = nil
    var channelId: String? = nil
    var channelName: String?
    var guildName: String?
    var guildIcon: String?
    /// Nombre propio del espacio (Ajustes · Este canal), o nil.
    var workspaceName: String?
    /// Zona efectiva del canal (canal → servidor → Bardo).
    var timeZone: String?
    /// De dónde sale la zona: «space», «server» o «default».
    var timeZoneSource: String? = nil
    var memberDirectory: Directory? = nil
    /// Ordenados por posición, de mayor a menor.
    var roles: [DiscordRole] = []
    var members: [DiscordMember] = []
    var permissions: Permissions? = nil

    init(guildId: String? = nil, channelId: String? = nil, channelName: String?, guildName: String?, guildIcon: String?,
         workspaceName: String?, timeZone: String?, timeZoneSource: String? = nil,
         memberDirectory: Directory? = nil, roles: [DiscordRole] = [], members: [DiscordMember] = [], permissions: Permissions? = nil) {
        self.guildId = guildId
        self.channelId = channelId
        self.channelName = channelName
        self.guildName = guildName
        self.guildIcon = guildIcon
        self.workspaceName = workspaceName
        self.timeZone = timeZone
        self.timeZoneSource = timeZoneSource
        self.memberDirectory = memberDirectory
        self.roles = roles
        self.members = members
        self.permissions = permissions
    }

    enum CodingKeys: String, CodingKey {
        case guildId, channelId, channelName, guildName, guildIcon, workspaceName, timeZone, timeZoneSource
        case memberDirectory, roles, members, permissions
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func text(_ key: CodingKeys) -> String? {
            guard let value = try? c.decodeIfPresent(String.self, forKey: key) else { return nil }
            return value.isEmpty ? nil : value
        }
        guildId = text(.guildId)
        channelId = text(.channelId)
        channelName = text(.channelName)
        guildName = text(.guildName)
        guildIcon = text(.guildIcon)
        workspaceName = text(.workspaceName)
        timeZone = text(.timeZone)
        timeZoneSource = text(.timeZoneSource)
        memberDirectory = try? c.decodeIfPresent(Directory.self, forKey: .memberDirectory)
        roles = (try? c.decodeIfPresent(Lossy<DiscordRole>.self, forKey: .roles))?.items ?? []
        members = (try? c.decodeIfPresent(Lossy<DiscordMember>.self, forKey: .members))?.items ?? []
        permissions = try? c.decodeIfPresent(Permissions.self, forKey: .permissions)
    }
}

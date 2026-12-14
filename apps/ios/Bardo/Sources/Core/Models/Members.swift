import Foundation

/// Persona de Discord tal como la devuelve el servidor (discord-permissions.js).
struct DiscordMember: Codable, Hashable, Identifiable, Sendable {
    let id: String
    var username: String?
    var globalName: String?
    var tag: String?
    var roles: [String]?
    var avatar: String?

    /// Solo en el dispositivo: invitado sin cuenta de Discord («custom-…»).
    var isGuest: Bool { id.hasPrefix("custom-") }

    var displayName: String {
        for value in [globalName, username, tag.map { String($0.drop(while: { $0 == "@" })) }] {
            if let value, !value.trimmingCharacters(in: .whitespaces).isEmpty { return value }
        }
        return "Persona"
    }
    /// La foto ya viene como URL completa del CDN de Discord.
    var avatarURL: URL? { avatar.flatMap { URL(string: $0) } }
    /// «@Nombre», como la web cuando el servidor no manda `tag`.
    var mention: String { tag ?? "@\(displayName)" }

    /// Id de Discord real (5 a 32 dígitos): Tareas solo acepta a estas personas.
    var hasDiscordID: Bool { id.range(of: "^\\d{5,32}$", options: .regularExpression) != nil }
}

/// Rol de Discord del canal.
struct DiscordRole: Codable, Hashable, Identifiable, Sendable {
    let id: String
    var name: String
    var tag: String?
    var color: String?
    var position: Int?
    var memberCount: Int?
}

/// Parte de channel-context que describe a las personas del canal.
struct MemberDirectory: Decodable, Hashable, Sendable {
    struct Mode: Decodable, Hashable, Sendable {
        var mode: String?
        var complete: Bool?
    }

    var members: [DiscordMember]
    var roles: [DiscordRole]
    var memberDirectory: Mode?
    /// Permisos de quien pregunta en el canal (canView, canManage…).
    var permissions: [String: Bool]? = nil

    /// Si el directorio está incompleto, hay que buscar en el servidor.
    var isComplete: Bool { memberDirectory?.complete ?? true }

    init(members: [DiscordMember] = [], roles: [DiscordRole] = [], memberDirectory: Mode? = nil) {
        self.members = members
        self.roles = roles
        self.memberDirectory = memberDirectory
    }

    init(from decoder: Decoder) throws {
        enum Keys: String, CodingKey { case members, roles, memberDirectory, permissions }
        let c = try decoder.container(keyedBy: Keys.self)
        members = (try? c.decode(Lossy<DiscordMember>.self, forKey: .members).items) ?? []
        roles = (try? c.decode(Lossy<DiscordRole>.self, forKey: .roles).items) ?? []
        memberDirectory = try? c.decode(Mode.self, forKey: .memberDirectory)
        permissions = try? c.decode([String: Bool].self, forKey: .permissions)
    }
}

struct MemberSearchResult: Decodable, Hashable, Sendable {
    var members: [DiscordMember]
    var truncated: Bool?
    var available: Bool?
    var message: String?

    init(members: [DiscordMember], truncated: Bool? = nil, available: Bool? = nil, message: String? = nil) {
        self.members = members
        self.truncated = truncated
        self.available = available
        self.message = message
    }

    init(from decoder: Decoder) throws {
        enum Keys: String, CodingKey { case members, truncated, available, message }
        let c = try decoder.container(keyedBy: Keys.self)
        members = (try? c.decode(Lossy<DiscordMember>.self, forKey: .members).items) ?? []
        truncated = try? c.decodeIfPresent(Bool.self, forKey: .truncated)
        available = try? c.decodeIfPresent(Bool.self, forKey: .available)
        message = try? c.decodeIfPresent(String.self, forKey: .message)
    }
}

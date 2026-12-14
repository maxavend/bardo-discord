#if DEBUG || BARDO_DEMO
import Foundation

/// Contexto y Ajustes de la demo: mismos contratos y validaciones que el Worker
/// (src/settings-api.js), en memoria y con espera breve. En Estudio Norte
/// Camila administra todo; en el Club solo gestiona canales; en Laboratorio
/// Abierto no puede cambiar nada (se ve el aviso de bloqueo). El Laboratorio
/// no tiene zona horaria: al abrirlo se guarda la del dispositivo.
extension DemoChannelAPI: ShellAPI {
    func context() async throws -> ChannelContext {
        try await DemoStore.latency(150)
        return DemoStore.shared.context(for: channelID)
    }

    func settings() async throws -> SettingsSnapshot {
        try await DemoStore.latency(450)
        return DemoShellState.shared.snapshot(channelID: channelID)
    }

    func personalSettings() async throws -> PersonalSettings {
        try await DemoStore.latency(120)
        return DemoShellState.shared.personal
    }

    func updatePersonalSettings(_ patch: SettingsPatch) async throws -> PersonalSettingsResponse {
        try await DemoStore.latency(250)
        let state = DemoShellState.shared
        guard !patch.fields.isEmpty else { throw DemoShellState.invalidValue }
        for (key, value) in patch.fields {
            switch (key, value) {
            case ("taskDmNotices", .bool(let flag)): state.personal.taskDmNotices = flag
            case ("theme", .string(let raw)):
                guard let theme = ThemePreference(serverValue: raw) else {
                    throw BardoError.server(status: 422, code: "invalid_theme", message: "Ese tema no existe.")
                }
                state.personal.theme = theme
            default: throw DemoShellState.invalidValue
            }
        }
        if patch.isThemeOnly { return PersonalSettingsResponse(personal: state.personal) }
        let snapshot = state.snapshot(channelID: channelID)
        return PersonalSettingsResponse(personal: snapshot.personal, snapshot: snapshot)
    }

    func updateSpaceSettings(_ patch: SettingsPatch) async throws -> SettingsSnapshot {
        try await DemoStore.latency(350)
        let state = DemoShellState.shared
        guard state.permissions(channelID: channelID).canEditSpace else {
            throw BardoError.server(status: 403, code: "space_settings_forbidden",
                                    message: "Solo quien gestiona este canal en Discord puede cambiar los ajustes del espacio.")
        }
        var space = state.spaces[channelID] ?? SpaceSettings()
        for (key, value) in patch.fields {
            switch (key, value) {
            case ("name", .string(let raw)):
                let name = WorkspaceIdentity.normalized(raw)
                guard WorkspaceIdentity.length(name) <= WorkspaceIdentity.maxLength else {
                    throw BardoError.server(status: 422, code: "name_too_long",
                                            message: "El nombre puede tener hasta \(WorkspaceIdentity.maxLength) caracteres.")
                }
                space.name = name.isEmpty ? nil : name
            default:
                try DemoShellState.apply(key, value, to: &space.timeZone, &space.taskChannelNotices, &space.taskDmNotices)
            }
        }
        state.spaces[channelID] = space
        DemoStore.shared.touch(channelID)
        return state.snapshot(channelID: channelID)
    }

    func updateServerSettings(_ patch: SettingsPatch) async throws -> SettingsSnapshot {
        try await DemoStore.latency(350)
        let state = DemoShellState.shared
        let guildID = DemoShellState.guildID(for: channelID)
        guard state.permissions(channelID: channelID).canEditServer else {
            throw BardoError.server(status: 403, code: "server_settings_forbidden",
                                    message: "Solo quien administra el servidor en Discord puede cambiar estos ajustes.")
        }
        var server = state.servers[guildID] ?? ServerSettings()
        for (key, value) in patch.fields {
            if key == "timeZone" { server.timeZoneDetected = false }
            try DemoShellState.apply(key, value, to: &server.timeZone, &server.taskChannelNotices, &server.taskDmNotices)
        }
        state.servers[guildID] = server
        return state.snapshot(channelID: channelID)
    }

    func reportDetectedTimeZone(_ identifier: String) async throws -> Bool {
        try await DemoStore.latency(200)
        guard DemoShellState.isValidTimeZone(identifier) else {
            throw BardoError.server(status: 422, code: "invalid_time_zone", message: "Zona horaria no válida.")
        }
        let state = DemoShellState.shared
        let guildID = DemoShellState.guildID(for: channelID)
        var server = state.servers[guildID] ?? ServerSettings()
        guard server.timeZone == nil else { return false }
        server.timeZone = identifier
        server.timeZoneDetected = true
        state.servers[guildID] = server
        return true
    }
}

extension DemoStore {
    func context(for channelID: String) -> ChannelContext {
        let all = DemoBardoAPI.guilds
        let guild = all.first { candidate in (candidate.channels ?? []).contains { $0.id == channelID } }
        let channel = guild?.channels?.first(where: { $0.id == channelID })
        let state = DemoShellState.shared
        let snapshot = state.snapshot(channelID: channelID)
        let roles = DemoShellState.roles(guildID: guild?.id ?? "")
        let canManage = snapshot.permissions.canEditSpace
        return ChannelContext(
            guildId: guild?.id,
            channelId: channelID,
            channelName: channel?.name,
            guildName: guild?.name,
            guildIcon: nil,
            workspaceName: snapshot.space.name,
            timeZone: snapshot.effective.timeZone,
            timeZoneSource: snapshot.effective.sources.timeZone.rawValue,
            memberDirectory: .init(mode: "list", complete: true),
            roles: roles,
            members: DemoShellState.members(guildID: guild?.id ?? "", roles: roles),
            permissions: .init(canView: true, canManage: canManage, isHost: canManage, isOwner: false)
        )
    }
}

/// Ajustes de la demo, por canal, servidor y persona.
final class DemoShellState {
    static let shared = DemoShellState()

    var personal = PersonalSettings(taskDmNotices: true, theme: nil)
    var spaces: [String: SpaceSettings] = [
        "c-diseno": SpaceSettings(name: "Estudio de diseño"),
        "c-anuncios": SpaceSettings(taskChannelNotices: false),
        "c-libros": SpaceSettings(timeZone: "America/Argentina/Buenos_Aires", name: "Libros del mes"),
    ]
    var servers: [String: ServerSettings] = [
        "g-estudio": ServerSettings(timeZone: "America/Santiago", timeZoneDetected: true),
        "g-club": ServerSettings(timeZone: "America/Santiago", taskDmNotices: false),
        // Laboratorio Abierto: sin zona; la primera apertura guarda la del dispositivo.
    ]

    static let defaults = SettingsDefaults(timeZone: "America/Santiago", taskChannelNotices: true, taskDmNotices: true)
    static let invalidValue = BardoError.server(status: 422, code: "invalid_value", message: "Ese valor no es válido.")

    static func guildID(for channelID: String) -> String {
        DemoBardoAPI.guilds.first { ($0.channels ?? []).contains { $0.id == channelID } }?.id ?? DemoBardoAPI.studio.id
    }

    static func isValidTimeZone(_ identifier: String) -> Bool {
        identifier.count <= 64 && (identifier == "UTC" || TimeZone(identifier: identifier) != nil)
    }

    func permissions(channelID: String) -> SettingsPermissions {
        switch Self.guildID(for: channelID) {
        case "g-estudio": SettingsPermissions(canEditServer: true, canEditSpace: true)
        case "g-club": SettingsPermissions(canEditServer: false, canEditSpace: true)
        default: SettingsPermissions(canEditServer: false, canEditSpace: false)
        }
    }

    func snapshot(channelID: String) -> SettingsSnapshot {
        let guildID = Self.guildID(for: channelID)
        let space = spaces[channelID] ?? SpaceSettings()
        let server = servers[guildID] ?? ServerSettings()
        return SettingsSnapshot(
            personal: personal,
            space: space,
            server: server,
            defaults: Self.defaults,
            effective: .resolve(server: server, space: space, defaults: Self.defaults),
            permissions: permissions(channelID: channelID),
            bot: Self.bot(channelID: channelID)
        )
    }

    /// Mismo texto que el Worker para cada comprobación.
    static func bot(channelID: String) -> BotHealth {
        let channel = DemoBardoAPI.guilds.flatMap { $0.channels ?? [] }.first { $0.id == channelID }
        let canPost = channelID != "c-anuncios"
        let isVoice = channel?.isVoice ?? false
        return BotHealth(available: true, checks: [
            .init(id: "messages", label: "Publicar avisos en este canal", ok: canPost,
                  detail: canPost ? nil : "Falta el permiso «Enviar mensajes» para Bardo en este canal."),
            .init(id: "threads", label: "Crear hilos para hablar de una tarea", ok: !isVoice && canPost,
                  detail: isVoice ? "Este canal no admite hilos (por ejemplo, es un canal de voz)."
                    : canPost ? nil : "Faltan permisos para Bardo: Crear hilos públicos, Enviar mensajes en hilos."),
            .init(id: "dm", label: "Enviar mensajes directos", ok: nil,
                  detail: "Si alguien tiene los mensajes directos cerrados, solo verá la mención."),
        ])
    }

    static func roles(guildID: String) -> [DiscordRole] {
        switch guildID {
        case "g-estudio":
            [DiscordRole(id: "r-direccion", name: "Dirección", tag: "@Dirección", color: "#E67E22", position: 3, memberCount: 2),
             DiscordRole(id: "r-diseno", name: "Diseño", tag: "@Diseño", color: "#9B59B6", position: 2, memberCount: 4),
             DiscordRole(id: "r-producto", name: "Producto", tag: "@Producto", color: "#3498DB", position: 1, memberCount: 3)]
        case "g-club":
            [DiscordRole(id: "r-moderacion", name: "Moderación", tag: "@Moderación", color: "#2ECC71", position: 2, memberCount: 2),
             DiscordRole(id: "r-lectores", name: "Lectores", tag: "@Lectores", color: "#5865F2", position: 1, memberCount: 18)]
        default:
            [DiscordRole(id: "r-miembro", name: "Miembro", tag: "@Miembro", color: "#5865F2", position: 1, memberCount: 12)]
        }
    }

    static func members(guildID: String, roles: [DiscordRole]) -> [DiscordMember] {
        let user = DemoBardoAPI.user
        // En el Club, Camila usa su apodo del servidor.
        let name = guildID == "g-club" ? "Cami" : (user.globalName ?? "Camila")
        let mine: [String] = switch guildID {
        case "g-estudio": ["r-diseno", "r-direccion"]
        case "g-club": ["r-lectores", "r-moderacion"]
        default: ["r-miembro"]
        }
        return [
            DiscordMember(id: user.id, username: user.username, globalName: name, tag: "@\(name)", roles: mine, avatar: nil),
            DiscordMember(id: "100000000000000002", username: "ignacia", globalName: "Ignacia Contreras", tag: "@Ignacia Contreras",
                          roles: roles.last.map { [$0.id] } ?? [], avatar: nil),
            DiscordMember(id: "100000000000000003", username: "tomas", globalName: "Tomás Fuentes", tag: "@Tomás Fuentes",
                          roles: roles.last.map { [$0.id] } ?? [], avatar: nil),
        ]
    }

    /// Un campo heredable de canal o servidor: valor, o null para heredar.
    static func apply(_ key: String, _ value: SettingsPatch.Value,
                      to timeZone: inout String?, _ channelNotices: inout Bool?, _ dmNotices: inout Bool?) throws {
        switch (key, value) {
        case ("timeZone", .null): timeZone = nil
        case ("timeZone", .string(let zone)):
            guard isValidTimeZone(zone) else {
                throw BardoError.server(status: 422, code: "invalid_time_zone", message: "Esa zona horaria no existe. Elige una de la lista.")
            }
            timeZone = zone
        case ("taskChannelNotices", .null): channelNotices = nil
        case ("taskChannelNotices", .bool(let flag)): channelNotices = flag
        case ("taskDmNotices", .null): dmNotices = nil
        case ("taskDmNotices", .bool(let flag)): dmNotices = flag
        default: throw invalidValue
        }
    }
}
#endif

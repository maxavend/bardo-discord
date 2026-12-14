#if DEBUG || BARDO_DEMO
import Foundation

/// Datos de ejemplo fuera de un canal: la persona, sus servidores y el resumen
/// de contenido de cada canal. Para el simulador (`-BardoDemo`), la app
/// «Bardo Demo» y las vistas previas.
struct DemoBardoAPI: BardoAPI {
    static let user = BardoUser(id: "demo-user", username: "camila", globalName: "Camila Rojas", avatar: nil)

    static let studio = Guild(id: "g-estudio", name: "Estudio Norte", icon: nil, channels: [
        DiscordChannel(id: "c-general", name: "general", type: 0, category: "Equipo"),
        DiscordChannel(id: "c-producto", name: "producto", type: 0, category: "Equipo"),
        DiscordChannel(id: "c-diseno", name: "diseño", type: 0, category: "Equipo"),
        DiscordChannel(id: "c-anuncios", name: "anuncios", type: 5, category: nil),
        DiscordChannel(id: "c-daily", name: "daily", type: 2, category: "Voz"),
    ])
    static let clubChannels = [
        DiscordChannel(id: "c-libros", name: "libros-del-mes", type: 0, category: "Lecturas"),
        DiscordChannel(id: "c-recomendaciones", name: "recomendaciones", type: 0, category: "Lecturas"),
        DiscordChannel(id: "c-encuentros", name: "encuentros", type: 2, category: "Voz"),
    ]
    static let labChannels = [
        DiscordChannel(id: "c-proyectos", name: "proyectos", type: 0, category: "Proyectos"),
        DiscordChannel(id: "c-hardware", name: "hardware", type: 0, category: "Proyectos"),
        DiscordChannel(id: "c-taller", name: "taller", type: 2, category: "Voz"),
    ]
    /// En el directorio ligero solo vienen los canales de los servidores recientes.
    static let club = Guild(id: "g-club", name: "Club de Lectura Valparaíso", icon: nil, channels: nil)
    static let lab = Guild(id: "g-lab", name: "Laboratorio Abierto", icon: nil, channels: nil)

    static let producto = ChannelRef(guildId: studio.id, guildName: studio.name, guildIcon: nil, channelId: "c-producto", channelName: "producto")

    /// Servidores completos, con sus canales.
    static var guilds: [Guild] {
        [
            studio,
            Guild(id: club.id, name: club.name, icon: nil, channels: clubChannels),
            Guild(id: lab.id, name: lab.name, icon: nil, channels: labChannels),
        ]
    }

    func directory(recentGuildIDs: [String]) async throws -> ChannelDirectory {
        try await DemoStore.latency(350)
        return ChannelDirectory(guilds: [Self.club, Self.studio, Self.lab])
    }

    func guild(_ id: String) async throws -> Guild? {
        try await DemoStore.latency(250)
        return Self.guilds.first { $0.id == id }
    }

    func channelContent(guildID: String) async throws -> ChannelContentSummary {
        try await DemoStore.latency(400)
        let channels: [DiscordChannel] = Self.guilds.first { $0.id == guildID }?.channels ?? []
        let store = DemoStore.shared
        return ChannelContentSummary(guildId: guildID, channels: channels.map { store.content(for: $0.id) })
    }

    func openChannel(_ channel: ChannelRef) async throws -> any ChannelAPI {
        try await DemoStore.latency(300)
        // Un enlace a un canal que la demo no tiene se comporta como en el servidor.
        guard Self.guilds.contains(where: { ($0.channels ?? []).contains { $0.id == channel.channelId } && $0.id == channel.guildId }) else {
            throw BardoError.server(status: 403, code: "channel_forbidden", message: "No tienes acceso a este canal de Discord.")
        }
        return DemoChannelAPI(channelID: channel.channelId)
    }

    func allChannels() async throws -> ChannelDirectory {
        try await DemoStore.latency(450)
        return ChannelDirectory(guilds: Self.guilds)
    }

    /// «-BardoDemoUpdateRequired» o «-BardoDemoUpdateAvailable» muestran esas pantallas.
    func version() async throws -> AppVersionInfo {
        try await DemoStore.latency(150)
        let arguments = ProcessInfo.processInfo.arguments
        if arguments.contains("-BardoDemoUpdateRequired") {
            return AppVersionInfo(api: 1, minIosVersion: "99.0.0", latestIosVersion: "99.0.0")
        }
        if arguments.contains("-BardoDemoUpdateAvailable") {
            return AppVersionInfo(api: 1, minIosVersion: "0.1.0", latestIosVersion: "9.0.0")
        }
        return AppVersionInfo(api: 1, minIosVersion: "0.1.0", latestIosVersion: nil)
    }

    func connections() async throws -> [AIConnection] {
        try await DemoStore.latency(400)
        let store = DemoStore.shared
        // Revocar «este iPhone» cierra la sesión; volver a entrar crea otra autorización.
        if !store.aiConnections.contains(where: \.current) {
            let now = Date().formatted(.iso8601)
            store.aiConnections.insert(AIConnection(
                id: "demo-grant-iphone-\(Int(Date().timeIntervalSince1970))", clientId: "bardo_ios", clientName: "Bardo para iPhone",
                firstParty: true, scopes: ["bardo:read", "bardo:write", "bardo:share", "bardo:app"],
                createdAt: now, lastUsedAt: now, current: true
            ), at: 0)
        }
        return store.aiConnections
    }

    func revokeConnection(id: String) async throws -> RevokedConnection {
        try await DemoStore.latency(500)
        let store = DemoStore.shared
        guard let index = store.aiConnections.firstIndex(where: { $0.id == id }) else {
            throw BardoError.server(status: 404, code: "not_found", message: "Esta conexión ya no existe.")
        }
        let removed = store.aiConnections.remove(at: index)
        return RevokedConnection(ok: true, current: removed.current)
    }
}

/// Conexiones de IA de ejemplo: este iPhone, el escritorio y dos agentes
/// (uno repetido, para ver la referencia que los distingue).
@MainActor
final class DemoAIConnections {
    static let shared = DemoAIConnections()
    var items: [AIConnection]

    private init() {
        let now = Date()
        func iso(_ days: Double, hour: Double = 0) -> String {
            now.addingTimeInterval(-(days * 24 + hour) * 3600).formatted(.iso8601)
        }
        let app = ["bardo:read", "bardo:write", "bardo:share", "bardo:app"]
        items = [
            AIConnection(id: "demo-grant-iphone", clientId: "bardo_ios", clientName: "Bardo para iPhone", firstParty: true,
                         scopes: app, createdAt: iso(12), lastUsedAt: iso(0, hour: 0.1), current: true),
            AIConnection(id: "demo-grant-desktop", clientId: "bardo_desktop", clientName: "Bardo Desktop", firstParty: true,
                         scopes: app, createdAt: iso(40), lastUsedAt: iso(2)),
            AIConnection(id: "demo-grant-claude-7f3a91c2", clientId: "mcp_claude", clientName: "Claude Code",
                         scopes: ["bardo:read", "bardo:write"], createdAt: iso(6), lastUsedAt: iso(1, hour: 3)),
            AIConnection(id: "demo-grant-claude-b81e04d5", clientId: "mcp_claude2", clientName: "Claude Code",
                         scopes: ["bardo:read"], createdAt: iso(20), lastUsedAt: nil),
            AIConnection(id: "demo-grant-codex-55d0aa17", clientId: "mcp_codex", clientName: "Codex",
                         scopes: ["bardo:read", "bardo:write", "bardo:share"], createdAt: iso(3), lastUsedAt: iso(0, hour: 5)),
        ]
    }
}

extension DemoStore {
    var aiConnections: [AIConnection] {
        get { DemoAIConnections.shared.items }
        set { DemoAIConnections.shared.items = newValue }
    }
}

extension DemoStore {
    /// Resumen para la lista de canales: lo activo y la fecha de lo último que cambió.
    func content(for channelID: String) -> ChannelContent {
        let current = Date()
        let documents = docs.documents[channelID] ?? []
        let meetingList = meetings(in: channelID)
        let cards = kanban.cards[channelID] ?? []
        let activeDocs = documents.filter { $0.archived != true && !$0.isPersonal }
        let activeMeetings = meetingList.filter { $0.status != "archived" }
        let tasks = HomeLogic.openCards(cards, board: kanban.board(in: channelID))

        var dates: [Date] = documents.compactMap(\.updatedDate)
        dates += activeMeetings.compactMap { HomeLogic.start(of: $0) }.filter { $0 <= current }
        dates += cards.compactMap { BardoDates.parseISO($0.archivedAt ?? $0.completedAt ?? $0.createdAt) }
        if let touched = touchedAt[channelID] { dates.append(touched) }

        return ChannelContent(
            id: channelID,
            documents: activeDocs.count,
            meetings: activeMeetings.count,
            tasks: tasks.count,
            updatedAt: dates.max().map { $0.timeIntervalSince1970 * 1000 }
        )
    }
}
#endif

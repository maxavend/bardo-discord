import AppIntents
import Foundation

// Atajos, Siri y Spotlight: abrir un canal y crear cosas sin pasar por las
// pantallas. Todos abren la app y dejan el pedido en `AppRouteInbox`; la
// ventana activa lo atiende (con sesión; si no, después de entrar).

/// Un canal reciente de este iPhone.
nonisolated struct ChannelEntity: AppEntity, Identifiable, Hashable, Sendable {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Canal"
    static let defaultQuery = ChannelEntityQuery()

    /// «idServidor/idCanal».
    let id: String
    let guildId: String
    let channelId: String
    let channelName: String
    let guildName: String

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "#\(channelName)", subtitle: "\(guildName)", image: .init(systemName: "number"))
    }

    var address: ChannelAddress { ChannelAddress(guildId: guildId, channelId: channelId) }

    init(guildId: String, channelId: String, channelName: String, guildName: String) {
        self.id = "\(guildId)/\(channelId)"
        self.guildId = guildId
        self.channelId = channelId
        self.channelName = channelName
        self.guildName = guildName
    }
}

/// Los canales recientes (hasta cinco), los mismos de «Continuar en un canal».
nonisolated struct ChannelEntityQuery: EntityStringQuery {
    init() {}

    /// Solo con una sesión guardada: tras cerrar sesión (o si la revocaron),
    /// Siri y Atajos no muestran los canales de esa cuenta.
    private func recents() async -> [ChannelEntity] {
        await MainActor.run {
            guard BardoConfig.isDemo || SessionStore.hasStoredSession else { return [] }
            return RecentChannels.stored()
                .filter { !$0.channelName.isEmpty }
                .map { ChannelEntity(guildId: $0.guildId, channelId: $0.channelId, channelName: $0.channelName, guildName: $0.guildName) }
        }
    }

    /// Un atajo guardado sigue abriendo su canal aunque ya no esté entre los
    /// recientes: el id («servidor/canal») basta; el nombre llega al abrirlo.
    func entities(for identifiers: [String]) async throws -> [ChannelEntity] {
        let known = await recents()
        let signedIn = await MainActor.run { BardoConfig.isDemo || SessionStore.hasStoredSession }
        guard signedIn else { return [] }
        return await MainActor.run {
            identifiers.compactMap { identifier in
                if let entity = known.first(where: { $0.id == identifier }) { return entity }
                let parts = identifier.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
                guard parts.count == 2, DeepLink.isValidID(parts[0]), DeepLink.isValidID(parts[1]) else { return nil }
                return ChannelEntity(guildId: parts[0], channelId: parts[1], channelName: "canal", guildName: "Discord")
            }
        }
    }

    func suggestedEntities() async throws -> [ChannelEntity] {
        await recents()
    }

    func entities(matching string: String) async throws -> [ChannelEntity] {
        let all = await recents()
        let term = QuickSwitcherSearch.normalize(string)
        guard !term.isEmpty else { return all }
        return all.filter { QuickSwitcherSearch.normalize("\($0.channelName) \($0.guildName)").contains(term) }
    }
}

struct OpenChannelIntent: AppIntent {
    static let title: LocalizedStringResource = "Abrir canal"
    static let description = IntentDescription("Abre un canal reciente de Bardo.")
    static var openAppWhenRun: Bool { true }

    @Parameter(title: "Canal")
    var channel: ChannelEntity

    init() {}

    init(channel: ChannelEntity) {
        self.channel = channel
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        AppRouteInbox.shared.submit(.open(channel.address, nil))
        return .result()
    }
}

/// Crea en un canal (el elegido o el último que usaste).
struct NewDocumentIntent: AppIntent {
    static let title: LocalizedStringResource = "Nuevo documento"
    static let description = IntentDescription("Empieza un documento en un canal de Bardo.")
    static var openAppWhenRun: Bool { true }

    @Parameter(title: "Canal")
    var channel: ChannelEntity?

    init() {}

    @MainActor
    func perform() async throws -> some IntentResult {
        AppRouteInbox.shared.submit(SystemIntentRoute.route(channel, .target(.newDocument(title: nil))))
        return .result()
    }
}

struct NewTaskIntent: AppIntent {
    static let title: LocalizedStringResource = "Nueva tarea"
    static let description = IntentDescription("Agrega una tarea al tablero de un canal de Bardo.")
    static var openAppWhenRun: Bool { true }

    @Parameter(title: "Canal")
    var channel: ChannelEntity?

    init() {}

    @MainActor
    func perform() async throws -> some IntentResult {
        AppRouteInbox.shared.submit(SystemIntentRoute.route(channel, .newTask))
        return .result()
    }
}

struct NewMeetingIntent: AppIntent {
    static let title: LocalizedStringResource = "Nueva reunión"
    static let description = IntentDescription("Planifica una reunión en un canal de Bardo.")
    static var openAppWhenRun: Bool { true }

    @Parameter(title: "Canal")
    var channel: ChannelEntity?

    init() {}

    @MainActor
    func perform() async throws -> some IntentResult {
        AppRouteInbox.shared.submit(SystemIntentRoute.route(channel, .newMeeting))
        return .result()
    }
}

/// Abre Voz y pide empezar a grabar (la pestaña Voz atiende `.recordVoiceNote`).
struct RecordVoiceNoteIntent: AppIntent {
    static let title: LocalizedStringResource = "Grabar nota de voz"
    static let description = IntentDescription("Abre Bardo listo para grabar una nota de voz.")
    /// Atajos y Siri usan StartVoiceRecordingIntent; este queda para rutas internas.
    static var isDiscoverable: Bool { false }
    static var openAppWhenRun: Bool { true }

    init() {}

    @MainActor
    func perform() async throws -> some IntentResult {
        AppRouteInbox.shared.submit(.current(.recordVoiceNote))
        return .result()
    }
}

struct OpenQuickSwitcherIntent: AppIntent {
    static let title: LocalizedStringResource = "Ir a un canal"
    static let description = IntentDescription("Busca un canal de tus servidores para abrirlo en Bardo.")
    static var openAppWhenRun: Bool { true }

    init() {}

    @MainActor
    func perform() async throws -> some IntentResult {
        AppRouteInbox.shared.submit(.quickSwitcher)
        return .result()
    }
}

nonisolated enum SystemIntentRoute {
    static func route(_ channel: ChannelEntity?, _ destination: AppDestination) -> AppRoute {
        if let channel { return .open(channel.address, destination) }
        return .current(destination)
    }
}

/// Frases para Siri y la app Atajos.
nonisolated struct BardoShortcuts: AppShortcutsProvider {
    static var shortcutTileColor: ShortcutTileColor { .purple }

    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: OpenChannelIntent(),
            phrases: [
                "Abrir \(\.$channel) en \(.applicationName)",
                "Ir a \(\.$channel) en \(.applicationName)",
            ],
            shortTitle: "Abrir canal",
            systemImageName: "number"
        )
        AppShortcut(
            intent: NewDocumentIntent(),
            phrases: [
                "Nuevo documento en \(.applicationName)",
                "Escribir un documento en \(.applicationName)",
            ],
            shortTitle: "Nuevo documento",
            systemImageName: "doc.badge.plus"
        )
        AppShortcut(
            intent: NewTaskIntent(),
            phrases: [
                "Nueva tarea en \(.applicationName)",
                "Agregar una tarea en \(.applicationName)",
            ],
            shortTitle: "Nueva tarea",
            systemImageName: "checklist"
        )
        AppShortcut(
            intent: NewMeetingIntent(),
            phrases: ["Nueva reunión en \(.applicationName)"],
            shortTitle: "Nueva reunión",
            systemImageName: "calendar.badge.plus"
        )
        AppShortcut(
            // El intent de Voz graba de verdad (también lo usa el Centro de control).
            intent: StartVoiceRecordingIntent(),
            phrases: [
                "Grabar una nota de voz en \(.applicationName)",
                "Graba una nota en \(.applicationName)",
                "Nueva nota de voz en \(.applicationName)",
            ],
            shortTitle: "Grabar nota",
            systemImageName: "mic"
        )
        AppShortcut(
            intent: OpenQuickSwitcherIntent(),
            phrases: ["Ir a un canal en \(.applicationName)"],
            shortTitle: "Ir a un canal",
            systemImageName: "magnifyingglass"
        )
    }
}

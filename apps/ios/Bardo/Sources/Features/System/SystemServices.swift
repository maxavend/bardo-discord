import AppIntents
import BackgroundTasks
import CoreSpotlight
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// Lo que la app publica hacia el sistema cada vez que cambia un canal:
/// recordatorios, Spotlight, accesos rápidos del ícono y los Atajos. Se borra
/// todo al cerrar sesión.
@MainActor
final class SystemServices {
    static let shared = SystemServices()

    /// La sesión de la app, para la renovación en segundo plano.
    weak var session: SessionStore?

    private init() {}

    /// Un canal terminó de cargar o cambió algo de lo que se publica.
    func channelUpdated(_ space: ChannelSpace, userID: String?) {
        let channel = ChannelRef(
            guildId: space.channel.guildId,
            guildName: space.guildName,
            guildIcon: space.channel.guildIcon,
            channelId: space.channel.channelId,
            channelName: space.channelName
        )
        let documents = space.docs.documents.value ?? []
        let meetings = space.meetings.meetings.value ?? []
        let cards = space.tasks.cards
        let doneColumn = space.tasks.board?.doneColumnID

        let reminders = ReminderPlanner.plan(
            channel: channel, channelName: space.channelName, guildName: space.guildName,
            cards: cards, doneColumnID: doneColumn, meetings: meetings, userID: userID,
            timeZone: space.timeZone, now: .now, preferences: ReminderScheduler.shared.preferences
        )
        Task {
            await ReminderScheduler.shared.refreshAuthorization()
            await ReminderScheduler.shared.replace(reminders, channelID: channel.channelId)
        }

        let entries = SpotlightIndex.entries(channel: channel, documents: documents, meetings: meetings, cards: cards, doneColumnID: doneColumn)
        SpotlightIndex.replace(entries, channelID: channel.channelId)
    }

    func recentsChanged(_ channels: [ChannelRef]) {
        QuickActions.update(recents: channels)
        BardoShortcuts.updateAppShortcutParameters()
    }

    /// Al cerrar sesión: nada de la cuenta queda en el sistema.
    func signedOut() {
        // Dispositivo compartido: la copia de Tareas (con su cola) y las
        // personas de cada canal no quedan para la próxima cuenta.
        TasksStore.wipeAllCaches()
        PeopleDirectory.clearAll()
        ReminderScheduler.shared.removeAll()
        SpotlightIndex.removeAll()
        DirectoryCache.clear()
        QuickActions.update(recents: [])
        BardoShortcuts.updateAppShortcutParameters()
    }

    // MARK: Segundo plano

    /// Pide una renovación en segundo plano en unos días: renovar el token
    /// desliza la autorización 90 días más (mcp-oauth.js), así una persona que
    /// abre la app de vez en cuando no tiene que volver a entrar.
    /// Tarea `app.bardo.ios.refresh`: renueva el token y pide la próxima.
    static func runBackgroundRefresh() async {
        await shared.session?.renewInBackground()
        shared.scheduleBackgroundRefresh()
    }

    func scheduleBackgroundRefresh() {
        guard !BardoConfig.isDemo else { return }
        let request = BGAppRefreshTaskRequest(identifier: BardoConfig.backgroundRefreshIdentifier)
        request.earliestBeginDate = Date().addingTimeInterval(3 * 24 * 3600)
        try? BGTaskScheduler.shared.submit(request)
    }
}

// MARK: Spotlight

/// Documentos, reuniones y tareas recientes de los canales abiertos, para
/// buscarlos desde Spotlight. Al tocar uno se abre su enlace.
enum SpotlightIndex {
    struct Entry: Equatable, Sendable {
        let identifier: String
        let title: String
        let detail: String
        let modified: Date?
        let symbolKind: ShareKind
    }

    static func domain(channelID: String) -> String { "bardo.channel.\(channelID)" }

    static func entries(channel: ChannelRef, documents: [BardoDocument], meetings: [Meeting], cards: [KanbanCard], doneColumnID: String?) -> [Entry] {
        let place = "#\(channel.channelName) · \(channel.guildName)"
        func url(_ target: DeepLinkTarget) -> String {
            BardoLinks.appURL(guildID: channel.guildId, channelID: channel.channelId, target: target).absoluteString
        }
        let docs = documents
            .filter { $0.archived != true }
            .sorted { ($0.updatedDate ?? .distantPast) > ($1.updatedDate ?? .distantPast) }
            .prefix(30)
            .map { Entry(identifier: url(.document($0.id)), title: $0.displayTitle, detail: "Documento · \(place)", modified: $0.updatedDate, symbolKind: .document) }
        let agenda = meetings
            .filter { $0.status != "archived" }
            .prefix(20)
            .map { Entry(identifier: url(.meeting($0.id)), title: $0.displayTitle, detail: "Reunión · \(place)", modified: HomeLogic.start(of: $0), symbolKind: .meeting) }
        let tasks = cards
            .filter { $0.archivedAt == nil && $0.columnId != doneColumnID }
            .prefix(30)
            .map { Entry(identifier: url(.task($0.id)), title: $0.displayTitle, detail: "Tarea · \(place)", modified: BardoDates.parseISO($0.createdAt), symbolKind: .task) }
        return docs + agenda + tasks
    }

    static func replace(_ entries: [Entry], channelID: String) {
        let domain = domain(channelID: channelID)
        let items = entries.map { entry -> CSSearchableItem in
            let attributes = CSSearchableItemAttributeSet(contentType: .text)
            attributes.title = entry.title
            attributes.contentDescription = entry.detail
            attributes.contentModificationDate = entry.modified
            attributes.displayName = entry.title
            let item = CSSearchableItem(uniqueIdentifier: entry.identifier, domainIdentifier: domain, attributeSet: attributes)
            item.expirationDate = Date().addingTimeInterval(30 * 24 * 3600)
            return item
        }
        Task {
            let index = CSSearchableIndex.default()
            try? await index.deleteSearchableItems(withDomainIdentifiers: [domain])
            guard !items.isEmpty else { return }
            try? await index.indexSearchableItems(items)
        }
    }

    static func removeAll() {
        CSSearchableIndex.default().deleteAllSearchableItems(completionHandler: nil)
    }
}

// MARK: Accesos rápidos del ícono

/// Mantener pulsado el ícono: «Nuevo documento» y «Nueva tarea» en el último
/// canal, y abrir los otros recientes.
enum QuickActions {
    static let type = "app.bardo.route"

    static func items(recents: [ChannelRef]) -> [(title: String, subtitle: String?, symbol: String, url: URL)] {
        guard let last = recents.first, !last.channelName.isEmpty else { return [] }
        var items: [(String, String?, String, URL)] = [
            ("Nuevo documento", "#\(last.channelName)", "doc.badge.plus",
             BardoLinks.appURL(guildID: last.guildId, channelID: last.channelId, target: .newDocument(title: nil))),
            ("Nueva tarea", "#\(last.channelName)", "checklist", newTaskURL(last)),
        ]
        for channel in recents.dropFirst().prefix(2) where !channel.channelName.isEmpty {
            items.append(("#\(channel.channelName)", channel.guildName, "number",
                          BardoLinks.appURL(guildID: channel.guildId, channelID: channel.channelId)))
        }
        return items.map { (title: $0.0, subtitle: $0.1, symbol: $0.2, url: $0.3) }
    }

    static func newTaskURL(_ channel: ChannelRef) -> URL {
        var components = URLComponents()
        components.scheme = BardoConfig.appURLScheme
        components.host = "new"
        components.path = "/task"
        components.queryItems = [URLQueryItem(name: "guild", value: channel.guildId), URLQueryItem(name: "channel", value: channel.channelId)]
        return components.url!
    }

    static func update(recents: [ChannelRef]) {
        UIApplication.shared.shortcutItems = items(recents: recents).map { item in
            UIApplicationShortcutItem(
                type: type,
                localizedTitle: item.title,
                localizedSubtitle: item.subtitle,
                icon: UIApplicationShortcutIcon(systemImageName: item.symbol),
                userInfo: ["url": item.url.absoluteString as NSString]
            )
        }
    }

    /// Ruta de un acceso rápido tocado.
    static func route(for item: UIApplicationShortcutItem) -> AppRoute? {
        guard item.type == type, let raw = item.userInfo?["url"] as? String, let url = URL(string: raw) else { return nil }
        return DeepLink.route(from: url)
    }
}

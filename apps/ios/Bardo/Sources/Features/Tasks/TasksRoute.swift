import SwiftUI

/// Pantallas de Tareas a las que se puede navegar desde cualquier pestaña.
enum TasksRoute: Hashable {
    case task(String)
    case archived

    @ViewBuilder
    var destination: some View {
        switch self {
        case .task(let id): TaskDetailView(cardID: id)
        case .archived: ArchivedTasksView(pushed: true)
        }
    }
}

extension ChannelDestination {
    static func task(_ id: String) -> ChannelDestination { .tasks(.task(id)) }
}

extension TasksRoute {
    /// Prefijo de las tarjetas en el parámetro `document` de los enlaces de Bardo.
    static let linkPrefix = "kanban-card:"

    /// Enlace para compartir, el mismo de la web:
    /// `<origen>/?guild=<g>&channel=<c>&document=kanban-card:<id>`.
    static func shareURL(card: KanbanCard, channel: ChannelRef) -> URL {
        var components = URLComponents(url: BardoConfig.origin, resolvingAgainstBaseURL: false) ?? URLComponents()
        if components.path.isEmpty { components.path = "/" }
        components.queryItems = [
            URLQueryItem(name: "guild", value: channel.guildId),
            URLQueryItem(name: "channel", value: channel.channelId),
            URLQueryItem(name: "document", value: linkPrefix + card.id),
        ]
        return components.url ?? BardoConfig.origin
    }

    /// «Te comparto la tarea «título» en Bardo.» (título hasta 80 caracteres).
    static func shareMessage(_ card: KanbanCard) -> String {
        "Te comparto la tarea «\(String(card.displayTitle.prefix(80)))» en Bardo."
    }

    /// Tarjeta, servidor y canal de un enlace de Bardo (web o esquema de la app).
    static func link(from url: URL) -> (guildID: String?, channelID: String?, cardID: String)? {
        guard let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
              let document = items.first(where: { $0.name == "document" })?.value,
              document.hasPrefix(linkPrefix) else { return nil }
        let id = String(document.dropFirst(linkPrefix.count))
        guard id.range(of: "^[A-Za-z0-9_-]{1,64}$", options: .regularExpression) != nil else { return nil }
        return (items.first { $0.name == "guild" }?.value, items.first { $0.name == "channel" }?.value, id)
    }
}

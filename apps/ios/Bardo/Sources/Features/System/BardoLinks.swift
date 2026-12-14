import SwiftUI

/// Qué se comparte (share-link.js, SHARE_TARGETS).
enum ShareKind: String, Sendable {
    case document, meeting, task

    func target(_ id: String) -> DeepLinkTarget {
        switch self {
        case .document: .document(id)
        case .meeting: .meeting(id)
        case .task: .task(id)
        }
    }
}

/// Direcciones de Bardo: compartir, abrir en Discord o en el navegador. Mismo
/// formato que la web (web-session.js webChannelUrl, share-link.js,
/// components.js discord.com/channels/…).
enum BardoLinks {
    /// Discord recorta un título larguísimo junto al enlace (share-link.js, MAX_TITLE).
    static let maxShareTitle = 80

    /// Dominios cuyos enlaces abren la app (la web de Bardo).
    static var webHosts: Set<String> {
        Set([BardoConfig.origin.host(), BardoConfig.productionOrigin.host()].compactMap { $0?.lowercased() })
    }

    /// https://<origen>/?guild=…&channel=…[&document=…], la dirección de la web.
    static func webChannelURL(guildID: String, channelID: String, target: DeepLinkTarget? = nil, origin: URL = BardoConfig.origin) -> URL {
        var components = URLComponents()
        components.scheme = origin.scheme
        components.host = origin.host()
        components.port = origin.port
        components.path = "/"
        var items = [URLQueryItem(name: "guild", value: guildID), URLQueryItem(name: "channel", value: channelID)]
        if let target { items.append(URLQueryItem(name: "document", value: target.rawValue)) }
        components.queryItems = items
        // «+» se lee como espacio (URLSearchParams): se codifica.
        components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        return components.url ?? origin
    }

    /// <esquema>://open?guild=…&channel=…[&document=…]: abre esta app (notificaciones, Spotlight, widgets).
    static func appURL(guildID: String, channelID: String, target: DeepLinkTarget? = nil, scheme: String = BardoConfig.appURLScheme) -> URL {
        var components = URLComponents()
        components.scheme = scheme
        components.host = "open"
        var items = [URLQueryItem(name: "guild", value: guildID), URLQueryItem(name: "channel", value: channelID)]
        if let target { items.append(URLQueryItem(name: "document", value: target.rawValue)) }
        components.queryItems = items
        components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        return components.url!
    }

    /// El canal en Discord; la app de Discord reclama este enlace.
    static func discordChannelURL(guildID: String, channelID: String) -> URL {
        URL(string: "https://discord.com/channels/\(guildID)/\(channelID)")!
    }

    /// Título corto para compartir: espacios unidos y hasta 80 caracteres con «…».
    static func shortTitle(_ title: String?) -> String {
        let clean = (title ?? "").split(whereSeparator: \.isWhitespace).joined(separator: " ")
        guard !clean.isEmpty else { return "Sin título" }
        guard clean.count > maxShareTitle else { return clean }
        let cut = String(clean.prefix(maxShareTitle - 1))
        return cut.replacingOccurrences(of: "\\s+$", with: "", options: .regularExpression) + "…"
    }

    /// Mismo texto que la web (share-link.js, SHARE_MESSAGES).
    static func shareMessage(_ kind: ShareKind, title: String?) -> String {
        let short = shortTitle(title)
        return switch kind {
        case .document: "Te comparto el documento «\(short)» en Bardo."
        case .meeting: "Te comparto la reunión «\(short)» en Bardo."
        case .task: "Te comparto la tarea «\(short)» en Bardo."
        }
    }
}

// MARK: Vistas para compartir y abrir fuera

/// «Compartir enlace» de un documento, reunión o tarea: la dirección de la web
/// (quien no puede verlo en Discord ve «No tienes acceso…»). Para las barras de
/// herramientas de los detalles: `BardoShareLink(kind: .task, id: card.id, title: card.title)`.
struct BardoShareLink: View {
    let kind: ShareKind
    let id: String
    let title: String?

    @Environment(ChannelSpace.self) private var space

    var body: some View {
        let url = BardoLinks.webChannelURL(guildID: space.channel.guildId, channelID: space.channel.channelId, target: kind.target(id))
        ShareLink(item: url, subject: Text(BardoLinks.shortTitle(title)), message: Text(BardoLinks.shareMessage(kind, title: title))) {
            Label("Compartir enlace", systemImage: "square.and.arrow.up")
        }
    }
}

/// Acciones del canal: compartir su dirección, abrirlo en Discord o en el navegador.
struct ChannelExternalActions: View {
    let channel: ChannelRef

    var body: some View {
        ShareLink(
            item: BardoLinks.webChannelURL(guildID: channel.guildId, channelID: channel.channelId),
            subject: Text("#\(channel.channelName)"),
            message: Text("Te comparto #\(channel.channelName) de \(channel.guildName) en Bardo.")
        ) {
            Label("Compartir enlace al canal", systemImage: "square.and.arrow.up")
        }
        Link(destination: BardoLinks.discordChannelURL(guildID: channel.guildId, channelID: channel.channelId)) {
            Label("Abrir en Discord", systemImage: "bubble.left.and.bubble.right")
        }
        Link(destination: BardoLinks.webChannelURL(guildID: channel.guildId, channelID: channel.channelId)) {
            Label("Abrir en el navegador", systemImage: "safari")
        }
    }
}

// MARK: Handoff

extension View {
    /// Publica lo que se está viendo para Handoff (continuar en la web de otro
    /// equipo) y sugerencias de Siri. Los detalles lo agregan con su destino:
    /// `.bardoHandoff(.task(card.id), title: card.displayTitle)`.
    /// `isActive`: el del canal se apaga mientras hay un detalle abierto, para
    /// que no compita con el del detalle (mismo tipo de actividad).
    func bardoHandoff(_ target: DeepLinkTarget?, title: String?, isActive: Bool = true) -> some View {
        modifier(BardoHandoffModifier(target: target, title: title, isActive: isActive))
    }
}

private struct BardoHandoffModifier: ViewModifier {
    let target: DeepLinkTarget?
    let title: String?
    let isActive: Bool
    @Environment(ChannelSpace.self) private var space: ChannelSpace?

    func body(content: Content) -> some View {
        content.userActivity(BardoConfig.viewActivityType, isActive: isActive && space != nil) { activity in
            guard let space else { return }
            let channel = space.channel
            activity.title = title ?? "#\(space.channelName)"
            activity.webpageURL = BardoLinks.webChannelURL(guildID: channel.guildId, channelID: channel.channelId, target: target)
            activity.userInfo = ["url": BardoLinks.appURL(guildID: channel.guildId, channelID: channel.channelId, target: target).absoluteString]
            activity.isEligibleForHandoff = true
            activity.isEligibleForPrediction = true
            activity.isEligibleForSearch = false
            activity.targetContentIdentifier = channel.id
        }
    }
}

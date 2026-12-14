import Foundation

// Enlaces que abren Bardo en un canal y, si se pide, en un destino dentro de él.
//
// Formatos aceptados (todos con ids validados):
// - Web, el mismo que copia «Compartir enlace» (web/web-session.js, webChannelUrl):
//   https://<origen>/?guild=<id>&channel=<id>&document=<destino>
//   Sin Universal Links (falta el Team ID de Apple) iOS abre estos en Safari;
//   llegan a la app si se pegan, desde Handoff o cuando se publique el AASA
//   (plantilla y pasos en `UniversalLinks` más abajo).
// - Esquema propio: bardo-ios://open?guild=<id>&channel=<id>&document=<destino>
//   («bardo-ios-demo» en Bardo Demo). La vuelta del inicio de sesión,
//   bardo-ios://oauth/callback, la recibe ASWebAuthenticationSession: aquí se ignora.
// - Acciones de la app (atajos, widgets, actividades en vivo):
//   bardo-ios://new/document|task|meeting|voice-note[?guild&channel],
//   bardo-ios://voice[/<idNota>], bardo-ios://servers, bardo-ios://switch.

/// Destino dentro de un canal, con la misma gramática que los botones «Abrir»
/// de Discord (custom_id `bardo:open:<destino>`, main.jsx requestedRouteType).
enum DeepLinkTarget: Hashable, Sendable {
    case home
    case docs
    case planner
    case meeting(String)
    case kanban
    case task(String)
    /// «new-doc» o «new-doc:<título>».
    case newDocument(title: String?)
    /// «edit:<idDocumento>».
    case editDocument(String)
    /// Cualquier otro valor es el id de un documento.
    case document(String)

    static let openPrefix = "bardo:open:"
    static let maxIDLength = 128
    static let maxTitleLength = 200

    /// Lee un destino; acepta también el prefijo `bardo:open:` (web-session.js, launchCustomId).
    init?(raw: String) {
        var value = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if value.hasPrefix(Self.openPrefix) {
            value = String(value.dropFirst(Self.openPrefix.count)).trimmingCharacters(in: .whitespaces)
        }
        guard !value.isEmpty else { return nil }
        switch value {
        case "home": self = .home
        case "docs": self = .docs
        case "planner": self = .planner
        case "kanban": self = .kanban
        case "new-doc": self = .newDocument(title: nil)
        default:
            if let id = Self.suffix(value, "planner-session:") {
                self = .meeting(id)
            } else if let id = Self.suffix(value, "kanban-card:") {
                self = .task(id)
            } else if value.hasPrefix("new-doc:") {
                let title = String(value.dropFirst("new-doc:".count)).trimmingCharacters(in: .whitespacesAndNewlines)
                self = .newDocument(title: title.isEmpty ? nil : String(title.prefix(Self.maxTitleLength)))
            } else if let id = Self.suffix(value, "edit:") {
                self = .editDocument(id)
            } else if value.hasPrefix("planner") || value.hasPrefix("kanban") || value.hasPrefix("edit:") {
                // Variantes que no existen (planner-x, kanban-card: vacío…): nada.
                return nil
            } else if DeepLink.isValidTargetID(value) {
                self = .document(value)
            } else {
                return nil
            }
        }
    }

    private static func suffix(_ value: String, _ prefix: String) -> String? {
        guard value.hasPrefix(prefix) else { return nil }
        let id = String(value.dropFirst(prefix.count))
        return DeepLink.isValidTargetID(id) ? id : nil
    }

    /// El valor de `document=` (y del custom_id sin el prefijo).
    var rawValue: String {
        switch self {
        case .home: "home"
        case .docs: "docs"
        case .planner: "planner"
        case .meeting(let id): "planner-session:\(id)"
        case .kanban: "kanban"
        case .task(let id): "kanban-card:\(id)"
        case .newDocument(let title): title.map { "new-doc:\($0)" } ?? "new-doc"
        case .editDocument(let id): "edit:\(id)"
        case .document(let id): id
        }
    }

    /// custom_id equivalente, para la cabecera x-bardo-custom-id.
    var customID: String { Self.openPrefix + rawValue }

    /// Qué es, para «Compartir enlace» y los avisos.
    var shareKind: ShareKind? {
        switch self {
        case .document, .editDocument: .document
        case .meeting: .meeting
        case .task: .task
        default: nil
        }
    }
}

/// Acciones propias de la app (Atajos, accesos rápidos, widgets): no existen en la web.
enum AppDestination: Hashable, Sendable {
    case target(DeepLinkTarget)
    case newTask
    case newMeeting
    case recordVoiceNote
    /// Notas de voz; con id, la nota.
    case voiceNote(String?)
}

/// Canal pedido por un enlace: solo ids; los nombres llegan al abrirlo.
struct ChannelAddress: Hashable, Sendable {
    let guildId: String
    let channelId: String

    var id: String { "\(guildId)/\(channelId)" }
}

/// Qué pide un enlace, un atajo o una notificación.
enum AppRoute: Hashable, Sendable {
    /// Un canal concreto y, si se pide, un destino dentro de él.
    case open(ChannelAddress, AppDestination?)
    /// En el canal abierto o, si no hay, en el último usado.
    case current(AppDestination?)
    case servers
    case quickSwitcher
}

enum DeepLink {
    /// Ids de Discord y de Bardo en enlaces: ^[\w-]{1,64}$ con \w ASCII, como la web.
    static func isValidID(_ value: String) -> Bool {
        !value.isEmpty && value.count <= 64 && value.unicodeScalars.allSatisfy(isWordOrDash)
    }

    /// Destinos (ids de documento, tarea o reunión): hasta 128 de [\w:-].
    static func isValidTargetID(_ value: String) -> Bool {
        !value.isEmpty && value.count <= DeepLinkTarget.maxIDLength
            && value.unicodeScalars.allSatisfy { isWordOrDash($0) || $0 == ":" }
    }

    private static func isWordOrDash(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar {
        case "a"..."z", "A"..."Z", "0"..."9", "_", "-": true
        default: false
        }
    }

    /// Lee un enlace. `webHosts`: dominios de Bardo en la web; `schemes`: el esquema propio de esta app.
    static func route(
        from url: URL,
        webHosts: Set<String> = BardoLinks.webHosts,
        schemes: Set<String> = [BardoConfig.appURLScheme]
    ) -> AppRoute? {
        guard let scheme = url.scheme?.lowercased() else { return nil }
        // Como URLSearchParams: «+» es un espacio (la web codifica así «new-doc:<título>»).
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedQueryItems ?? []
        func value(_ name: String) -> String? {
            guard let raw = items.first(where: { $0.name == name })?.value else { return nil }
            let decoded = raw.replacingOccurrences(of: "+", with: " ").removingPercentEncoding ?? raw
            return decoded.trimmingCharacters(in: .whitespaces)
        }

        if scheme == "https" || scheme == "http" {
            guard let host = url.host()?.lowercased(), webHosts.contains(host) else { return nil }
            let path = url.path()
            guard path.isEmpty || path == "/" else { return nil }
            return channelRoute(guild: value("guild"), channel: value("channel"), document: value("document"))
        }

        guard schemes.contains(scheme) else { return nil }
        let host = url.host()?.lowercased() ?? ""
        let segments = url.pathComponents.filter { $0 != "/" }
        switch host {
        case "open":
            return channelRoute(guild: value("guild"), channel: value("channel"), document: value("document"))
        case "servers":
            return .servers
        case "switch":
            return .quickSwitcher
        case "voice":
            let note = segments.first.flatMap { isValidTargetID($0) ? $0 : nil }
            return .current(.voiceNote(note))
        case "new":
            let destination: AppDestination? = switch segments.first {
            case "document": .target(.newDocument(title: nil))
            case "task": .newTask
            case "meeting": .newMeeting
            case "voice-note": .recordVoiceNote
            default: nil
            }
            guard let destination else { return nil }
            if let guild = value("guild"), let channel = value("channel") {
                guard isValidID(guild), isValidID(channel) else { return nil }
                return .open(ChannelAddress(guildId: guild, channelId: channel), destination)
            }
            return .current(destination)
        default:
            // «oauth» (la vuelta del inicio de sesión) y cualquier otra cosa.
            return nil
        }
    }

    private static func channelRoute(guild: String?, channel: String?, document: String?) -> AppRoute? {
        guard let guild, let channel, isValidID(guild), isValidID(channel) else { return nil }
        let address = ChannelAddress(guildId: guild, channelId: channel)
        // Un destino ilegible no invalida el canal: se abre en Inicio.
        let target = document.flatMap { $0.isEmpty ? nil : DeepLinkTarget(raw: $0) }
        return .open(address, target.map(AppDestination.target))
    }
}

// MARK: Resolución con el servidor

/// Un enlace a algo que la persona no puede ver (docs-api.js, deniedLaunchKind):
/// el servidor dice qué era, nunca dónde está.
enum LaunchDeniedKind: String, Sendable {
    case doc, meeting, task

    /// Mismo texto que la web (App.jsx, LaunchNoticeDialog).
    var title: String {
        switch self {
        case .doc: "No tienes acceso a este documento"
        case .meeting: "No tienes acceso a esta reunión"
        case .task: "No tienes acceso a esta tarea"
        }
    }

    static let message = "Bardo solo te muestra lo que puedes ver en Discord. Pídele a quien te envió el enlace que te dé acceso."
}

/// Lo que devuelve GET /api/docs?initial=1 con la cabecera x-bardo-custom-id.
struct LaunchContext: Decodable, Equatable, Sendable {
    var contextDocumentId: String?
    var launchTarget: String?
    var launchDenied: String?
    var canViewChannel: Bool?

    init(contextDocumentId: String? = nil, launchTarget: String? = nil, launchDenied: String? = nil, canViewChannel: Bool? = nil) {
        self.contextDocumentId = contextDocumentId
        self.launchTarget = launchTarget
        self.launchDenied = launchDenied
        self.canViewChannel = canViewChannel
    }

    enum CodingKeys: String, CodingKey { case contextDocumentId, launchTarget, launchDenied, canViewChannel }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        contextDocumentId = try? c.decodeIfPresent(String.self, forKey: .contextDocumentId)
        launchTarget = try? c.decodeIfPresent(String.self, forKey: .launchTarget)
        launchDenied = try? c.decodeIfPresent(String.self, forKey: .launchDenied)
        canViewChannel = try? c.decodeIfPresent(Bool.self, forKey: .canViewChannel)
    }
}

enum LaunchResolution {
    /// Dónde aterrizar, igual que production-bridge.js: un destino negado va a
    /// Inicio con aviso; «home» del servidor (un /bardo reciente) manda sobre un
    /// destino viejo; sin destino pedido, se usa el que guardó Discord.
    static func resolve(requested: DeepLinkTarget?, context: LaunchContext) -> (target: DeepLinkTarget?, denied: LaunchDeniedKind?) {
        let denied = context.launchDenied.flatMap(LaunchDeniedKind.init(rawValue:))
        var custom = denied == nil ? requested : nil
        if let launch = context.launchTarget, !launch.isEmpty, launch == "home" || custom == nil {
            custom = DeepLinkTarget(raw: launch)
        }
        return (custom, denied)
    }
}

// MARK: Universal Links (pendiente)

/// Universal Links: hoy no es posible porque falta el Team ID de Apple
/// (DEVELOPMENT_TEAM está vacío en project.yml). Pasos cuando exista:
/// 1. Publicar activity-app/public/.well-known/apple-app-site-association
///    (sin extensión) con:
///    {"applinks":{"details":[{"appIDs":["<TEAMID>.app.bardo.ios"],
///      "components":[{"/":"/","?":{"guild":"*","channel":"*"}}]}]}}
///    y en activity-app/public/_headers:
///    /.well-known/apple-app-site-association
///      Content-Type: application/json
/// 2. En project.yml, target Bardo: entitlements con
///    com.apple.developer.associated-domains = [applinks:<host de BardoConfig.origin>].
/// La app ya los atiende: `.onContinueUserActivity(NSUserActivityTypeBrowsingWeb)`
/// (BardoApp) pasa la URL por `DeepLink.route(from:)`.
enum UniversalLinks {}

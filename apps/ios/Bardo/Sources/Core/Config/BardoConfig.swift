import Foundation

/// Configuración fija de la app. Es un cliente OAuth de primera parte del mismo
/// servidor que usa Bardo Desktop (ver migrations/0024_ios_app.sql).
enum BardoConfig {
    static let productionOrigin = URL(string: "https://bardo-discord.bardo-discord.workers.dev")!
    static let clientID = "bardo_ios"
    static let scopes = "bardo:read bardo:write bardo:share bardo:app"
    static let callbackScheme = "bardo-ios"
    static let redirectURI = "bardo-ios://oauth/callback"
    /// Esquema de los enlaces que abren esta app (actividades en vivo, widgets).
    /// «Bardo Demo» usa uno propio para no abrir la app real (ver project.yml).
    static var appURLScheme: String {
        #if BARDO_DEMO
        "bardo-ios-demo"
        #else
        callbackScheme
        #endif
    }
    /// Página de Discord para invitar al bot (la misma que muestran la web y el escritorio).
    static let installURL = URL(string: "https://discord.com/oauth2/authorize?client_id=1539704001535156254")!

    /// Versión del contrato de /api/app/* que entiende esta app (versionInfo().api
    /// en src/app-api.js). Si el servidor anuncia una mayor, hay que actualizar.
    static let knownAPIVersion = 1

    /// Ficha de Bardo en el App Store. TODO: completar al publicar la app; sin
    /// ella, la pantalla de actualización ofrece abrir Bardo en el navegador.
    static let appStoreURL: URL? = nil

    /// Servidor MCP de Bardo para agentes de IA (mismo origen que la web; web/mcp-setup.js).
    static var mcpURL: URL { origin.appending(path: "mcp") }

    /// Tipo de NSUserActivity de lo que se está viendo (Handoff y Siri). Va en
    /// NSUserActivityTypes de project.yml.
    static let viewActivityType = "app.bardo.view"

    /// Tarea en segundo plano que renueva la sesión y los recordatorios (BGTaskSchedulerPermittedIdentifiers).
    static var backgroundRefreshIdentifier: String {
        #if BARDO_DEMO
        "app.bardo.ios.demo.refresh"
        #else
        "app.bardo.ios.refresh"
        #endif
    }

    /// Versión instalada (CFBundleShortVersionString).
    static var appVersion: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.0.0"
    }

    /// Origen de la API. En Debug se puede apuntar a `wrangler dev` con la
    /// variable de entorno BARDO_ORIGIN, siempre https o loopback.
    static let origin: URL = {
        #if DEBUG
        if let raw = ProcessInfo.processInfo.environment["BARDO_ORIGIN"], let url = allowedOrigin(raw) {
            return url
        }
        #endif
        return productionOrigin
    }()

    static func allowedOrigin(_ raw: String) -> URL? {
        guard let url = URL(string: raw.trimmingCharacters(in: .whitespaces)),
              let scheme = url.scheme, let host = url.host() else { return nil }
        let loopback = ["localhost", "127.0.0.1", "::1"].contains(host)
        guard scheme == "https" || (scheme == "http" && loopback) else { return nil }
        var components = URLComponents()
        components.scheme = scheme
        components.host = host
        components.port = url.port
        return components.url
    }

    /// Modo demostración con datos de ejemplo, sin cuenta de Discord ni red.
    /// La app «Bardo Demo» (target BardoDemo) siempre lo usa; la app real
    /// solo en Debug y con el argumento `-BardoDemo`.
    static var isDemo: Bool {
        #if BARDO_DEMO
        true
        #elseif DEBUG
        ProcessInfo.processInfo.arguments.contains("-BardoDemo")
        #else
        false
        #endif
    }
}

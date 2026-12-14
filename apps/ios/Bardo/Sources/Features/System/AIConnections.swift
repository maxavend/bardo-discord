import Foundation

/// Una autorización OAuth activa de la cuenta (GET /api/app/connections):
/// {id, clientId, clientName, firstParty, scopes, createdAt, lastUsedAt, current}.
struct AIConnection: Decodable, Identifiable, Hashable, Sendable {
    let id: String
    var clientId: String?
    var clientName: String
    var firstParty: Bool
    var scopes: [String]
    var createdAt: String?
    var lastUsedAt: String?
    /// La autorización de este iPhone: revocarla cierra la sesión.
    var current: Bool

    init(id: String, clientId: String? = nil, clientName: String, firstParty: Bool = false, scopes: [String],
         createdAt: String? = nil, lastUsedAt: String? = nil, current: Bool = false) {
        self.id = id
        self.clientId = clientId
        self.clientName = clientName
        self.firstParty = firstParty
        self.scopes = scopes
        self.createdAt = createdAt
        self.lastUsedAt = lastUsedAt
        self.current = current
    }

    enum CodingKeys: String, CodingKey { case id, clientId, clientName, firstParty, scopes, createdAt, lastUsedAt, current }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        clientId = try? c.decodeIfPresent(String.self, forKey: .clientId)
        clientName = (try? c.decodeIfPresent(String.self, forKey: .clientName)) ?? "Cliente sin nombre"
        firstParty = (try? c.decodeIfPresent(Bool.self, forKey: .firstParty)) ?? false
        scopes = (try? c.decodeIfPresent([String].self, forKey: .scopes)) ?? []
        createdAt = try? c.decodeIfPresent(String.self, forKey: .createdAt)
        lastUsedAt = try? c.decodeIfPresent(String.self, forKey: .lastUsedAt)
        current = (try? c.decodeIfPresent(Bool.self, forKey: .current)) ?? false
    }
}

struct AIConnectionsResponse: Decodable {
    let connections: [AIConnection]

    enum CodingKeys: String, CodingKey { case connections }

    init(connections: [AIConnection]) { self.connections = connections }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        connections = try c.decode(Lossy<AIConnection>.self, forKey: .connections).items
    }
}

/// DELETE /api/app/connections/:id → {ok, current}.
struct RevokedConnection: Decodable, Sendable {
    var ok: Bool
    var current: Bool?
}

/// Textos de la lista (web/WebConnectionsDialog.jsx).
enum AIConnectionFormat {
    /// Etiquetas de los permisos. «bardo:app» dice desde qué app, para no llamar
    /// «escritorio» a la autorización de este iPhone.
    static func scopeLabel(_ scope: String, clientId: String?) -> String {
        switch scope {
        case "bardo:read": "Leer"
        case "bardo:write": "Crear y editar"
        case "bardo:share": "Publicar y borrar"
        case "bardo:app":
            switch clientId {
            case "bardo_ios": "Acceso desde la app de iPhone"
            case "bardo_desktop": "Acceso desde la app de escritorio"
            default: "Acceso desde las apps de Bardo"
            }
        default: scope
        }
    }

    static func scopes(_ connection: AIConnection) -> String {
        connection.scopes.map { scopeLabel($0, clientId: connection.clientId) }.joined(separator: " · ")
    }

    /// Fecha y hora como Intl 'es' {dateStyle: medium, timeStyle: short}.
    static func date(_ iso: String?, timeZone: TimeZone = .current) -> String? {
        guard let date = BardoDates.parseISO(iso) else { return nil }
        var style = Date.FormatStyle(date: .abbreviated, time: .shortened, locale: Locale(identifier: "es"), timeZone: timeZone)
        style.locale = Locale(identifier: "es")
        return date.formatted(style)
    }

    struct Row: Identifiable, Hashable {
        let connection: AIConnection
        let created: String?
        /// Últimos 8 caracteres del id, solo para distinguir autorizaciones iguales.
        let reference: String?
        /// «fecha · referencia» cuando el cliente se repite (para VoiceOver y avisos).
        let detail: String
        var id: String { connection.id }
    }

    /// Port de connectionDetails: si un cliente tiene varias autorizaciones, se
    /// distinguen por fecha y, si también coincide, por la referencia.
    static func rows(_ connections: [AIConnection], timeZone: TimeZone = .current) -> [Row] {
        var names: [String: Int] = [:]
        var dates: [String: Int] = [:]
        let prepared = connections.map { connection -> (AIConnection, String?, String) in
            let created = date(connection.createdAt, timeZone: timeZone)
            let key = "\(connection.clientName)\u{1F}\(created ?? "")"
            names[connection.clientName, default: 0] += 1
            dates[key, default: 0] += 1
            return (connection, created, key)
        }
        return prepared.map { connection, created, key in
            let duplicate = (names[connection.clientName] ?? 0) > 1
            let reference = duplicate && (created == nil || (dates[key] ?? 0) > 1) ? String(connection.id.suffix(8)) : nil
            let detail = duplicate ? [created, reference].compactMap { $0 }.joined(separator: " · ") : ""
            return Row(connection: connection, created: created, reference: reference, detail: detail)
        }
    }
}

/// «Conectar un agente»: prompt y comandos para registrar el servidor MCP de
/// Bardo en un cliente de IA. Port exacto de web/mcp-setup.js.
enum MCPSetup {
    enum Client: String, CaseIterable, Identifiable, Sendable {
        case codex, claude, other

        var id: String { rawValue }

        /// Etiquetas de la web (CLIENTS).
        var label: String {
            switch self {
            case .codex: "Codex"
            case .claude: "Claude Code"
            case .other: "Otro cliente"
            }
        }
    }

    struct Setup: Equatable, Sendable {
        let prompt: String
        /// Vacío para «Otro cliente».
        let commands: String
    }

    static func make(_ client: Client, url: String) -> Setup {
        let name = switch client {
        case .codex: "Codex"
        case .claude: "Claude Code"
        case .other: "este cliente"
        }
        let register = switch client {
        case .codex: "codex mcp add bardo --url \(url)"
        case .claude: "claude mcp add --transport http bardo \(url)"
        case .other: ""
        }
        let setup: String
        if register.isEmpty {
            setup = "Agrega un servidor remoto con transporte Streamable HTTP y autenticación OAuth usando la configuración de este cliente."
        } else {
            setup = "Si falta el servidor, ejecuta `\(register)`. " + (client == .codex
                ? "Si necesita autorización, ejecuta `codex mcp login bardo`."
                : "Para autorizarlo, abre /mcp en Claude Code y elige Bardo.")
        }
        let prompt = [
            "Conecta Bardo a \(name) mediante MCP. La dirección del servidor es \(url).",
            "Comprueba primero si esta dirección ya está configurada, incluso mediante el plugin de Bardo. Reutiliza esa conexión. \(setup) Si el nombre bardo corresponde a otra dirección, elige un nombre libre y sustitúyelo en los comandos antes de ejecutarlos.",
            "Cuando se abra la autorización de Bardo, déjame elegir los permisos en el navegador. Para verificar la conexión basta lectura.",
            "Una vez autorizado, descubre las herramientas de Bardo y llama a connection_status sin argumentos. Dime si la conexión está autenticada y qué permisos tiene. Si el cliente necesita recargar la sesión o falla algún paso, dime dónde quedó y cómo continuarlo. Esta comprobación solo requiere consultar el estado de la conexión.",
        ].joined(separator: "\n\n")
        return Setup(prompt: prompt, commands: register)
    }

    /// Indicación bajo el selector (WebConnectionsDialog.jsx).
    static func pasteHint(_ client: Client) -> String {
        "Pega el prompt en \(client == .other ? "tu agente" : client.label). Si Bardo te pide autorización, elige los permisos en el navegador."
    }

    /// Paso siguiente según el cliente (configuración manual).
    static func followUp(_ client: Client) -> String? {
        switch client {
        case .codex: "Si la conexión sigue pendiente de autorización, ejecuta `codex mcp login bardo` y sigue el enlace de Bardo."
        case .claude: "Después de ejecutar el comando, abre `/mcp` en Claude Code, selecciona Bardo y sigue el enlace para autorizarlo."
        case .other: nil
        }
    }

    static let manualOtherHint = "En los ajustes MCP de tu cliente, añade un servidor remoto con transporte Streamable HTTP, pega la URL y elige OAuth. Abre el enlace que te muestre para revisar y autorizar los permisos."
}

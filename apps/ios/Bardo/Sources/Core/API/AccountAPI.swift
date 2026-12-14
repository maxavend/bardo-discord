import Foundation
import SwiftUI

/// Lo que las pantallas necesitan del servidor fuera de un canal: el directorio
/// de servidores y canales, y abrir un canal. Hay una implementación real
/// (`LiveBardoAPI`) y, en Debug, una de demostración con datos de ejemplo
/// (`DemoBardoAPI`, en Core/Demo/DemoAccount.swift).
protocol BardoAPI {
    /// Directorio ligero: servidores, y canales solo de los recientes.
    func directory(recentGuildIDs: [String]) async throws -> ChannelDirectory
    /// Un servidor con sus canales (permisos consultados sin caché), o nil si ya no hay acceso.
    func guild(_ id: String) async throws -> Guild?
    func channelContent(guildID: String) async throws -> ChannelContentSummary
    /// Abre un canal: pide su token (24 h) y devuelve el cliente de contenido.
    func openChannel(_ channel: ChannelRef) async throws -> any ChannelAPI
    /// Todos los servidores con todos sus canales (selector rápido «Ir a un canal»,
    /// como DesktopShell.jsx). Más pesado que el directorio: solo al abrirlo.
    func allChannels() async throws -> ChannelDirectory
    /// Versión mínima y más reciente de la app (pública, sin sesión).
    func version() async throws -> AppVersionInfo
    /// Conexiones de IA de la cuenta.
    func connections() async throws -> [AIConnection]
    /// Revoca una conexión. `current` dice si era la de este iPhone (y la sesión terminó).
    func revokeConnection(id: String) async throws -> RevokedConnection
}

// MARK: Implementación real

struct LiveBardoAPI: BardoAPI {
    let session: SessionStore

    func directory(recentGuildIDs: [String]) async throws -> ChannelDirectory {
        var query = [URLQueryItem(name: "directory", value: "1")]
        if !recentGuildIDs.isEmpty {
            query.append(URLQueryItem(name: "recent", value: recentGuildIDs.prefix(5).joined(separator: ",")))
        }
        return try await session.get("channels", query: query)
    }

    func guild(_ id: String) async throws -> Guild? {
        let directory: ChannelDirectory = try await session.get("channels", query: [URLQueryItem(name: "guild_id", value: id)])
        return directory.guilds.first { $0.id == id }
    }

    func channelContent(guildID: String) async throws -> ChannelContentSummary {
        try await session.get("channel-content", query: [URLQueryItem(name: "guild_id", value: guildID)])
    }

    func openChannel(_ channel: ChannelRef) async throws -> any ChannelAPI {
        let connection = ChannelConnection(session: session, channel: channel)
        try await connection.mint()
        return connection
    }

    func allChannels() async throws -> ChannelDirectory {
        try await session.get("channels")
    }

    func version() async throws -> AppVersionInfo {
        try await session.getPublic("version")
    }

    func connections() async throws -> [AIConnection] {
        let response: AIConnectionsResponse = try await session.get("connections")
        return response.connections
    }

    func revokeConnection(id: String) async throws -> RevokedConnection {
        guard DeepLink.isValidID(id) else { throw BardoError.server(status: 404, code: "not_found", message: "Esta conexión ya no existe.") }
        return try await session.delete("connections/\(id)")
    }
}

/// Servidor en uso. Por defecto no hay ninguno: cualquier llamada pide iniciar sesión.
struct DisconnectedAPI: BardoAPI {
    func directory(recentGuildIDs: [String]) async throws -> ChannelDirectory { throw BardoError.sessionEnded }
    func guild(_ id: String) async throws -> Guild? { throw BardoError.sessionEnded }
    func channelContent(guildID: String) async throws -> ChannelContentSummary { throw BardoError.sessionEnded }
    func openChannel(_ channel: ChannelRef) async throws -> any ChannelAPI { throw BardoError.sessionEnded }
    func allChannels() async throws -> ChannelDirectory { throw BardoError.sessionEnded }
    func version() async throws -> AppVersionInfo { throw BardoError.offline }
    func connections() async throws -> [AIConnection] { throw BardoError.sessionEnded }
    func revokeConnection(id: String) async throws -> RevokedConnection { throw BardoError.sessionEnded }
}

extension EnvironmentValues {
    @Entry var bardoAPI: any BardoAPI = DisconnectedAPI()
}

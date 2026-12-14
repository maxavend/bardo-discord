import Foundation

/// Personas y roles del canal (GET api/discord/channel-context y
/// GET api/discord/members). Lo usan Tareas (responsable) y Reuniones
/// (participantes, responsables de acuerdos). Dueño: equipo de Tareas.
protocol MembersAPI {
    /// Directorio de personas y roles que el canal puede ver.
    func memberDirectory() async throws -> MemberDirectory
    /// Búsqueda en el servidor cuando el directorio está incompleto (2 a 100 caracteres).
    func searchMembers(query: String) async throws -> MemberSearchResult
}

extension ChannelConnection: MembersAPI {
    func memberDirectory() async throws -> MemberDirectory {
        try await get("api/discord/channel-context")
    }

    func searchMembers(query: String) async throws -> MemberSearchResult {
        // Sin reintentos automáticos: un 429 lo maneja el selector (cuenta regresiva
        // con retryAfter) y una búsqueda vieja no debe repetirse sola.
        try await get("api/discord/members", query: [URLQueryItem(name: "query", value: query)], retry: .none)
    }
}

#if DEBUG || BARDO_DEMO
import Foundation

/// Personas de la demo. Dueño: equipo de Tareas. Son las mismas de las
/// semillas (`DemoStore.members`), así el responsable de una tarea coincide.
/// En #general el directorio está incompleto (servidor grande): ahí se busca
/// en el «servidor», con su límite de velocidad.
extension DemoChannelAPI: MembersAPI {
    func memberDirectory() async throws -> MemberDirectory {
        try await DemoStore.latency(150)
        let everyone = DemoMembers.all
        if channelID == "c-general" {
            return MemberDirectory(members: Array(everyone.prefix(3)), roles: DemoMembers.roles,
                                   memberDirectory: .init(mode: "search", complete: false))
        }
        return MemberDirectory(members: everyone, roles: DemoMembers.roles, memberDirectory: .init(mode: "list", complete: true))
    }

    func searchMembers(query: String) async throws -> MemberSearchResult {
        let trimmed = query.trimmingCharacters(in: .whitespaces)
        guard (2...100).contains(trimmed.count) else {
            throw DemoStore.kanbanError(400, "invalid_query", "Escribe entre 2 y 100 caracteres para buscar por nombre o apodo.")
        }
        if let wait = DemoMembers.searchWait() {
            throw BardoError.server(status: 429, code: "rate_limited", message: "Estás buscando muy rápido. Espera unos segundos.",
                                    detail: ServerErrorDetail(retryAfter: wait, payload: nil))
        }
        try await DemoStore.latency(350)
        let found = (DemoMembers.all + DemoMembers.server).filter { member in
            [member.globalName, member.username].compactMap { $0 }.contains { $0.localizedStandardContains(trimmed) }
        }
        return MemberSearchResult(members: Array(found.prefix(25)), truncated: found.count > 25, available: true)
    }
}

@MainActor
enum DemoMembers {
    static var all: [DiscordMember] {
        DemoStore.members
            .sorted { $0.value < $1.value }
            .map { id, name in
                DiscordMember(id: id, username: name.lowercased().folding(options: .diacriticInsensitive, locale: nil)
                    .replacingOccurrences(of: " ", with: "."), globalName: name, tag: "@\(name)", roles: roles(for: id))
            }
    }

    /// Personas del «servidor» que no están en la lista del canal (solo por búsqueda).
    static let server: [DiscordMember] = [
        DiscordMember(id: "u-antonia", username: "antonia.vera", globalName: "Antonia Vera", tag: "@Antonia Vera"),
        DiscordMember(id: "u-benjamin", username: "benja", globalName: "Benjamín Rojas", tag: "@Benjamín Rojas"),
        DiscordMember(id: "u-catalina", username: "cata.m", globalName: "Catalina Muñoz", tag: "@Catalina Muñoz"),
    ]

    static let roles: [DiscordRole] = [
        DiscordRole(id: "r-diseno", name: "Diseño", tag: "@Diseño", color: "#5865F2", position: 3, memberCount: 3),
        DiscordRole(id: "r-dev", name: "Desarrollo", tag: "@Desarrollo", color: "#57F287", position: 2, memberCount: 4),
        DiscordRole(id: "r-lideres", name: "Líderes de proyecto", tag: "@Líderes", color: "#FEE75C", position: 1, memberCount: 2),
    ]

    private static func roles(for id: String) -> [String] {
        switch id {
        case "demo-user", "u-valentina", "u-javiera": ["r-diseno"]
        case "u-tomas", "u-matias", "u-diego", "u-rodrigo": ["r-dev"]
        default: ["r-lideres"]
        }
    }

    /// Como el Worker: búsquedas demasiado seguidas reciben 429 con la espera.
    private static var recent: [Date] = []
    static func searchWait(now: Date = Date()) -> TimeInterval? {
        recent = recent.filter { now.timeIntervalSince($0) < 3 }
        guard recent.count < 4 else { return 3 - now.timeIntervalSince(recent[0]) }
        recent.append(now)
        return nil
    }
}
#endif

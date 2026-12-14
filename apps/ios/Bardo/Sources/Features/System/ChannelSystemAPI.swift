import Foundation

/// Lo que el sistema pide dentro de un canal abierto y no es de un módulo:
/// comprobar el acceso y resolver el destino de un enlace. Es un protocolo
/// aparte (no forma parte de `ChannelAPI`): `ChannelSpace` lo usa si la
/// conexión lo implementa, así ningún otro equipo tiene que tocar nada.
protocol ChannelSystemAPI {
    /// HEAD /api/discord/channel-context: 200 si la persona aún ve el canal en
    /// Discord (sin caché de permisos), 403 si no, 401 con el token vencido
    /// (src/planner-api.js). Lanza el error tal cual.
    func checkChannelAccess() async throws
    /// GET /api/docs?initial=1 con x-bardo-custom-id: el destino que vale para
    /// esta persona (`launchTarget`, `contextDocumentId`, `launchDenied`).
    /// Solo se llama con un enlace explícito: sin cabecera, el servidor
    /// consumiría el destino que Discord guardó para la Activity.
    func resolveLaunch(_ target: DeepLinkTarget) async throws -> LaunchContext
}

extension ChannelConnection: ChannelSystemAPI {
    func checkChannelAccess() async throws {
        // Sin reintentos: la revisión es periódica y un fallo de red no dice nada.
        _ = try await sendForData("HEAD", "api/discord/channel-context", body: Optional<String>.none, accept: "application/json", retry: RetryPolicy.none)
    }

    func resolveLaunch(_ target: DeepLinkTarget) async throws -> LaunchContext {
        try await get(
            "api/docs",
            query: [URLQueryItem(name: "initial", value: "1"), URLQueryItem(name: "summary", value: "1")],
            headers: ["x-bardo-custom-id": target.customID],
            retry: .interactive
        )
    }
}

#if DEBUG || BARDO_DEMO
extension DemoChannelAPI: ChannelSystemAPI {
    func checkChannelAccess() async throws {
        try await DemoStore.latency(120)
        // Demo: «-BardoDemoLostAccess <idCanal>» simula perder el acceso a ese canal.
        let arguments = ProcessInfo.processInfo.arguments
        if let index = arguments.firstIndex(of: "-BardoDemoLostAccess"), arguments.indices.contains(index + 1),
           arguments[index + 1] == channelID {
            throw BardoError.server(status: 403, code: "forbidden", message: "Ya no tienes acceso a este canal de Discord.")
        }
    }

    func resolveLaunch(_ target: DeepLinkTarget) async throws -> LaunchContext {
        try await DemoStore.latency(200)
        return DemoStore.shared.launchContext(for: target, in: channelID)
    }
}

extension DemoStore {
    /// Igual que docs-api.js: un enlace a algo de otro canal del mismo servidor
    /// se niega (sin decir dónde está); lo del canal abre su documento.
    func launchContext(for target: DeepLinkTarget, in channelID: String) -> LaunchContext {
        let guildChannels = DemoBardoAPI.guilds.first { ($0.channels ?? []).contains { $0.id == channelID } }?.channels?.map(\.id) ?? []
        func elsewhere<T>(_ table: [String: [T]], _ match: (T) -> Bool) -> Bool {
            guildChannels.contains { $0 != channelID && (table[$0] ?? []).contains(where: match) }
        }
        switch target {
        case .meeting(let id):
            if (planner.meetings[channelID] ?? []).contains(where: { $0.id == id }) { return LaunchContext(canViewChannel: true) }
            return elsewhere(planner.meetings, { $0.id == id })
                ? LaunchContext(launchTarget: "home", launchDenied: "meeting", canViewChannel: true)
                : LaunchContext(canViewChannel: true)
        case .task(let id):
            if (kanban.cards[channelID] ?? []).contains(where: { $0.id == id }) { return LaunchContext(canViewChannel: true) }
            return elsewhere(kanban.cards, { $0.id == id })
                ? LaunchContext(launchTarget: "home", launchDenied: "task", canViewChannel: true)
                : LaunchContext(canViewChannel: true)
        case .document(let id), .editDocument(let id):
            let mine = (docs.documents[channelID] ?? []).contains { $0.id == id }
            if mine {
                if case .editDocument = target {
                    return LaunchContext(contextDocumentId: id, launchTarget: target.rawValue, canViewChannel: true)
                }
                return LaunchContext(contextDocumentId: id, canViewChannel: true)
            }
            return elsewhere(docs.documents, { $0.id == id })
                ? LaunchContext(launchTarget: "home", launchDenied: "doc", canViewChannel: true)
                : LaunchContext(canViewChannel: true)
        default:
            return LaunchContext(canViewChannel: true)
        }
    }
}
#endif

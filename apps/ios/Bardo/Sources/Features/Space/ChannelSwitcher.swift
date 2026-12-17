import SwiftUI
import Observation
import TipKit

extension View {
    /// Avatar con tu panel, en la raíz de cada pestaña. Solo se ve con el
    /// título grande: al bajar y achicarse la barra, se oculta. También aplica
    /// lo que el canal necesita de la cuenta: el tema, el último módulo y la
    /// zona horaria detectada del servidor.
    func channelSwitcher() -> some View {
        modifier(ChannelSwitcherToolbar())
    }
}

/// Si la barra de la pestaña está achicada. Las listas que el detector de scroll
/// no alcanza (como Inicio, dentro de un TimelineView) lo informan con
/// `reportsChannelHeader()`.
@Observable
final class ChannelHeaderState {
    var collapsed = false

    func update(_ isCollapsed: Bool) {
        guard isCollapsed != collapsed else { return }
        collapsed = isCollapsed
    }
}

private struct ChannelSwitcherToolbar: ViewModifier {
    @State private var header = ChannelHeaderState()

    func body(content: Content) -> some View {
        content
            .reportsChannelHeader()
            .environment(header)
            .toolbar {
                // El elemento queda siempre en la barra: quitarlo y ponerlo la
                // hacía saltar. Lo que cambia es el avatar, con un fundido que
                // acompaña al título grande cuando se achica.
                ToolbarItem(placement: .topBarLeading) {
                    CollapsingAvatar(collapsed: header.collapsed)
                }
                // Solo el avatar redondo, sin la cápsula de vidrio detrás.
                .sharedBackgroundVisibility(.hidden)
            }
            .modifier(ShellChannelSync())
    }
}

/// El avatar se desvanece (y se achica un poco, salvo con Reducir movimiento)
/// al pasar la barra a título pequeño; sin toques ni VoiceOver mientras no se ve.
private struct CollapsingAvatar: View {
    let collapsed: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ChannelSwitcherMenu()
            .opacity(collapsed ? 0 : 1)
            .scaleEffect(collapsed && !reduceMotion ? 0.7 : 1)
            .blur(radius: collapsed && !reduceMotion ? 2 : 0)
            .allowsHitTesting(!collapsed)
            .accessibilityHidden(collapsed)
            .animation(reduceMotion ? .linear(duration: 0.15) : .smooth(duration: 0.28), value: collapsed)
    }
}

private struct ChannelHeaderReporter: ViewModifier {
    @Environment(ChannelHeaderState.self) private var header: ChannelHeaderState?

    func body(content: Content) -> some View {
        // Cuánto bajó la lista. Al achicarse el título la lista se reacomoda y el
        // valor retrocede unos puntos: por eso se oculta pasado 28 (mientras el
        // título grande se va) y vuelve bajo 8. Solo se avisa al cruzar un umbral,
        // no en cada cuadro del desplazamiento.
        content.onScrollGeometryChange(for: Bool?.self) { geometry in
            let scrolled = geometry.contentOffset.y + geometry.contentInsets.top
            if scrolled > 28 { return true }
            if scrolled < 8 { return false }
            return nil
        } action: { _, collapsed in
            guard let header, let collapsed else { return }
            header.update(collapsed)
        }
    }
}

extension View {
    /// Avisa al avatar de la barra cuándo se achica el título al bajar.
    func reportsChannelHeader() -> some View {
        modifier(ChannelHeaderReporter())
    }
}

// MARK: Lo que el canal toma de la cuenta

/// Tema, último módulo y zona horaria detectada. Cada pestaña lo lleva, pero
/// cada cosa se hace una sola vez por canal o por ejecución.
private struct ShellChannelSync: ViewModifier {
    @Environment(SessionStore.self) private var session
    @Environment(ChannelRouter.self) private var router: ChannelRouter?
    @Environment(ChannelSpace.self) private var space: ChannelSpace?

    func body(content: Content) -> some View {
        let preferences = PersonalPreferences.shared
        content
            // La raíz también lo aplica (`bardoPersonalPreferences`); aquí cubre el canal.
            .preferredColorScheme(preferences.colorScheme)
            .onChange(of: session.user?.id, initial: true) { _, id in
                preferences.activate(userID: id)
            }
            .onChange(of: router?.tab) { _, tab in
                if let tab { preferences.rememberTab(tab) }
            }
            .task(id: space?.connection != nil) {
                guard let connection = space?.connection else { return }
                await preferences.syncTheme(using: connection)
            }
            .task(id: space?.context?.timeZoneSource) {
                guard let space else { return }
                await ShellSync.shared.reportDetectedTimeZone(for: space)
            }
            .task { BardoTips.configure() }
    }
}

/// Tareas del canal que no son de un módulo y se hacen una vez por servidor.
final class ShellSync {
    static let shared = ShellSync()

    private var reportedGuilds: Set<String> = []
    private var inFlight: Set<String> = []

    /// La primera persona que abre Bardo en un servidor sin zona horaria la
    /// define con la de su dispositivo (reportDetectedTimeZone en la web). Nunca
    /// pisa una ya elegida; sin conexión se intenta en la próxima apertura.
    func reportDetectedTimeZone(for space: ChannelSpace, device: TimeZone = .current) async {
        guard ShellSync.shouldReport(timeZoneSource: space.context?.timeZoneSource),
              let connection = space.connection else { return }
        let guild = space.channel.guildId
        guard !reportedGuilds.contains(guild), !inFlight.contains(guild) else { return }
        inFlight.insert(guild)
        defer { inFlight.remove(guild) }
        do {
            let saved = try await connection.reportDetectedTimeZone(device.identifier)
            reportedGuilds.insert(guild)
            if saved { await space.reloadContext() }
        } catch {
            // Un 4xx no cambia al repetirlo; sin conexión o 5xx, en la próxima apertura.
            if let status = error.asBardoError.status, (400..<500).contains(status), status != 429 {
                reportedGuilds.insert(guild)
            }
        }
    }

    static func shouldReport(timeZoneSource: String?) -> Bool {
        timeZoneSource == "default"
    }
}

// MARK: Tu panel

/// Tu avatar: abre un menú con dónde estás (espacio, canal y servidor), cambiar
/// de canal, los ajustes por alcance, el tema, ayuda y cerrar sesión. Mismo
/// contenido que el menú de perfil y el del espacio en la web (UserMenu.jsx,
/// WorkspaceName.jsx).
struct ChannelSwitcherMenu: View {
    private enum Sheet: Identifiable {
        case servers
        case settings(SettingsPage?)

        var id: String {
            switch self {
            case .servers: "servers"
            case .settings(let page): "settings-\(page.map { "\($0)" } ?? "home")"
            }
        }
    }

    @Environment(SessionStore.self) private var session
    @Environment(RecentChannels.self) private var recents
    @Environment(ChannelSpace.self) private var space: ChannelSpace?
    @State private var sheet: Sheet?
    @State private var confirmSignOut = false

    private let menuTip = ChannelMenuTip()

    var body: some View {
        let profile = session.user.map { ServerProfile.make(user: $0, context: space?.context) }
        Menu {
            menuContent(profile)
        } label: {
            if let profile {
                ProfileAvatar(profile: profile, size: 36)
            } else {
                Image(systemName: "person.crop.circle")
            }
        }
        .accessibilityLabel(profile.map { "Tu perfil y ajustes, \($0.name)" } ?? "Ajustes")
        .accessibilityHint("Cambia de canal, abre los ajustes o elige el tema")
        // El consejo va en línea en Inicio (`ChannelMenuTipRow`): como globo sobre
        // un elemento de la barra pegado a la esquina, el sistema lo dibujaba con
        // las esquinas deformadas junto a la flecha.
        .onChange(of: sheet?.id) { _, id in
            if id != nil { menuTip.invalidate(reason: .actionPerformed) }
        }
        .sheet(item: $sheet) { sheet in
            switch sheet {
            case .servers:
                if let user = session.user {
                    ServersView(user: user, onClose: { self.sheet = nil })
                }
            case .settings(let page):
                SettingsSheet(initialPage: page)
            }
        }
        .confirmationDialog("¿Cerrar sesión en este \(UIDevice.current.localizedModel)?", isPresented: $confirmSignOut, titleVisibility: .visible) {
            Button("Cerrar sesión", role: .destructive) {
                recents.clear()
                Task { await session.signOut() }
            }
        } message: {
            Text("Para volver a entrar tendrás que continuar con Discord.")
        }
    }

    @ViewBuilder
    private func menuContent(_ profile: ServerProfile?) -> some View {
        let preferences = PersonalPreferences.shared
        Section {
            Button {
                sheet = .servers
            } label: {
                Label("Cambiar de canal…", systemImage: "arrow.left.arrow.right")
            }
            if let space, let url = DiscordSlashCommands.discordURL(guildID: space.channel.guildId, channelID: space.channel.channelId) {
                Link(destination: url) {
                    Label("Abrir en Discord", systemImage: "arrow.up.forward.app")
                }
            }
        } header: {
            if let space {
                Text(identityHeader(space))
            } else if let profile {
                Text(profile.name)
            }
        }

        Section("Ajustes") {
            Button { sheet = .settings(.personal) } label: {
                Text("Tus preferencias")
                Text("Al abrir Bardo y tus avisos")
                Image(systemName: "person")
            }
            if let space {
                Button { sheet = .settings(.space) } label: {
                    Text("Este canal")
                    Text("Nombre y avisos de #\(space.channelName)")
                    Image(systemName: "number")
                }
                Button { sheet = .settings(.server) } label: {
                    Text("Todo el servidor")
                    Text("Valores para los canales sin ajuste propio")
                    Image(systemName: "server.rack")
                }
            }
            Picker(selection: Binding(
                get: { preferences.theme },
                set: { theme in
                    Task { await preferences.chooseTheme(theme, using: space?.connection) }
                }
            )) {
                ForEach(ThemePreference.allCases) { theme in
                    Label(theme.label, systemImage: theme.symbol).tag(theme)
                }
            } label: {
                Label("Tema", systemImage: preferences.theme.symbol)
                Text(preferences.theme.label)
            }
            .pickerStyle(.menu)
        }

        Section {
            Button { sheet = .settings(.aiConnections) } label: {
                Label("Conexiones de IA", systemImage: "point.3.connected.trianglepath.dotted")
            }
            Button { sheet = .settings(.help) } label: {
                Label("Ayuda y comandos", systemImage: "questionmark.circle")
            }
            Button { sheet = .settings(.about) } label: {
                Text("Acerca de Bardo")
                Text("Bardo está en beta")
                Image(systemName: "info.circle")
            }
        }

        Section {
            Button("Cerrar sesión", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) {
                confirmSignOut = true
            }
        }
    }

    /// «Estudio de diseño · #diseño en Estudio Norte» o «#diseño · Estudio Norte».
    private func identityHeader(_ space: ChannelSpace) -> String {
        let custom = space.context?.workspaceName
        let name = WorkspaceIdentity.display(custom: custom, channelName: space.channelName)
        let place = WorkspaceIdentity.whereLabel(custom: custom, channelName: space.channelName, guildName: space.guildName)
        return [name, place].compactMap { $0 }.joined(separator: " · ")
    }
}

/// «Tu panel» en línea, arriba de Inicio, mientras el consejo esté vigente.
/// Desaparece al abrir el panel desde el avatar o al cerrarlo con la ×.
struct ChannelMenuTipSection: View {
    @Binding var visible: Bool
    private let tip = ChannelMenuTip()

    var body: some View {
        if visible {
            Section {
                TipView(tip)
                    .tipBackground(.clear)
                    .listRowInsets(EdgeInsets(top: 4, leading: 4, bottom: 4, trailing: 4))
            }
        }
    }

    /// Sigue si el consejo se debe mostrar (TipKit decide la frecuencia).
    static func observe(_ visible: Binding<Bool>) async {
        BardoTips.configure()
        for await shouldDisplay in ChannelMenuTip().shouldDisplayUpdates {
            withAnimation(.smooth) { visible.wrappedValue = shouldDisplay }
        }
    }
}

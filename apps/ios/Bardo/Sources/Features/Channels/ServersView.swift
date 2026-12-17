import SwiftUI
import TipKit

enum Route: Hashable {
    case server(Guild)
}

/// «Mis servidores»: dónde está Bardo y la persona. Elegir un servidor lleva a
/// sus canales; «Continuar en un canal» retoma lo reciente.
struct ServersView: View {
    let user: BardoUser
    /// Abierta como hoja desde un canal: muestra «Cerrar».
    var onClose: (() -> Void)? = nil

    @Environment(SessionStore.self) private var session
    @Environment(RecentChannels.self) private var recents
    @Environment(Connectivity.self) private var connectivity
    @Environment(VersionGateModel.self) private var versionGate: VersionGateModel?
    @Environment(\.bardoAPI) private var api
    @Environment(\.openWindow) private var openWindow
    @Environment(\.supportsMultipleWindows) private var supportsMultipleWindows

    @State private var path: [Route] = []
    @State private var state: LoadState<ChannelDirectory> = .loading
    @State private var query = ""
    @State private var isRefreshing = false
    @State private var confirmSignOut = false
    /// Se muestra lo guardado en este dispositivo (sin conexión o mientras carga).
    @State private var cachedAt: Date?
    /// Discord no respondió: se vuelve a intentar solo a esta hora.
    @State private var retryAt: Date?
    @State private var autoRetries = 0
    @State private var sheet: AccountSheet?
    /// El consejo de bienvenida sigue pendiente (sin fila vacía al cerrarlo).
    @State private var welcomeAvailable = false
    @Environment(ChannelRouter.self) private var router

    private enum AccountSheet: String, Identifiable {
        case connections, reminders, settings
        var id: String { rawValue }
    }

    var body: some View {
        NavigationStack(path: $path) {
            content
                .loadingTransition(state.value == nil)
                .navigationTitle("Mis servidores")
                .searchable(text: $query, prompt: "Buscar servidor")
                .toolbar {
                    if let onClose {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("Cerrar", systemImage: "xmark", role: .close, action: onClose)
                        }
                    } else {
                        // Bardo está en beta (como la marca de la web).
                        ToolbarItem(placement: .topBarLeading) {
                            BetaBadge()
                        }
                        .sharedBackgroundVisibility(.hidden)
                    }
                    // Las notas de voz son de la cuenta: se llega sin abrir un canal.
                    ToolbarItem(placement: .primaryAction) {
                        VoiceLibraryLink()
                    }
                    accountMenu
                }
                .navigationDestination(for: Route.self) { route in
                    switch route {
                    case .server(let guild):
                        ServerChannelsView(guild: guild)
                    }
                }
                .refreshable { await load() }
        }
        .task {
            // Lo último guardado aparece al instante; la red lo actualiza después.
            if state.value == nil, let cached = DirectoryCache.load(userID: user.id) {
                state = .loaded(cached.directory)
                cachedAt = cached.savedAt
            }
            await load()
        }
        .task {
            BardoTips.configure()
            for await status in WelcomeTip().statusUpdates {
                if case .available = status { welcomeAvailable = true } else { welcomeAvailable = false }
            }
        }
        .task(id: retryAt) {
            guard let retryAt else { return }
            try? await Task.sleep(for: .seconds(max(0, retryAt.timeIntervalSinceNow)))
            guard !Task.isCancelled else { return }
            // `load` pone retryAt en nil, lo que cancelaría esta tarea y su petición.
            Task { await load(automatic: true) }
        }
        .onChange(of: connectivity.isOnline) { _, online in
            if online, cachedAt != nil || state.value == nil { Task { await load() } }
        }
        .onChange(of: router.refreshRequests) { Task { await load() } }
        .sheet(item: $sheet) { sheet in
            if sheet == .settings {
                // Tema, «Al abrir Bardo» y avisos: sin abrir un canal.
                SettingsSheet(initialPage: .personal)
            } else {
            NavigationStack {
                Group {
                    switch sheet {
                    case .connections: AIConnectionsView()
                    case .reminders: RemindersSettingsView()
                    case .settings: EmptyView()
                    }
                }
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Listo", systemImage: "checkmark", role: .confirm) { self.sheet = nil }
                    }
                }
            }
            }
        }
    }

    // MARK: Contenido

    @ViewBuilder
    private var content: some View {
        switch state {
        case .loading:
            List {
                Section {
                    ForEach(0..<4, id: \.self) { index in
                        GuildRow(guild: DemoPlaceholder.guild, meta: "Ver canales")
                            .skeleton(label: "Buscando tus servidores…")
                            .accessibilityHidden(index > 0)
                    }
                }
            }
            .scrollDisabled(true)
        case .failed(let error):
            ContentUnavailableView {
                Label("No pudimos ver tus servidores", systemImage: error == .offline ? "wifi.slash" : "wifi.exclamationmark")
            } description: {
                VStack(spacing: 8) {
                    Text(error.errorDescription ?? "")
                    if let retryAt {
                        RetryCountdown(until: retryAt)
                    } else if error == .offline, !connectivity.isOnline {
                        Text("Volveremos a intentarlo cuando vuelva la conexión.")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }
            } actions: {
                Button(isRefreshing ? "Reintentando…" : "Intentar de nuevo") { Task { await load() } }
                    .buttonStyle(.glassProminent)
                    .disabled(isRefreshing)
            }
        case .loaded(let directory) where directory.guilds.isEmpty:
            ContentUnavailableView {
                Label("No encontramos servidores con Bardo", systemImage: "server.rack")
            } description: {
                Text("Aquí aparecen los servidores donde estás tú y está instalado Bardo. Agrégalo a un servidor que administres o pide a su administrador que lo instale. Después, actualiza; puede tardar un minuto en aparecer.")
            } actions: {
                Link(destination: BardoConfig.installURL) {
                    Label("Agregar Bardo a Discord", systemImage: "plus")
                }
                .buttonStyle(.glassProminent)
                Button("Actualizar") { Task { await load() } }
            }
        case .loaded(let directory):
            list(directory)
        }
    }

    private func list(_ directory: ChannelDirectory) -> some View {
        let guilds = filtered(directory.guilds)
        let resumable = query.isEmpty ? recents.channels.filter { ref in directory.guilds.contains { $0.id == ref.guildId } } : []
        return List {
            if query.isEmpty && welcomeAvailable {
                // La primera vez: qué es Bardo (TipKit; al cerrarlo no vuelve).
                Section {
                    BardoWelcomeTipView(user: user)
                }
                .listSectionSpacing(.compact)
            }

            if query.isEmpty, let latest = versionGate?.availableUpdate {
                Section {
                    UpdateAvailableBanner(latest: latest) { versionGate?.dismissedLatest = latest }
                }
            }

            if let cachedAt, query.isEmpty {
                Section {
                    Label {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(connectivity.isOnline ? "Estás viendo la última copia de este dispositivo" : "Sin conexión con Bardo")
                                .font(.subheadline.weight(.semibold))
                            Text("Guardada \(cachedAt.formatted(.relative(presentation: .named).locale(BardoDates.locale))). Puedes abrir un canal reciente cuando vuelva la conexión.")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                    } icon: {
                        Image(systemName: connectivity.isOnline ? "clock.arrow.circlepath" : "wifi.slash")
                    }
                    if let retryAt {
                        RetryCountdown(until: retryAt)
                    }
                }
            }

            if !resumable.isEmpty {
                Section("Continuar en un canal") {
                    ForEach(resumable) { channel in
                        Button {
                            router.open(channel)
                        } label: {
                            RecentChannelRow(channel: channel)
                        }
                        .tint(.primary)
                        .contextMenu { channelMenu(channel) }
                    }
                }
            }

            if directory.partial {
                Section {
                    Label("No pudimos consultar todos tus servidores. Puedes entrar a los disponibles o intentar de nuevo.", systemImage: "exclamationmark.triangle")
                        .foregroundStyle(.orange)
                    Button(isRefreshing ? "Actualizando…" : "Intentar de nuevo") { Task { await load() } }
                        .disabled(isRefreshing)
                }
            }

            Section {
                ForEach(guilds) { guild in
                    NavigationLink(value: Route.server(guild)) {
                        GuildRow(guild: guild, meta: meta(for: guild))
                    }
                }
            } header: {
                if query.isEmpty {
                    Text(directory.guilds.count == 1 ? "1 servidor con Bardo" : "\(directory.guilds.count) servidores con Bardo")
                }
            } footer: {
                VStack(alignment: .leading, spacing: 8) {
                    if directory.truncated {
                        Text("Mostramos una parte de tus servidores con Bardo. Para llegar a otro, abre Bardo desde ese canal en Discord.")
                    }
                    Text("Solo ves los servidores donde estás tú y Bardo, y los canales a los que tienes acceso en Discord.")
                    if BardoConfig.isDemo {
                        Label("Versión de prueba: los servidores, canales y contenidos son de ejemplo y los cambios se pierden al cerrar la app.", systemImage: "testtube.2")
                    }
                }
            }
        }
        .overlay {
            if guilds.isEmpty && !query.isEmpty {
                ContentUnavailableView.search(text: query)
            }
        }
    }

    private var accountMenu: some ToolbarContent {
        ToolbarItem(placement: .topBarTrailing) {
            Menu {
                Section(user.displayName) {
                    Button("Ir a un canal", systemImage: "magnifyingglass") { router.showsQuickSwitcher = true }
                    Button("Ajustes", systemImage: "gearshape") { sheet = .settings }
                    Button("Conexiones de IA", systemImage: "point.3.connected.trianglepath.dotted") { sheet = .connections }
                    Button("Recordatorios", systemImage: "bell.badge") { sheet = .reminders }
                }
                Section {
                    Link(destination: BardoConfig.installURL) {
                        Label("Agregar Bardo a un servidor", systemImage: "plus.app")
                    }
                    Link(destination: BardoConfig.origin) {
                        Label("Abrir Bardo en el navegador", systemImage: "safari")
                    }
                }
                Section {
                    Button("Cerrar sesión", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) {
                        confirmSignOut = true
                    }
                }
            } label: {
                Label {
                    Text("Tu cuenta")
                } icon: {
                    UserAvatar(user: user, size: 30)
                }
            }
            .confirmationDialog("¿Cerrar sesión en este \(UIDevice.current.localizedModel)?", isPresented: $confirmSignOut, titleVisibility: .visible) {
                Button("Cerrar sesión", role: .destructive) {
                    recents.clear()
                    Task {
                        #if DEBUG || BARDO_DEMO
                        if BardoConfig.isDemo {
                            session.leaveDemo()
                            return
                        }
                        #endif
                        await session.signOut()
                    }
                }
            } message: {
                Text("Para volver a entrar tendrás que continuar con Discord.")
            }
        }
    }

    // MARK: Datos

    private func filtered(_ guilds: [Guild]) -> [Guild] {
        let term = query.trimmingCharacters(in: .whitespaces)
        guard !term.isEmpty else { return guilds }
        return guilds.filter { $0.name.localizedStandardContains(term) }
    }

    private func meta(for guild: Guild) -> String {
        guard let channels = guild.channels else { return "Ver canales" }
        return channels.count == 1 ? "1 canal disponible" : "\(channels.count) canales disponibles"
    }

    @ViewBuilder
    private func channelMenu(_ channel: ChannelRef) -> some View {
        if supportsMultipleWindows {
            Button("Abrir en una ventana nueva", systemImage: "macwindow.badge.plus") {
                openWindow(id: BardoWindows.channel, value: channel)
            }
        }
        ChannelExternalActions(channel: channel)
        Button("Quitar de recientes", systemImage: "minus.circle", role: .destructive) {
            recents.forget(channel)
        }
    }

    /// `automatic`: reintento solo tras un 503/429 (Discord no responde).
    private func load(automatic: Bool = false) async {
        if !automatic { autoRetries = 0 }
        retryAt = nil
        isRefreshing = true
        defer { isRefreshing = false }
        do {
            let directory = try await api.directory(recentGuildIDs: recents.recentGuildIDs)
            autoRetries = 0
            withAnimation(.smooth) {
                state = .loaded(directory)
                cachedAt = nil
            }
            DirectoryCache.save(directory, userID: user.id)
        } catch BardoError.sessionEnded {
            // La sesión ya volvió a la pantalla de inicio.
        } catch {
            let failure = error.asBardoError
            // Discord no responde o hay demasiadas solicitudes: se vuelve a intentar solo.
            if let delay = AutoRetry.delay(for: failure, attempt: autoRetries + 1) {
                autoRetries += 1
                retryAt = Date().addingTimeInterval(delay)
            }
            // Si ya había datos, se conservan: el error de una actualización no borra la lista.
            if state.value == nil { state = .failed(failure) }
        }
    }
}

private enum DemoPlaceholder {
    static let guild = Guild(id: "placeholder", name: "Servidor de Discord", icon: nil, channels: nil)
}

struct GuildRow: View {
    let guild: Guild
    let meta: String

    var body: some View {
        HStack(spacing: 12) {
            GuildIcon(id: guild.id, name: guild.name, icon: guild.icon)
            VStack(alignment: .leading, spacing: 2) {
                Text(guild.name)
                    .font(.headline)
                Text(meta)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

struct RecentChannelRow: View {
    let channel: ChannelRef

    var body: some View {
        HStack(spacing: 12) {
            GuildIcon(id: channel.guildId, name: channel.guildName, icon: channel.guildIcon)
            VStack(alignment: .leading, spacing: 2) {
                Text("#\(channel.channelName)")
                    .font(.headline)
                Text(channel.guildName)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

#if DEBUG
#Preview("Mis servidores") {
    NavigationStack {
        ServersView(user: PreviewData.user)
    }
    .environment(ChannelRouter())
    .bardoPreviewEnvironment()
}
#endif

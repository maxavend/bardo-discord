import SwiftUI

/// Con sesión: Mis servidores, o el canal abierto con sus pestañas. Al abrir
/// la app se retoma el último canal, como Bardo Desktop. Cada ventana (iPad)
/// tiene su propio router y recuerda su canal y pestaña (`SceneStorage`).
struct SignedInRoot: View {
    let user: BardoUser
    /// Canal con el que se abrió esta ventana («Abrir en una ventana nueva»).
    var initialChannel: ChannelRef? = nil
    /// Enlace que recibió esta ventana (`.onOpenURL`, Handoff, Spotlight).
    @Binding var sceneRoute: AppRoute?
    /// Audio abierto desde otra app («Abrir en Bardo», Compartir).
    @Binding var openedFile: URL?

    @Environment(RecentChannels.self) private var recents
    @Environment(VoiceLibrary.self) private var voice
    @Environment(\.scenePhase) private var scenePhase
    @State private var router = ChannelRouter()
    @State private var didResume = false
    @SceneStorage("bardo.scene.channel") private var savedChannel = ""
    @SceneStorage("bardo.scene.tab") private var savedTab = ChannelTab.home.rawValue

    private let inbox = AppRouteInbox.shared

    var body: some View {
        @Bindable var router = router
        Group {
            if let channel = router.current {
                ChannelSpaceView(channel: channel)
                    .id(channel.id)
                    .transition(.opacity)
            } else {
                ServersView(user: user)
                    .transition(.opacity)
            }
        }
        .animation(.smooth, value: router.current)
        // La grabadora de toda la app (hoja, dock flotante, avisos, Siri y el
        // Centro de control). Dentro del router: al guardar lleva a la pestaña Voz.
        .voiceRecorderHost()
        .environment(router)
        .focusedSceneValue(\.channelRouter, router)
        .sheet(isPresented: $router.showsQuickSwitcher) {
            QuickSwitcherView()
                .environment(router)
        }
        .task {
            recents.load(for: user.id)
            voice.activate(userID: user.id)
            // Con las notas de esta cuenta activas y el canal ya retomado: así
            // «Grabación importada» lleva a la pestaña Voz de ese canal.
            defer { importOpenedFile() }
            SystemServices.shared.recentsChanged(recents.channels)
            guard !didResume else { return }
            didResume = true
            if let route = sceneRoute ?? inbox.take() {
                sceneRoute = nil
                handle(route)
            } else if let restored = restoredChannel {
                // Lo último de esta ventana (también si es una ventana de canal
                // en la que después se cambió de canal).
                router.open(restored)
                if let tab = ChannelTab(rawValue: savedTab) { router.tab = tab }
            } else if let initialChannel {
                router.open(initialChannel)
            } else if let last = recents.channels.first {
                router.open(last)
            }
        }
        .onChange(of: openedFile) { importOpenedFile() }
        .onChange(of: sceneRoute) { _, route in
            guard let route else { return }
            sceneRoute = nil
            handle(route)
        }
        .onChange(of: inbox.sequence) {
            guard scenePhase == .active, let route = inbox.take() else { return }
            handle(route)
        }
        // Un toque en una notificación o un acceso rápido con la app en segundo
        // plano llega antes de que la ventana esté activa: se atiende al activarse.
        .onChange(of: scenePhase) { _, phase in
            guard phase == .active, let route = inbox.take() else { return }
            handle(route)
        }
        .onChange(of: router.current) { _, channel in
            savedChannel = channel.flatMap { try? JSONEncoder().encode($0) }.flatMap { String(data: $0, encoding: .utf8) } ?? ""
        }
        .onChange(of: router.tab) { _, tab in savedTab = tab.rawValue }
        .onChange(of: recents.channels) { _, channels in
            SystemServices.shared.recentsChanged(channels)
        }
    }

    private func importOpenedFile() {
        guard let file = openedFile else { return }
        openedFile = nil
        voice.importOpenedFile(file)
    }

    private var restoredChannel: ChannelRef? {
        guard !savedChannel.isEmpty, let data = savedChannel.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(ChannelRef.self, from: data)
    }

    /// Enlaces, notificaciones, Atajos y Spotlight llegan aquí.
    private func handle(_ route: AppRoute) {
        switch route {
        case .open(let address, let destination):
            router.open(channelRef(for: address), destination: destination)
        case .current(.recordVoiceNote) where router.current == nil && recents.channels.isEmpty:
            // Sin canal reciente: las notas de voz son de la cuenta, así que se
            // graba sin pedir un canal (la grabadora vive aquí, fuera del canal).
            router.requestedAction = .recordVoiceNote
        case .current(let destination):
            if router.current != nil {
                if let destination { router.pending = destination }
            } else if let last = recents.channels.first {
                router.open(last, destination: destination)
            } else {
                // Sin canal reciente: se elige uno (como ⌘N en Bardo Desktop) y
                // el pedido se cumple en ese canal.
                if destination != nil { router.chooseChannel(then: destination) }
            }
        case .servers:
            router.close()
        case .quickSwitcher:
            router.showsQuickSwitcher = true
        }
    }

    /// El canal con los nombres que ya conocemos; si no, provisorios hasta que
    /// llega su contexto.
    private func channelRef(for address: ChannelAddress) -> ChannelRef {
        if let known = recents.channels.first(where: { $0.id == address.id }) { return known }
        if let current = router.current, current.id == address.id { return current }
        return ChannelRef(guildId: address.guildId, guildName: "Discord", guildIcon: nil, channelId: address.channelId, channelName: "")
    }
}

/// Un canal abierto: Inicio, Documentos, Reuniones, Tareas y Voz, cada una
/// con su propia pila de navegación. En iPad, la barra lateral suma los canales
/// recientes y el acceso a Mis servidores.
struct ChannelSpaceView: View {
    let channel: ChannelRef

    @Environment(\.bardoAPI) private var api
    @Environment(ChannelRouter.self) private var router
    @Environment(RecentChannels.self) private var recents
    @Environment(SessionStore.self) private var session
    @Environment(Connectivity.self) private var connectivity
    @Environment(\.scenePhase) private var scenePhase
    @State private var space: ChannelSpace
    @Environment(ToastCenter.self) private var toasts: ToastCenter?

    /// Cada cuánto se revisa el acceso al canal mientras la app está activa (main.jsx).
    private static let accessCheckInterval: Duration = .seconds(60)

    init(channel: ChannelRef) {
        self.channel = channel
        _space = State(initialValue: ChannelSpace(channel: channel))
    }

    var body: some View {
        Group {
            if let lost = space.accessLost {
                LostChannelAccessView(channel: channel, error: lost) {
                    await space.checkAccess(force: true)
                }
            } else {
                switch space.opening {
                case .opening:
                    ChannelOpeningView(channel: channel)
                case .failed(let error):
                    ChannelOpenFailedView(channel: channel, error: error, retryAt: space.autoRetryAt) {
                        await space.retryOpen(using: api)
                        remember()
                    }
                case .open:
                    tabs
                }
            }
        }
        .channelSpaceEnvironment(space)
        .task { await open() }
        // Reintento automático con cuenta regresiva (Discord no responde, 429…).
        .task(id: space.autoRetryAt) {
            guard let at = space.autoRetryAt else { return }
            try? await Task.sleep(for: .seconds(max(0, at.timeIntervalSinceNow)))
            guard !Task.isCancelled, connectivity.isOnline else { return }
            // `open()` pone autoRetryAt en nil: eso cambia el id de esta tarea y
            // SwiftUI la cancelaría junto con la petición. El intento va aparte.
            Task { await open() }
        }
        // Revisión periódica del acceso, solo con la app activa y con red.
        .task(id: accessLoopKey) {
            guard accessLoopKey else { return }
            while !Task.isCancelled {
                try? await Task.sleep(for: Self.accessCheckInterval)
                guard !Task.isCancelled, connectivity.isOnline else { continue }
                await space.checkAccess()
            }
        }
        .onChange(of: scenePhase) { _, phase in
            // A segundo plano: lo pendiente de Reuniones se envía ya.
            if phase == .background { Task { await space.flushPending() } }
            guard phase == .active, connectivity.isOnline else { return }
            Task { await space.checkAccess() }
        }
        // Al cerrar el canal (o cambiar a otro), igual.
        .onDisappear { Task { [space] in await space.flushPending() } }
        .onChange(of: connectivity.isOnline) { _, online in
            guard online else { return }
            Task { await reconnected() }
        }
        .onChange(of: router.refreshRequests) {
            Task { await space.reload() }
        }
        // Destino pedido por un enlace, en cuanto el canal está abierto.
        .task(id: pendingKey) {
            guard space.opening == .open, let destination = router.pending else { return }
            // Vaciar `pending` cambia el id de esta tarea y SwiftUI la cancela:
            // la consulta al servidor (x-bardo-custom-id) corre en una tarea
            // propia para que no se corte y el aviso de acceso llegue.
            router.pending = nil
            Task { await go(to: destination) }
        }
        .onChange(of: space.accessLost) { _, lost in
            // Como en la web: un canal que ya no se puede abrir sale de los recientes;
            // si «Reintentar» confirma que el acceso volvió, vuelve a ellos.
            if lost != nil { recents.forget(channel) } else { remember() }
        }
        .onChange(of: space.channelName) { remember() }
        // Recordatorios, Spotlight y accesos rápidos con lo último cargado.
        .task(id: systemDigest) {
            guard space.opening == .open else { return }
            try? await Task.sleep(for: .seconds(1))
            guard !Task.isCancelled else { return }
            SystemServices.shared.channelUpdated(space, userID: session.user?.id)
        }
        .alert(router.launchDenied?.title ?? "", isPresented: launchDeniedShown) {
            Button("Entendido", role: .cancel) {}
        } message: {
            Text(LaunchDeniedKind.message)
        }
        // Altas de tareas desde otro módulo que fallaron: un aviso, no una alerta
        // (no bloquea; lo que sí se creó queda en el tablero).
        .onChange(of: space.tasks.writeError) { _, error in
            guard let error else { return }
            space.tasks.writeError = nil
            let detail = error.errorDescription.map { " \($0)" } ?? ""
            toasts?.show("No se pudieron guardar las tareas.\(detail)", style: .error)
        }
    }

    // MARK: Pestañas

    /// Pestaña del módulo o, en la barra lateral del iPad, otro canal reciente.
    private enum Selection: Hashable {
        case module(ChannelTab)
        case channel(String)
    }

    private var otherRecents: [ChannelRef] {
        recents.channels.filter { $0.id != channel.id }
    }

    private var tabs: some View {
        TabView(selection: selection) {
            moduleTab(.home) { ChannelHomeView() }
            moduleTab(.docs) { DocsLibraryView() }
            moduleTab(.meetings) { MeetingsView() }
            moduleTab(.tasks) { TasksBoardView() }
            moduleTab(.voice) { VoiceNotesView() }
            if !otherRecents.isEmpty {
                TabSection("Canales recientes") {
                    ForEach(otherRecents) { recent in
                        Tab(recent.channelName.isEmpty ? recent.guildName : "#\(recent.channelName)",
                            systemImage: "number", value: Selection.channel(recent.id)) {
                            ProgressView()
                        }
                        .defaultVisibility(.hidden, for: .tabBar)
                    }
                }
                .defaultVisibility(.hidden, for: .tabBar)
            }
        }
        .tabViewStyle(.sidebarAdaptable)
        .tabBarMinimizeBehavior(.onScrollDown)
        .tabViewSidebarHeader {
            VStack(alignment: .leading, spacing: 2) {
                Text("#\(space.channelName)")
                    .font(.bardoDisplay(.title3))
                    .lineLimit(1)
                Text(space.guildName)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
        }
        .tabViewSidebarBottomBar {
            HStack {
                Button("Mis servidores", systemImage: "server.rack") { router.close() }
                Spacer()
                Button("Ir a un canal", systemImage: "magnifyingglass") { router.showsQuickSwitcher = true }
                    .labelStyle(.iconOnly)
            }
            .padding(.horizontal)
        }
        // Un solo accesorio inferior: la grabación en curso o, sin ella, «Sin conexión».
        .voiceRecordingAccessory(offline: !connectivity.isOnline)
        // Solo en la raíz de la pestaña: un detalle publica su propio destino.
        .bardoHandoff(nil, title: "#\(space.channelName)", isActive: router.paths[router.tab]?.isEmpty ?? true)
    }

    private func moduleTab<Content: View>(_ tab: ChannelTab, @ViewBuilder content: () -> Content) -> some TabContent<Selection> {
        Tab(tab.title, systemImage: tab.symbol, value: Selection.module(tab)) {
            NavigationStack(path: router.path(for: tab)) {
                content()
                    .channelSwitcher()
                    .channelDestinations()
            }
            // Avisos de toda la pestaña: dentro del Tab respetan su área segura,
            // así quedan sobre la barra de pestañas y el accesorio inferior.
            .toastHost(.container)
        }
    }

    private var selection: Binding<Selection> {
        Binding(
            get: { .module(router.tab) },
            set: { value in
                switch value {
                case .module(let tab):
                    router.tab = tab
                case .channel(let id):
                    if let recent = recents.channels.first(where: { $0.id == id }) { router.open(recent) }
                }
            }
        )
    }

    // MARK: Estado

    private var accessLoopKey: Bool {
        scenePhase == .active && space.opening == .open && space.accessLost == nil
    }

    private struct PendingKey: Hashable {
        let open: Bool
        let pending: AppDestination?
    }

    private var pendingKey: PendingKey {
        PendingKey(open: space.opening == .open, pending: router.pending)
    }

    /// Cambia cuando cambia algo que va a recordatorios o Spotlight.
    private var systemDigest: Int {
        var hasher = Hasher()
        hasher.combine(space.opening == .open)
        hasher.combine(space.channelName)
        hasher.combine(space.docs.documents.value)
        hasher.combine(space.meetings.meetings.value)
        hasher.combine(space.tasks.cards)
        // Cambiar los recordatorios (o dar el permiso) los vuelve a programar
        // sin esperar a que cambie el contenido del canal.
        hasher.combine(ReminderScheduler.shared.preferences)
        hasher.combine(ReminderScheduler.shared.authorization.rawValue)
        return hasher.finalize()
    }

    private var launchDeniedShown: Binding<Bool> {
        Binding(get: { router.launchDenied != nil }, set: { if !$0 { router.launchDenied = nil } })
    }


    private func open() async {
        space.userID = session.user?.id
        await space.open(using: api)
        remember()
    }

    /// Destino de un enlace: el servidor dice si se puede ver; uno negado va a
    /// Inicio con el aviso (LaunchNoticeDialog en la web).
    private func go(to destination: AppDestination) async {
        let resolved = await space.resolve(destination)
        if let denied = resolved.denied {
            router.tab = .home
            router.launchDenied = denied
        } else if let next = resolved.destination {
            router.apply(next)
        }
    }

    /// Recientes con los nombres reales (un enlace abre el canal solo con ids).
    private func remember() {
        switch space.opening {
        case .open:
            guard space.hasChannelName else { return }
            let named = ChannelRef(
                guildId: channel.guildId,
                guildName: space.guildName,
                guildIcon: space.context?.guildIcon ?? channel.guildIcon,
                channelId: channel.channelId,
                channelName: space.channelName
            )
            if recents.channels.first?.id == named.id {
                recents.refreshNames(named)
            } else {
                recents.remember(named)
            }
        case .failed(let error) where [400, 403, 404].contains(error.status):
            // Como en la web: un canal que ya no se puede abrir sale de los recientes.
            recents.forget(channel)
        default:
            break
        }
    }

    /// Volvió la red: se reintenta abrir o se actualiza lo abierto.
    private func reconnected() async {
        switch space.opening {
        case .failed(let error) where AutoRetry.waitsForNetwork(error) || AutoRetry.isTransient(error):
            await open()
        case .open:
            space.retryPending()
            await space.reload()
            await space.checkAccess(force: true)
        default:
            break
        }
    }
}

// MARK: Estados del canal

/// Mientras se abre el canal: el esqueleto de Inicio (mismas secciones), con
/// el nombre del canal como título y la salida a otro canal en la barra.
private struct ChannelOpeningView: View {
    let channel: ChannelRef

    @Environment(ChannelRouter.self) private var router

    var body: some View {
        NavigationStack {
            List {
                Section("Tus tareas") {
                    SkeletonRows(count: 3, symbol: nil, titles: ["Título de una tarea del canal"], subtitle: "#10 · Por hacer",
                                 label: channel.channelName.isEmpty ? "Abriendo el canal…" : "Abriendo #\(channel.channelName)…")
                }
                Section("Documentos recientes") {
                    SkeletonRows(count: 3, symbol: "doc.text").accessibilityHidden(true)
                }
                Section("Reuniones") {
                    SkeletonRows(count: 2, symbol: "calendar", titles: ["Reunión del equipo"], subtitle: "Mañana, 10:00")
                        .accessibilityHidden(true)
                }
            }
            .scrollDisabled(true)
            .contentMargins(.top, 4, for: .scrollContent)
            .navigationTitle(channel.channelName.isEmpty ? "Bardo" : "#\(channel.channelName)")
            .navigationSubtitle(channel.guildName)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Elegir otro canal", systemImage: "chevron.backward") { router.close() }
                }
            }
        }
    }
}

/// «No pudimos abrir Bardo»: con reintento automático si es pasajero, y sin
/// reintento si Discord dice que no hay acceso (403).
private struct ChannelOpenFailedView: View {
    let channel: ChannelRef
    let error: BardoError
    let retryAt: Date?
    let retry: () async -> Void

    @Environment(ChannelRouter.self) private var router
    @Environment(Connectivity.self) private var connectivity
    @State private var retrying = false

    var body: some View {
        ContentUnavailableView {
            Label("No pudimos abrir Bardo", systemImage: symbol)
        } description: {
            VStack(spacing: 8) {
                Text(message)
                if let retryAt {
                    RetryCountdown(until: retryAt)
                } else if AutoRetry.waitsForNetwork(error), !connectivity.isOnline {
                    Text("Volveremos a intentarlo cuando vuelva la conexión.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
        } actions: {
            if error.status != 403 {
                Button(retrying ? "Reintentando…" : "Intentar de nuevo") {
                    retrying = true
                    Task {
                        await retry()
                        retrying = false
                    }
                }
                .buttonStyle(.glassProminent)
                .disabled(retrying)
            }
            Button("Elegir otro canal") { router.close() }
            if error.status == 403, !channel.channelName.isEmpty || DeepLink.isValidID(channel.channelId) {
                Link("Abrir en Discord", destination: BardoLinks.discordChannelURL(guildID: channel.guildId, channelID: channel.channelId))
            }
        }
        .sensoryFeedback(.error, trigger: error)
    }

    private var symbol: String {
        switch error {
        case .offline: "wifi.slash"
        case .server(403, _, _, _): "lock"
        default: "exclamationmark.triangle"
        }
    }

    private var message: String {
        if error.status == 429 { return "Hay demasiadas solicitudes. Espera un minuto y vuelve a intentarlo." }
        return error.errorDescription ?? BardoError.unexpected.errorDescription!
    }
}

/// «Ya no tienes acceso a este canal de Discord» (main.jsx, ActivityErrorShell).
private struct LostChannelAccessView: View {
    let channel: ChannelRef
    let error: BardoError
    let recheck: () async -> Void

    @Environment(ChannelRouter.self) private var router
    @State private var checking = false

    var body: some View {
        ContentUnavailableView {
            Label("Ya no tienes acceso a este canal de Discord", systemImage: "lock")
        } description: {
            Text("Puede que hayan cambiado tus permisos o que el canal ya no exista. Bardo solo te muestra lo que puedes ver en Discord.")
        } actions: {
            Button(checking ? "Reintentando…" : "Reintentar") {
                checking = true
                Task {
                    await recheck()
                    checking = false
                }
            }
            .buttonStyle(.glassProminent)
            .disabled(checking)
            Button("Elegir otro canal") { router.close() }
            Link("Abrir en Discord", destination: BardoLinks.discordChannelURL(guildID: channel.guildId, channelID: channel.channelId))
        }
        .sensoryFeedback(.warning, trigger: error)
    }
}

#if DEBUG
#Preview("Canal con pestañas · #diseño") {
    ChannelSpaceView(channel: PreviewData.diseno)
        .environment(ChannelRouter())
        .bardoPreviewEnvironment()
}
#endif

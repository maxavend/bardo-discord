import SwiftUI

@main
struct BardoApp: App {
    @UIApplicationDelegateAdaptor(BardoAppDelegate.self) private var appDelegate
    @State private var session: SessionStore
    @State private var recents = RecentChannels()
    /// Notas de voz de la cuenta en este dispositivo (como IndexedDB en la web).
    @State private var voice: VoiceLibrary
    /// Versión mínima y más reciente (GET /api/app/version), para toda la app.
    @State private var versionGate = VersionGateModel()
    private let api: any BardoAPI

    init() {
        BardoFonts.register()
        BardoFonts.applyNavigationTitles()
        let session = SessionStore()
        _session = State(initialValue: session)
        SystemServices.shared.session = session
        #if DEBUG || BARDO_DEMO
        if BardoConfig.isDemo {
            session.enterDemo(user: DemoBardoAPI.user)
            api = DemoBardoAPI()
            _voice = State(initialValue: VoiceLibrary(storage: DemoVoiceNoteStorage()))
            return
        }
        #endif
        api = LiveBardoAPI(session: session)
        _voice = State(initialValue: VoiceLibrary(storage: DeviceVoiceNoteStorage()))
    }

    var body: some Scene {
        WindowGroup(id: BardoWindows.main) {
            appEnvironment(RootView())
        }
        .commands { BardoCommands() }
        // Renueva la sesión de vez en cuando aunque no se abra la app: la
        // autorización se desliza 90 días con cada renovación.
        .backgroundTask(.appRefresh(BardoConfig.backgroundRefreshIdentifier)) {
            await SystemServices.runBackgroundRefresh()
        }

        // iPad: un canal en su propia ventana, con su propio token y estado.
        WindowGroup("Canal", id: BardoWindows.channel, for: ChannelRef.self) { $channel in
            appEnvironment(RootView(initialChannel: channel))
        }
    }

    private func appEnvironment<Content: View>(_ content: Content) -> some View {
        content
            // Tema y preferencias de la cuenta en toda la ventana (también al
            // entrar y en Mis servidores); lee la sesión del entorno de abajo.
            .bardoPersonalPreferences()
            // El violeta de Bardo (con variantes oscura y de alto contraste) llega
            // como color de acento global (ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME).
            // Sin `.tint` aquí: forzarlo teñía de violeta los íconos de los menús,
            // también los rojos de «Eliminar» o «Archivar tarea».
            .environment(session)
            .environment(recents)
            .environment(voice)
            .environment(versionGate)
            .environment(Connectivity.shared)
            .environment(\.bardoAPI, api)
    }
}

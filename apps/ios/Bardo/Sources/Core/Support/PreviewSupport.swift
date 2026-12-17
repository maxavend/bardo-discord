#if DEBUG
import SwiftUI

/// Previews de Xcode con los datos de la demo: el mismo entorno que arma la app
/// (sesión de ejemplo, recientes, API, tinte y Lexend), sin red ni Discord.
/// En el canvas, el modo «Selectable» marca la línea de código de cada elemento.
enum PreviewData {
    /// Canal con reunión en curso, documentos y tablero completo.
    static let diseno = channel("c-diseno", "diseño")
    /// Canal sin contenido, para ver los estados vacíos.
    static let anuncios = channel("c-anuncios", "anuncios")

    static let user = DemoBardoAPI.user
    static let api = DemoBardoAPI()

    // IDs de ejemplo para los detalles (ver Core/Demo/Seeds).
    static let documentID = "d-principios"
    static let liveMeetingID = "m-critica"
    static let finishedMeetingID = "m-retro"
    static let cardID = "k-3"

    static var voiceNote: VoiceNote? { DemoStore.shared.voice.notes.first }

    private static func channel(_ id: String, _ name: String) -> ChannelRef {
        ChannelRef(guildId: DemoBardoAPI.studio.id, guildName: DemoBardoAPI.studio.name,
                   guildIcon: nil, channelId: id, channelName: name)
    }

    /// Lexend se registra al iniciar la app; los previews no pasan por ahí.
    static let fonts: Void = {
        BardoFonts.register()
        BardoFonts.applyNavigationTitles()
    }()
}

/// Entorno de la app para un preview: sesión de ejemplo, recientes aparte
/// (no tocan los del simulador), API de demo, tinte y fuentes.
private struct PreviewAppEnvironment: ViewModifier {
    @State private var session: SessionStore = {
        let session = SessionStore()
        session.enterDemo(user: PreviewData.user)
        return session
    }()
    @State private var recents = RecentChannels(defaults: UserDefaults(suiteName: "bardo-previews") ?? .standard)
    @State private var voice: VoiceLibrary = {
        let library = VoiceLibrary(storage: DemoVoiceNoteStorage())
        library.activate(userID: PreviewData.user.id)
        return library
    }()
    @State private var toasts = ToastCenter()

    func body(content: Content) -> some View {
        _ = PreviewData.fonts
        return content
            .toastHost(.window)
            .onAppear { voice.toasts = toasts }
            .environment(toasts)
            .environment(session)
            .environment(recents)
            .environment(voice)
            .environment(Connectivity.shared)
            .environment(\.bardoAPI, PreviewData.api)
    }
}

extension View {
    /// Pantallas fuera de un canal (Mis servidores, canales de un servidor, la app completa).
    func bardoPreviewEnvironment() -> some View {
        modifier(PreviewAppEnvironment())
    }
}

/// Una pantalla del canal ya abierto, dentro de su NavigationStack: las filas
/// navegan a sus detalles igual que en la app. `root` agrega el botón de canal.
struct ChannelPreview<Content: View>: View {
    private let root: Bool
    private let content: Content
    @State private var space: ChannelSpace
    @State private var router = ChannelRouter()

    init(_ channel: ChannelRef = PreviewData.diseno, root: Bool = true, @ViewBuilder content: () -> Content) {
        self.root = root
        self.content = content()
        _space = State(initialValue: ChannelSpace(channel: channel))
    }

    var body: some View {
        NavigationStack {
            Group {
                switch space.opening {
                case .open:
                    if root {
                        content.channelSwitcher()
                    } else {
                        content
                    }
                case .opening:
                    ProgressView()
                case .failed(let error):
                    ContentUnavailableView("No se pudo abrir el canal de ejemplo",
                                           systemImage: "exclamationmark.triangle",
                                           description: Text(error.errorDescription ?? ""))
                }
            }
            .channelDestinations()
        }
        .channelSpaceEnvironment(space)
        .environment(router)
        .bardoPreviewEnvironment()
        .task { await space.open(using: PreviewData.api) }
    }
}
#endif

import CoreSpotlight
import SwiftUI

/// Sin sesión: entrar con Discord. Con sesión: Mis servidores, y al abrir la
/// app se retoma el último canal (atrás vuelve a Mis servidores). Antes de
/// todo, si esta versión ya no es compatible, se pide actualizar.
struct RootView: View {
    /// Canal de esta ventana, si se abrió con «Abrir en una ventana nueva».
    var initialChannel: ChannelRef? = nil

    @Environment(SessionStore.self) private var session
    @Environment(RecentChannels.self) private var recents
    @Environment(VoiceLibrary.self) private var voice
    @Environment(VersionGateModel.self) private var versionGate
    @Environment(\.bardoAPI) private var api
    @Environment(\.scenePhase) private var scenePhase
    /// Enlace que recibió esta ventana; si aún no hay sesión, espera a que la haya.
    @State private var sceneRoute: AppRoute?
    /// Audio abierto desde otra app; espera a que la cuenta esté lista (al
    /// abrir la app en frío llega mientras se restaura la sesión).
    @State private var openedFile: URL?
    /// Avisos breves de esta ventana (uno a la vez, en cola). Cada pestaña y
    /// cada hoja los muestra con `.toastHost()`; aquí queda el de respaldo.
    @State private var toasts = ToastCenter()

    var body: some View {
        Group {
            if versionGate.isBlocked, case .updateRequired(let minimum) = versionGate.decision {
                UpdateRequiredView(minimum: minimum)
                    .transition(.opacity)
            } else {
                switch session.phase {
                case .restoring:
                    // Igual a la pantalla de lanzamiento: sin texto que «parpadee».
                    BardoMark()
                        .frame(width: 72, height: 72)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .accessibilityLabel("Abriendo Bardo")
                        .task { await session.restore() }
                case .signedOut, .signingIn:
                    SignInView()
                        .transition(.opacity)
                case .signedIn(let user):
                    SignedInRoot(user: user, initialChannel: initialChannel, sceneRoute: $sceneRoute, openedFile: $openedFile)
                        .id(user.id)
                        .transition(.opacity)
                }
            }
        }
        .toastHost(.window)
        .animation(.smooth, value: session.phase)
        .animation(.smooth, value: versionGate.isBlocked)
        // Las notas de voz son de toda la app: avisan en la ventana activa.
        .onAppear { voice.toasts = toasts }
        // La versión se consulta en paralelo a la sesión y nunca bloquea sin red.
        .task { await versionGate.check(using: api) }
        .onChange(of: scenePhase) { _, phase in
            guard phase == .active else { return }
            voice.toasts = toasts
            Task { await versionGate.check(using: api) }
            if session.user != nil { SystemServices.shared.scheduleBackgroundRefresh() }
        }
        // Sin sesión, las notas de la cuenta anterior no quedan en memoria, ni
        // sus recordatorios, Spotlight o accesos rápidos.
        // La restauración terminó sin sesión: el audio pendiente no se pierde en silencio.
        .onChange(of: session.phase) { _, phase in
            if case .signedOut = phase, let file = openedFile {
                openedFile = nil
                voice.importOpenedFile(file)
            }
        }
        .onChange(of: session.user?.id) { old, id in
            if id == nil, old != nil {
                voice.reset()
                SystemServices.shared.signedOut()
            }
        }
        // Un solo punto de entrada para lo que abre el sistema: un archivo de
        // audio o video («Abrir en Bardo», Compartir) va a las notas de voz; un
        // enlace (bardo-ios://open?…, la web con ?guild&channel&document, una
        // tarea, una reunión) se lee con `DeepLink` y lo atiende la ventana.
        .onOpenURL { url in
            if url.isFileURL {
                // Con sesión, SignedInRoot lo importa tras activar las notas de
                // la cuenta; sin sesión, VoiceLibrary explica que hay que entrar.
                if case .signedOut = session.phase {
                    voice.importOpenedFile(url)
                } else {
                    openedFile = url
                }
            } else if let route = DeepLink.route(from: url) {
                sceneRoute = route
            }
        }
        // Universal Links (cuando exista el AASA) y Handoff desde la web.
        .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
            if let url = activity.webpageURL, let route = DeepLink.route(from: url) { sceneRoute = route }
        }
        // Handoff entre dispositivos con Bardo.
        .onContinueUserActivity(BardoConfig.viewActivityType) { activity in
            if let raw = activity.userInfo?["url"] as? String, let url = URL(string: raw), let route = DeepLink.route(from: url) {
                sceneRoute = route
            } else if let url = activity.webpageURL, let route = DeepLink.route(from: url) {
                sceneRoute = route
            }
        }
        // Un resultado de Spotlight: su id es el enlace a ese documento, reunión o tarea.
        .onContinueUserActivity(CSSearchableItemActionType) { activity in
            if let raw = activity.userInfo?[CSSearchableItemActivityIdentifier] as? String,
               let url = URL(string: raw), let route = DeepLink.route(from: url) {
                sceneRoute = route
            }
        }
        .environment(toasts)
    }
}

#if DEBUG
#Preview("App completa (demo)") {
    RootView()
        .environment(VersionGateModel())
        .bardoPreviewEnvironment()
}
#endif

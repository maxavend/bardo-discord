import SwiftUI
import Observation

/// Pestañas de un canal: las mismas secciones que el hub de la web (ModuleHub.jsx).
enum ChannelTab: String, Hashable, CaseIterable {
    case home, docs, meetings, tasks, voice

    var title: String {
        switch self {
        case .home: "Inicio"
        case .docs: "Documentos"
        case .meetings: "Reuniones"
        case .tasks: "Tareas"
        case .voice: "Voz"
        }
    }

    var symbol: String {
        switch self {
        case .home: "house"
        case .docs: "doc.text"
        case .meetings: "calendar"
        case .tasks: "rectangle.split.3x1"
        case .voice: "waveform"
        }
    }

    /// ⌘1…⌘5, como Bardo Desktop (desktop/shortcuts.jsx).
    var shortcut: KeyEquivalent {
        switch self {
        case .home: "1"
        case .docs: "2"
        case .meetings: "3"
        case .tasks: "4"
        case .voice: "5"
        }
    }
}

/// Acciones que pide el sistema (Atajos, accesos rápidos, teclado) y que
/// resuelve la pestaña dueña: al verla en `router.requestedAction`, la atiende
/// y la deja en nil. Tareas abre «Nueva tarea»; Voz empieza a grabar.
enum ChannelAction: Hashable, Sendable {
    case newTask
    case recordVoiceNote
}

/// Qué canal está abierto, en qué pestaña y qué hay en la pila de cada una.
/// Uno por ventana (escena): cada ventana tiene su canal. Sin canal, la app
/// muestra Mis servidores.
@Observable
final class ChannelRouter {
    var current: ChannelRef?
    var tab: ChannelTab = .home
    /// Pila de cada pestaña, para que un enlace o un atajo pueda abrir un detalle.
    var paths: [ChannelTab: NavigationPath] = [:]
    /// Destino pedido al abrir el canal (enlace, notificación, Spotlight…): se
    /// resuelve en cuanto el canal está abierto.
    var pending: AppDestination?
    /// Acción para la pestaña dueña (ver `ChannelAction`).
    var requestedAction: ChannelAction?
    /// Enlace a algo que esta persona no puede ver: Inicio muestra el aviso.
    var launchDenied: LaunchDeniedKind?
    /// «Ir a un canal» (⌘K).
    var showsQuickSwitcher = false
    /// Sube con ⌘R: las pantallas abiertas vuelven a cargar.
    private(set) var refreshRequests = 0

    func open(_ channel: ChannelRef, destination: AppDestination? = nil) {
        if current?.id == channel.id {
            // Mismo canal: no se vuelve a abrir, solo se va al destino.
            if let destination { pending = destination }
            return
        }
        // «Al abrir Bardo»: Inicio o lo último que usaste (Ajustes personales).
        tab = PersonalPreferences.shared.initialTab()
        paths = [:]
        pending = destination
        requestedAction = nil
        launchDenied = nil
        current = channel
    }

    func close() {
        current = nil
        paths = [:]
        pending = nil
        requestedAction = nil
        launchDenied = nil
    }

    /// Sin canal abierto, un pedido («Nuevo documento», un Atajo…) espera a que
    /// se elija uno en «Ir a un canal» y se cumple ahí.
    func chooseChannel(then destination: AppDestination?) {
        if current == nil { pending = destination }
        showsQuickSwitcher = true
    }

    func requestRefresh() {
        refreshRequests += 1
    }

    /// Pila de una pestaña para `NavigationStack(path:)`.
    func path(for tab: ChannelTab) -> Binding<NavigationPath> {
        Binding(
            get: { self.paths[tab] ?? NavigationPath() },
            set: { self.paths[tab] = $0 }
        )
    }

    /// Cambia de pestaña y abre un detalle encima de su raíz.
    func navigate(to destination: ChannelDestination, in tab: ChannelTab) {
        self.tab = tab
        var path = NavigationPath()
        path.append(destination)
        paths[tab] = path
    }

    /// Va a un destino ya dentro del canal abierto.
    func apply(_ destination: AppDestination) {
        switch destination {
        case .target(let target): apply(target)
        case .newTask:
            tab = .tasks
            requestedAction = .newTask
        case .newMeeting:
            navigate(to: .newMeeting, in: .meetings)
        case .recordVoiceNote:
            tab = .voice
            requestedAction = .recordVoiceNote
        case .voiceNote(let id):
            if let id { navigate(to: .voiceNote(id), in: .voice) } else { tab = .voice }
        }
    }

    private func apply(_ target: DeepLinkTarget) {
        switch target {
        case .home: tab = .home
        case .docs: tab = .docs
        case .planner: tab = .meetings
        case .kanban: tab = .tasks
        case .meeting(let id): navigate(to: .meeting(id), in: .meetings)
        case .task(let id): navigate(to: .task(id), in: .tasks)
        // «new-doc:<título>»: el editor empieza con ese título.
        case .newDocument(let title):
            navigate(to: title.map { .newDocument(title: $0) } ?? .newDocument(personal: false), in: .docs)
        // «edit:<id>»: el lector abre directo en el editor (si se puede editar).
        case .editDocument(let id): navigate(to: .editDocument(id), in: .docs)
        case .document(let id): navigate(to: .document(id), in: .docs)
        }
    }
}

/// Detalles que se abren desde cualquier pestaña (Inicio enlaza a todos). Cada
/// módulo define su enum de rutas y su vista de destino en
/// Features/<Módulo>/<Módulo>Route.swift; aquí solo se reparte. Los atajos
/// (`.document(id)`, `.meeting(id)`, `.task(id)`…) viven junto a cada ruta.
enum ChannelDestination: Hashable {
    case docs(DocsRoute)
    case tasks(TasksRoute)
    case meetings(MeetingsRoute)
    case voice(VoiceRoute)
    case shell(ShellRoute)
}

extension View {
    /// Registra los detalles de cada módulo en la pila de navegación.
    func channelDestinations() -> some View {
        navigationDestination(for: ChannelDestination.self) { destination in
            switch destination {
            case .docs(let route): route.destination
            case .tasks(let route): route.destination
            case .meetings(let route): route.destination
            case .voice(let route): route.destination
            case .shell(let route): route.destination
            }
        }
    }
}

extension FocusedValues {
    /// El router de la ventana activa, para los comandos del menú y el teclado.
    @Entry var channelRouter: ChannelRouter?
}

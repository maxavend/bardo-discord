import SwiftUI
import UIKit

// MARK: Avisos breves (toasts)
//
// Un solo sistema para todo lo que avisa y se va solo («Documento archivado ·
// Deshacer», «Reunión creada», «No se pudo guardar…»). Cada ventana tiene un
// `ToastCenter` en el entorno (lo crea `RootView`); los stores lo reciben al
// abrir el canal. Los avisos van en cola: nunca hay dos a la vez.
//
// Dónde se ven: cada lugar que puede mostrarlos se registra con `.toastHost()`
// (la raíz de la ventana, cada pestaña, cada hoja). Solo el anfitrión más alto
// los dibuja, así una hoja abierta no los deja ocultos debajo ni salen repetidos.
// Como el anfitrión de la pestaña respeta el área segura, el aviso queda sobre
// la barra de pestañas y el accesorio inferior, sin taparlos.

/// Un aviso breve: símbolo, texto corto y, si hace falta, una sola acción.
struct Toast: Identifiable, Equatable {
    enum Style: Equatable {
        /// Información neutra, sin vibración.
        case info
        /// Algo terminó bien («Documento duplicado»).
        case success
        /// Algo que conviene revisar (un conflicto, un límite).
        case warning
        /// Algo falló.
        case error
        /// Algo está en curso («Creando el hilo…»); el siguiente aviso lo reemplaza.
        case progress

        var defaultSymbol: String {
            switch self {
            case .info: "info.circle.fill"
            case .success: "checkmark.circle.fill"
            case .warning: "exclamationmark.triangle.fill"
            case .error: "exclamationmark.circle.fill"
            case .progress: "arrow.triangle.2.circlepath"
            }
        }

        var color: Color {
            switch self {
            case .info, .progress: .secondary
            case .success: .green
            case .warning: .orange
            case .error: .red
            }
        }

        /// Vibración según el significado (ninguna para lo neutro).
        var feedback: SensoryFeedback? {
            switch self {
            case .success: .success
            case .warning: .warning
            case .error: .error
            case .info, .progress: nil
            }
        }

        /// Lo que falla suele empezar así en los textos de Bardo y de la web.
        static func inferred(from message: String) -> Style {
            let lower = message.lowercased()
            let failures = ["no se pudo", "no pudimos", "no se confirmó", "no se encontró", "error", "sin conexión"]
            return failures.contains(where: { lower.hasPrefix($0) }) ? .error : .info
        }
    }

    struct Action {
        let title: String
        let handler: @MainActor () -> Void
    }

    let id = UUID()
    var message: String
    var style: Style
    var systemImage: String
    var action: Action?
    /// Segundos visibles; sin valor se calcula por el largo del texto.
    var duration: Double?
    /// Para quitarlo luego (`ToastCenter.dismiss(tag:)`), por ejemplo un «Deshacer» que ya no aplica.
    var tag: String?

    init(_ message: String, style: Style? = nil, systemImage: String? = nil,
         action: Action? = nil, duration: Double? = nil, tag: String? = nil) {
        let style = style ?? Style.inferred(from: message)
        self.message = message
        self.style = style
        self.systemImage = systemImage ?? style.defaultSymbol
        self.action = action
        self.duration = duration
        self.tag = tag
    }

    /// Atajo para un aviso con una acción («Deshacer», «Ver»).
    init(_ message: String, style: Style? = nil, systemImage: String? = nil,
         actionTitle: String, duration: Double? = nil, tag: String? = nil,
         action: @escaping @MainActor () -> Void) {
        self.init(message, style: style, systemImage: systemImage,
                  action: Action(title: actionTitle, handler: action), duration: duration, tag: tag)
    }

    var actionTitle: String? { action?.title }

    /// Tiempo de lectura: ~2,5 s más 60 ms por carácter, entre 3 y 8 s; con una
    /// acción, al menos 6 s para alcanzar a tocarla. Con VoiceOver, el doble.
    func visibleSeconds(voiceOver: Bool) -> Double {
        var seconds = duration ?? min(8, max(3, 2.5 + Double(message.count) * 0.06))
        if action != nil { seconds = max(seconds, 6) }
        return voiceOver ? max(seconds * 2, 10) : seconds
    }

    /// Lo que se anuncia a VoiceOver.
    var announcement: String {
        if let title = action?.title { return "\(message). Acción disponible: \(title)." }
        return message
    }

    static func == (lhs: Toast, rhs: Toast) -> Bool { lhs.id == rhs.id }
}

/// Cola de avisos de una ventana y el anfitrión que los muestra.
@MainActor
@Observable
final class ToastCenter {
    /// Nivel de un anfitrión: gana el más alto y, a igual nivel, el último en aparecer.
    enum Level: Int, Comparable {
        /// La raíz de la ventana (Mis servidores, entrar).
        case window
        /// Una pestaña o pila de navegación entera.
        case container
        /// Una pantalla dentro de la pila.
        case screen
        /// Una hoja o pantalla completa.
        case modal

        static func < (lhs: Level, rhs: Level) -> Bool { lhs.rawValue < rhs.rawValue }
    }

    private struct Host: Equatable {
        let id: UUID
        let level: Level
        let order: Int
    }

    /// El aviso visible.
    private(set) var current: Toast?
    /// Los que esperan su turno.
    private(set) var queue: [Toast] = []
    /// El último aviso pedido (aunque espere en la cola); útil en pruebas.
    private(set) var latest: Toast?
    private var hosts: [Host] = []

    @ObservationIgnored private var hostOrder = 0
    @ObservationIgnored private var timer: Task<Void, Never>?
    @ObservationIgnored private var shownAt = Date.distantPast
    @ObservationIgnored private var paused = false

    /// Como mucho tres en espera: si llegan más, sale el más viejo sin acción.
    static let maxQueued = 3
    /// Pausa entre uno y otro para que la salida y la entrada no se crucen.
    static let gap: Duration = .milliseconds(280)

    init() {}

    var activeHostID: UUID? {
        hosts.max { ($0.level, $0.order) < ($1.level, $1.order) }?.id
    }

    // MARK: Mostrar

    func show(_ toast: Toast) {
        latest = toast
        // Repetido: el que está a la vista vuelve a contar; el que espera no se duplica.
        if let current, current.message == toast.message, current.style == toast.style, current.action == nil, toast.action == nil {
            schedule(current)
            return
        }
        if queue.contains(where: { $0.message == toast.message && $0.style == toast.style }) { return }

        guard let current else {
            present(toast)
            return
        }
        // Lo que estaba en curso se reemplaza por su resultado.
        if current.style == .progress {
            queue.insert(toast, at: 0)
            advance()
            return
        }
        queue.append(toast)
        if queue.count > Self.maxQueued, let index = queue.firstIndex(where: { $0.action == nil }) {
            queue.remove(at: index)
        }
        // Que el siguiente no espere demasiado: lo visible sin acción se acorta.
        if current.action == nil, !paused {
            let elapsed = Date().timeIntervalSince(shownAt)
            let remaining = current.visibleSeconds(voiceOver: UIAccessibility.isVoiceOverRunning) - elapsed
            if remaining > 1.5 { restartTimer(for: current, seconds: max(1.5, 2 - elapsed)) }
        }
    }

    func show(_ message: String, style: Toast.Style? = nil, systemImage: String? = nil, duration: Double? = nil, tag: String? = nil) {
        show(Toast(message, style: style, systemImage: systemImage, duration: duration, tag: tag))
    }

    func show(_ message: String, style: Toast.Style? = nil, systemImage: String? = nil,
              actionTitle: String, duration: Double? = nil, tag: String? = nil,
              action: @escaping @MainActor () -> Void) {
        show(Toast(message, style: style, systemImage: systemImage, actionTitle: actionTitle,
                   duration: duration, tag: tag, action: action))
    }

    // MARK: Quitar

    /// Quita el aviso visible (o el indicado) y pasa al siguiente.
    func dismiss(_ id: Toast.ID? = nil) {
        if let id, current?.id != id {
            queue.removeAll { $0.id == id }
            return
        }
        guard current != nil else { return }
        advance()
    }

    /// Quita los avisos con esa etiqueta, visibles o en espera.
    func dismiss(tag: String) {
        queue.removeAll { $0.tag == tag }
        if current?.tag == tag { advance() }
    }

    /// Ejecuta la acción del aviso visible y lo quita.
    func performAction() {
        guard let toast = current else { return }
        advance()
        toast.action?.handler()
    }

    /// Mientras se arrastra, el aviso no se va solo.
    func pause() {
        paused = true
        timer?.cancel()
    }

    func resume() {
        paused = false
        guard let current else { return }
        restartTimer(for: current, seconds: 2.5)
    }

    // MARK: Anfitriones

    func register(_ id: UUID, level: Level) {
        hosts.removeAll { $0.id == id }
        hostOrder += 1
        hosts.append(Host(id: id, level: level, order: hostOrder))
    }

    func unregister(_ id: UUID) {
        hosts.removeAll { $0.id == id }
    }

    // MARK: Interno

    private func present(_ toast: Toast) {
        current = toast
        shownAt = Date()
        AccessibilityNotification.Announcement(toast.announcement).post()
        schedule(toast)
    }

    private func schedule(_ toast: Toast) {
        guard !paused else { return }
        restartTimer(for: toast, seconds: toast.visibleSeconds(voiceOver: UIAccessibility.isVoiceOverRunning))
    }

    private func restartTimer(for toast: Toast, seconds: Double) {
        timer?.cancel()
        timer = Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            guard !Task.isCancelled, let self, self.current?.id == toast.id else { return }
            self.advance()
        }
    }

    private func advance() {
        timer?.cancel()
        current = nil
        guard !queue.isEmpty else { return }
        timer = Task { [weak self] in
            try? await Task.sleep(for: Self.gap)
            guard !Task.isCancelled, let self, self.current == nil, !self.queue.isEmpty else { return }
            self.present(self.queue.removeFirst())
        }
    }
}

extension Toast.Action: Equatable {
    static func == (lhs: Toast.Action, rhs: Toast.Action) -> Bool { lhs.title == rhs.title }
}

// MARK: Anfitrión

extension View {
    /// Lugar donde se pueden ver los avisos de la ventana. Ponlo en la raíz de
    /// cada pestaña y de cada hoja; solo el más alto los dibuja.
    /// `edge: .top` cuando abajo hay controles que no se deben tapar.
    func toastHost(_ level: ToastCenter.Level = .screen, edge: VerticalEdge = .bottom) -> some View {
        modifier(ToastHostModifier(level: level, edge: edge))
    }
}

private struct ToastHostModifier: ViewModifier {
    let level: ToastCenter.Level
    let edge: VerticalEdge

    @Environment(ToastCenter.self) private var center: ToastCenter?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var hostID = UUID()

    private var isActive: Bool { center?.activeHostID == hostID }
    private var visible: Toast? { isActive ? center?.current : nil }

    func body(content: Content) -> some View {
        content
            .overlay(alignment: edge == .top ? .top : .bottom) {
                // La animación solo envuelve el aviso, no el contenido de la pantalla.
                ZStack {
                    if let toast = visible, let center {
                        ToastBanner(toast: toast, edge: edge, center: center)
                            .id(toast.id)
                            .padding(.horizontal, 16)
                            .padding(edge == .top ? .top : .bottom, 8)
                            .transition(transition)
                    }
                }
                .animation(reduceMotion ? .easeInOut(duration: 0.2) : .spring(duration: 0.42, bounce: 0.22), value: visible?.id)
            }
            // Una vez por aviso, solo en el anfitrión que lo muestra (no al pasar de una hoja a la pantalla de abajo).
            .sensoryFeedback(trigger: center?.current?.id) { _, new in
                guard new != nil, isActive else { return nil }
                return center?.current?.style.feedback
            }
            .onAppear { center?.register(hostID, level: level) }
            .onDisappear { center?.unregister(hostID) }
    }

    private var transition: AnyTransition {
        if reduceMotion { return .opacity }
        return .asymmetric(
            insertion: .move(edge: edge == .top ? .top : .bottom).combined(with: .opacity).combined(with: .scale(scale: 0.92, anchor: edge == .top ? .top : .bottom)),
            removal: .opacity.combined(with: .scale(scale: 0.96))
        )
    }
}

/// La cápsula de Liquid Glass: símbolo, texto y una acción opcional. Se
/// cierra con un toque o deslizándola hacia el borde.
private struct ToastBanner: View {
    let toast: Toast
    let edge: VerticalEdge
    let center: ToastCenter

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var drag: CGFloat = 0

    var body: some View {
        HStack(spacing: 12) {
            icon
                .font(.body)
                .frame(width: 22)
                .accessibilityHidden(true)
            // Sin ancho fijo: un texto corto es una cápsula centrada; uno largo se parte en líneas.
            Text(toast.message)
                .font(.subheadline.weight(.medium))
                .foregroundStyle(.primary)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .lineLimit(4)
            if let action = toast.action {
                Button(action.title) { center.performAction() }
                    .font(.subheadline.weight(.semibold))
                    .buttonStyle(.borderless)
                    .foregroundStyle(Color.accentColor)
                    .fixedSize()
            }
        }
        .padding(.leading, 16)
        .padding(.trailing, toast.action == nil ? 18 : 16)
        .padding(.vertical, 12)
        .frame(minHeight: 48)
        .contentShape(.rect(cornerRadius: 24))
        .glassEffect(.regular.interactive(), in: .rect(cornerRadius: 24))
        .frame(maxWidth: 520)
        .offset(y: drag)
        .opacity(1 - min(0.6, abs(drag) / 120))
        .onTapGesture { center.dismiss(toast.id) }
        .gesture(swipe)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isStaticText)
        .accessibilityAction(.escape) { center.dismiss(toast.id) }
        .accessibilityAction(named: Text("Cerrar aviso")) { center.dismiss(toast.id) }
    }

    @ViewBuilder
    private var icon: some View {
        if toast.style == .progress {
            ProgressView()
                .controlSize(.small)
        } else {
            Image(systemName: toast.systemImage)
                .symbolRenderingMode(.hierarchical)
                .foregroundStyle(toast.style.color)
                .symbolEffect(.bounce, options: .nonRepeating, value: reduceMotion ? nil : toast.id)
        }
    }

    /// Deslizar hacia el borde lo cierra; hacia el otro lado se resiste.
    private var swipe: some Gesture {
        DragGesture(minimumDistance: 8)
            .onChanged { value in
                if drag == 0 { center.pause() }
                let towardEdge = edge == .bottom ? value.translation.height : -value.translation.height
                let resisted = towardEdge > 0 ? towardEdge : towardEdge / 6
                drag = edge == .bottom ? resisted : -resisted
            }
            .onEnded { value in
                let towardEdge = edge == .bottom ? value.predictedEndTranslation.height : -value.predictedEndTranslation.height
                if towardEdge > 50 {
                    center.dismiss(toast.id)
                    center.resume()
                } else {
                    withAnimation(reduceMotion ? nil : .spring(duration: 0.3)) { drag = 0 }
                    center.resume()
                }
            }
    }
}

#if DEBUG
#Preview("Avisos") {
    @Previewable @State var center = ToastCenter()
    NavigationStack {
        List {
            Button("Éxito") { center.show("Documento duplicado", style: .success) }
            Button("Con deshacer") {
                center.show("Documento archivado", style: .success, systemImage: "archivebox.fill", actionTitle: "Deshacer") {}
            }
            Button("Error") { center.show("No se pudo guardar el cambio. Inténtalo de nuevo.") }
            Button("Aviso largo") {
                center.show("Otra persona cambió el título de la tarea #12 al mismo tiempo que tú. Quedó su cambio; revisa la tarea si quieres volver a aplicar el tuyo.", style: .warning)
            }
        }
        .navigationTitle("Avisos")
    }
    .toastHost(.window)
    .environment(center)
}
#endif

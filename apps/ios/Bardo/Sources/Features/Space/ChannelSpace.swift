import Foundation
import Observation
import SwiftUI

/// Un canal abierto: su conexión (token propio), su identidad y contexto, y los
/// datos de cada módulo en su propio store (`docs`, `tasks`, `meetings`). Cada
/// módulo falla por separado: lo que sí cargó se muestra igual, y un error al
/// actualizar no borra nada.
///
/// Un módulo nuevo agrega su store en su carpeta y aquí solo una línea `let`,
/// su `attach` en `open` y su `reload` en `reload`.
@Observable
final class ChannelSpace {
    enum Opening: Equatable {
        case opening
        case open
        case failed(BardoError)
    }

    let channel: ChannelRef
    let docs = DocsStore()
    let tasks = TasksStore()
    let meetings = MeetingsStore()

    private(set) var opening: Opening = .opening
    private(set) var context: ChannelContext?
    private(set) var connection: (any ChannelAPI)?
    /// La persona perdió el acceso al canal en Discord (o se archivó) mientras
    /// estaba abierto: se muestra «Ya no tienes acceso a este canal de Discord».
    private(set) var accessLost: BardoError?
    /// Cuándo se vuelve a intentar abrir solo (Discord no responde, 429, sin conexión).
    private(set) var autoRetryAt: Date?
    /// Intentos automáticos seguidos (para la espera creciente y el tope).
    private(set) var autoRetries = 0
    /// Última carga completa sin error de red.
    private(set) var lastLoadedAt: Date?
    /// La persona de la sesión: la copia local de Tareas solo se muestra a
    /// quien la guardó (se fija antes de abrir).
    @ObservationIgnored var userID: String?
    @ObservationIgnored private var lastAccessCheck: Date?

    init(channel: ChannelRef) {
        self.channel = channel
    }

    /// Un enlace abre el canal solo con ids: hasta que llega el contexto, «canal».
    var channelName: String {
        let name = context?.channelName ?? channel.channelName
        return name.isEmpty ? "canal" : name
    }
    var guildName: String { context?.guildName ?? channel.guildName }
    /// Ya se conoce el nombre real (del contexto o de la lista de canales).
    var hasChannelName: Bool { !(context?.channelName ?? channel.channelName).isEmpty }
    var timeZone: TimeZone { context?.timeZone.flatMap(TimeZone.init(identifier:)) ?? .current }
    /// Hoy en la zona del espacio, «YYYY-MM-DD».
    func today(_ now: Date = .now) -> String { BardoDates.dayISO(now, in: timeZone) }

    /// Secciones que no cargaron, para el aviso «No pudimos cargar …».
    var failedSections: [String] {
        var names: [String] = []
        if case .failed = docs.documents { names.append("Documentos") }
        if case .failed = meetings.meetings { names.append("Reuniones") }
        return names
    }

    func open(using api: any BardoAPI) async {
        if connection == nil {
            opening = .opening
            autoRetryAt = nil
            do {
                let connection = try await api.openChannel(channel)
                docs.attach(connection)
                // Antes de leer la copia local: así Inicio nunca muestra el
                // tablero guardado por otra cuenta en este dispositivo.
                tasks.bind(userID: userID)
                tasks.attach(connection)
                meetings.attach(connection)
                self.connection = connection
            } catch {
                let failure = error.asBardoError
                opening = .failed(failure)
                // Discord no responde o hay demasiadas solicitudes: se reintenta solo,
                // con cuenta regresiva (como «Volviendo a intentar…» en la web).
                if let delay = AutoRetry.delay(for: failure, attempt: autoRetries + 1) {
                    autoRetries += 1
                    autoRetryAt = Date().addingTimeInterval(delay)
                } else {
                    autoRetryAt = nil
                }
                return
            }
        }
        autoRetries = 0
        autoRetryAt = nil
        accessLost = nil
        opening = .open
        await reload()
    }

    /// Reintento pedido por la persona: vuelve a contar desde cero.
    func retryOpen(using api: any BardoAPI) async {
        autoRetries = 0
        await open(using: api)
    }

    /// Recarga el contexto y todos los módulos a la vez.
    func reload() async {
        guard connection != nil else { return }
        // Tareas en el MainActor: todas esperan la red a la vez sin cruzar aislamientos.
        let loads = [
            Task { await self.reloadContext() },
            Task { await self.docs.reload() },
            Task { await self.meetings.reload() },
            Task { await self.tasks.reload() },
        ]
        for load in loads { await load.value }
        if failedSections.isEmpty { lastLoadedAt = Date() }
        // Un módulo que responde 403 puede significar que se perdió el acceso al canal.
        // Con el mismo tope de 20 s que el resto de las revisiones.
        if moduleErrors.contains(where: { $0.status == 403 }) {
            await checkAccess()
        }
    }

    private var moduleErrors: [BardoError] {
        var errors: [BardoError] = []
        if case .failed(let error) = docs.documents { errors.append(error) }
        if case .failed(let error) = meetings.meetings { errors.append(error) }
        if case .failed(let error) = tasks.kanban { errors.append(error) }
        return errors
    }

    /// HEAD /api/discord/channel-context, como la web cada 60 s y al volver a la
    /// app (main.jsx). Solo con conexión; un fallo de red no dice nada. Un 403
    /// muestra la pantalla de acceso perdido; un 401 tras pedir otro token lo
    /// resuelve la sesión (vuelve a la pantalla de inicio).
    func checkAccess(force: Bool = false) async {
        guard opening == .open, let checker = connection as? any ChannelSystemAPI else { return }
        if !force, let lastAccessCheck, Date().timeIntervalSince(lastAccessCheck) < 20 { return }
        lastAccessCheck = Date()
        do {
            try await checker.checkChannelAccess()
            if accessLost != nil { accessLost = nil }
        } catch {
            let failure = error.asBardoError
            if failure.status == 403 || failure.status == 404 {
                accessLost = .server(status: 403, code: failure.code ?? "forbidden", message: "Ya no tienes acceso a este canal de Discord.")
            }
        }
    }

    /// Resuelve el destino de un enlace con el servidor (x-bardo-custom-id): un
    /// destino negado va a Inicio con su aviso. Sin conexión, se va al destino
    /// pedido y cada pantalla explica si no puede abrirlo.
    func resolve(_ destination: AppDestination) async -> (destination: AppDestination?, denied: LaunchDeniedKind?) {
        guard case .target(let requested) = destination, requested.shareKind != nil else {
            return (destination, nil)
        }
        guard let resolver = connection as? any ChannelSystemAPI,
              let context = try? await resolver.resolveLaunch(requested) else {
            return (destination, nil)
        }
        let result = LaunchResolution.resolve(requested: requested, context: context)
        return (result.target.map(AppDestination.target), result.denied)
    }

    /// Envía ya lo pendiente de Reuniones (al ir a segundo plano o cerrar el
    /// canal). Lo que no llegue queda en la cola del dispositivo.
    func flushPending() async {
        await meetings.sync?.flushAll()
    }

    /// Volvió la conexión: Reuniones reintenta lo pendiente sin esperar.
    func retryPending() {
        meetings.sync?.retryNow()
    }

    func reloadContext() async {
        guard let connection else { return }
        if let loaded = try? await connection.context() { context = loaded }
    }

    /// Los avisos de los módulos van a la cola de la ventana que muestra el canal.
    func attachToasts(_ center: ToastCenter) {
        docs.toasts = center
        tasks.toasts = center
        meetings.toasts = center
    }
}

extension View {
    /// Pone el canal y los stores de sus módulos en el entorno de la vista, y
    /// conecta sus avisos con los de la ventana.
    func channelSpaceEnvironment(_ space: ChannelSpace) -> some View {
        modifier(ChannelSpaceEnvironment(space: space))
    }
}

private struct ChannelSpaceEnvironment: ViewModifier {
    let space: ChannelSpace
    @Environment(ToastCenter.self) private var toasts: ToastCenter?

    func body(content: Content) -> some View {
        content
            .environment(space)
            .environment(space.docs)
            .environment(space.tasks)
            .environment(space.meetings)
            .onAppear { if let toasts { space.attachToasts(toasts) } }
    }
}

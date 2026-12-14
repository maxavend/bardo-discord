import Foundation
import Network
import Observation

/// Si el dispositivo tiene conexión, para avisar «Sin conexión» o reintentar
/// cuando vuelve. Hay una sola instancia para toda la app (`Connectivity.shared`).
@Observable
final class Connectivity {
    static let shared = Connectivity()

    /// Hay una ruta de red utilizable.
    private(set) var isOnline = true
    /// Datos móviles o punto de acceso: conviene no descargar audio pesado.
    private(set) var isExpensive = false
    /// Modo de datos reducidos activado.
    private(set) var isConstrained = false

    @ObservationIgnored private let monitor = NWPathMonitor()

    private init() {
        monitor.pathUpdateHandler = { @Sendable [weak self] path in
            let online = path.status == .satisfied
            let expensive = path.isExpensive
            let constrained = path.isConstrained
            Task { @MainActor in
                self?.update(online: online, expensive: expensive, constrained: constrained)
            }
        }
        monitor.start(queue: DispatchQueue(label: "app.bardo.connectivity", qos: .utility))
    }

    private func update(online: Bool, expensive: Bool, constrained: Bool) {
        if isOnline != online { isOnline = online }
        if isExpensive != expensive { isExpensive = expensive }
        if isConstrained != constrained { isConstrained = constrained }
    }
}

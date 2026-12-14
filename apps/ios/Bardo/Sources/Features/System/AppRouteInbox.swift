import Observation
import SwiftUI

/// Pedidos que llegan desde fuera de una ventana: notificaciones, Atajos y Siri,
/// accesos rápidos del ícono y Spotlight. La primera ventana activa con sesión
/// los toma (`take()`); los enlaces que abre el sistema con `.onOpenURL` van
/// directo a la ventana que los recibe.
@Observable
final class AppRouteInbox {
    static let shared = AppRouteInbox()

    private(set) var pending: AppRoute?
    /// Sube con cada pedido, para que `onChange` vea dos pedidos iguales seguidos.
    private(set) var sequence = 0

    private init() {}

    func submit(_ route: AppRoute) {
        pending = route
        sequence += 1
    }

    func submit(url: URL) {
        if let route = DeepLink.route(from: url) { submit(route) }
    }

    func take() -> AppRoute? {
        defer { pending = nil }
        return pending
    }
}

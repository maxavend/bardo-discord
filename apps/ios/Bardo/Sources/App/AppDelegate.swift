import SwiftUI
import UIKit
import UserNotifications

/// Lo que SwiftUI no cubre: tocar una notificación de Bardo y los accesos
/// rápidos del ícono. Ambos dejan su enlace en `AppRouteInbox`.
final class BardoAppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        // Antes de terminar de abrir: así llega también el toque que abrió la app.
        UNUserNotificationCenter.current().delegate = self
        ReminderScheduler.shared.registerCategories()
        return true
    }

    func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
        configuration.delegateClass = BardoSceneDelegate.self
        return configuration
    }

    // MARK: Notificaciones

    /// Con la app abierta, el recordatorio igual se muestra.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        guard response.actionIdentifier != UNNotificationDismissActionIdentifier,
              let raw = response.notification.request.content.userInfo["url"] as? String,
              let url = URL(string: raw) else { return }
        await MainActor.run { AppRouteInbox.shared.submit(url: url) }
    }
}

/// Accesos rápidos del ícono (mantener pulsado): al abrir la app o con ella abierta.
final class BardoSceneDelegate: NSObject, UIWindowSceneDelegate {
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        if let item = connectionOptions.shortcutItem, let route = QuickActions.route(for: item) {
            AppRouteInbox.shared.submit(route)
        }
    }

    func windowScene(_ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem, completionHandler: @escaping (Bool) -> Void) {
        guard let route = QuickActions.route(for: shortcutItem) else {
            completionHandler(false)
            return
        }
        AppRouteInbox.shared.submit(route)
        completionHandler(true)
    }
}

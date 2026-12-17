import ActivityKit
import Foundation
import UserNotifications

/// Actividad en vivo de la reunión en este iPhone: se inicia cuando esta
/// persona dirige la reunión (Iniciar, Reanudar, Reabrir) y se actualiza solo
/// en las transiciones. El reloj corre en el sistema.
@MainActor
final class MeetingLiveActivity {
    typealias State = MeetingActivityAttributes.ContentState

    let meetingID: String
    private var activityID: String?
    private var lastState: State?

    init(meetingID: String) {
        self.meetingID = meetingID
        // Una actividad que quedó de antes (la app se cerró con la reunión en curso).
        activityID = Activity<MeetingActivityAttributes>.activities.first { $0.attributes.meetingID == meetingID }?.id
    }

    var isRunning: Bool { activityID != nil }

    func start(title: String, channelLabel: String, state: State) {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        if activityID != nil {
            update(state)
            return
        }
        let attributes = MeetingActivityAttributes(meetingID: meetingID, title: title, channelLabel: channelLabel)
        let content = ActivityContent(state: state, staleDate: state.endDate.map { $0.addingTimeInterval(60 * 60) })
        activityID = (try? Activity.request(attributes: attributes, content: content, pushType: nil))?.id
        lastState = state
    }

    func update(_ state: State) {
        guard let activityID, state != lastState else { return }
        lastState = state
        Task { await Self.push(id: activityID, state: state, end: false) }
    }

    /// Termina con el resumen a la vista unos minutos.
    func end(final state: State?) {
        guard let activityID else { return }
        self.activityID = nil
        lastState = nil
        Task { await Self.push(id: activityID, state: state, end: true) }
    }

    @concurrent
    private static func push(id: String, state: State?, end: Bool) async {
        guard let activity = Activity<MeetingActivityAttributes>.activities.first(where: { $0.id == id }) else { return }
        if end {
            let content = state.map { ActivityContent(state: $0, staleDate: nil) }
            await activity.end(content, dismissalPolicy: content == nil ? .immediate : .after(.now.addingTimeInterval(15 * 60)))
        } else if let state {
            await activity.update(ActivityContent(state: state, staleDate: nil))
        }
    }
}

/// Avisos locales del bloque (5 min antes y al cumplirse el tiempo), para
/// cuando Bardo no está a la vista. Se vuelven a programar en cada cambio.
@MainActor
enum MeetingBlockAlerts {
    private static func identifier(_ meetingID: String, _ kind: MeetingLiveRules.Alert.Kind) -> String {
        "bardo.meeting.\(meetingID).\(kind.rawValue)"
    }

    static func schedule(_ alerts: [MeetingLiveRules.Alert], meetingID: String, url: URL?) {
        let center = UNUserNotificationCenter.current()
        cancel(meetingID: meetingID)
        guard !alerts.isEmpty else { return }
        Task {
            let settings = await center.notificationSettings()
            guard [.authorized, .provisional, .ephemeral].contains(settings.authorizationStatus) else { return }
            for alert in alerts {
                let content = UNMutableNotificationContent()
                content.title = alert.title
                content.body = alert.body
                content.sound = .default
                content.interruptionLevel = .timeSensitive
                content.threadIdentifier = "bardo.meeting.\(meetingID)"
                if let url { content.userInfo = ["url": url.absoluteString] }
                let interval = max(1, alert.date.timeIntervalSinceNow)
                let trigger = UNTimeIntervalNotificationTrigger(timeInterval: interval, repeats: false)
                try? await center.add(UNNotificationRequest(identifier: identifier(meetingID, alert.kind), content: content, trigger: trigger))
            }
        }
    }

    static func cancel(meetingID: String) {
        let ids = [MeetingLiveRules.Alert.Kind.fiveMinutes, .timeUp].map { identifier(meetingID, $0) }
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: ids)
    }

    private static let prePromptDeclinedKey = "bardo.meetings.alerts-preprompt-declined"

    /// Conviene explicar los avisos antes de pedir el permiso: nunca se pidió
    /// y la persona no dijo «Ahora no» antes.
    static func shouldExplainPermission() async -> Bool {
        guard !UserDefaults.standard.bool(forKey: prePromptDeclinedKey) else { return false }
        return await UNUserNotificationCenter.current().notificationSettings().authorizationStatus == .notDetermined
    }

    /// «Ahora no» en la explicación: no se vuelve a preguntar al iniciar otra reunión.
    static func declinePermission() {
        UserDefaults.standard.set(true, forKey: prePromptDeclinedKey)
    }

    /// Pide permiso (tras la explicación, al iniciar una reunión: el momento en que sirve).
    static func requestPermissionIfNeeded() async {
        let center = UNUserNotificationCenter.current()
        guard await center.notificationSettings().authorizationStatus == .notDetermined else { return }
        _ = try? await center.requestAuthorization(options: [.alert, .sound])
    }
}

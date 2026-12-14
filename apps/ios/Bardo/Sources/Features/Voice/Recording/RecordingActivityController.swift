import ActivityKit
import Foundation

/// Inicia, actualiza y cierra la actividad en vivo de una grabación. El reloj
/// corre solo en el sistema: solo se actualiza al pausar o reanudar.
final class RecordingActivityController {
    typealias State = RecordingActivityAttributes.ContentState

    /// Id de la actividad en curso (la actividad se busca por id fuera del actor principal).
    private var activityID: String?

    func start(noteID: String, name: String, sourcesLabel: String, elapsed: TimeInterval) {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        end()
        let attributes = RecordingActivityAttributes(noteID: noteID, name: name, sourcesLabel: sourcesLabel)
        let state = State(startDate: .now.addingTimeInterval(-elapsed), isPaused: false, elapsedWhenPaused: nil, level: 0)
        activityID = (try? Activity.request(attributes: attributes, content: ActivityContent(state: state, staleDate: nil), pushType: nil))?.id
    }

    func update(isPaused: Bool, elapsed: TimeInterval) {
        guard let activityID else { return }
        let state = State(
            startDate: .now.addingTimeInterval(-elapsed),
            isPaused: isPaused,
            elapsedWhenPaused: isPaused ? elapsed : nil,
            level: 0
        )
        Task { await Self.push(id: activityID, state: state) }
    }

    func end() {
        guard let activityID else { return }
        self.activityID = nil
        Task { await Self.push(id: activityID, state: nil) }
    }

    /// Al arrancar la app, cierra actividades de grabaciones que ya no existen.
    static func endOrphans() {
        Task { await endAll() }
    }

    @concurrent
    private static func push(id: String, state: State?) async {
        guard let activity = Activity<RecordingActivityAttributes>.activities.first(where: { $0.id == id }) else { return }
        if let state {
            await activity.update(ActivityContent(state: state, staleDate: nil))
        } else {
            await activity.end(nil, dismissalPolicy: .immediate)
        }
    }

    @concurrent
    private static func endAll() async {
        for activity in Activity<RecordingActivityAttributes>.activities {
            await activity.end(nil, dismissalPolicy: .immediate)
        }
    }
}

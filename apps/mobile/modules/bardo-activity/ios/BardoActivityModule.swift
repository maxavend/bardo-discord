import ActivityKit
import ExpoModulesCore
import Foundation

public final class BardoActivityModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BardoActivity")
    AsyncFunction("sync") { (status: String, elapsedMs: Double) async throws in
      typealias Recording = Activity<RecordingAttributes>
      let current = Recording.activities
      guard status == "recording" || status == "paused" else {
        for activity in current { await activity.end(nil, dismissalPolicy: .immediate) }
        return
      }
      guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
      let elapsed = max(0, elapsedMs / 1000)
      let state = RecordingAttributes.ContentState(
        since: Date().addingTimeInterval(-elapsed),
        pausedSeconds: status == "paused" ? Int(elapsed) : nil
      )
      let content = ActivityContent(state: state, staleDate: nil)
      if let first = current.first {
        await first.update(content)
        for extra in current.dropFirst() { await extra.end(nil, dismissalPolicy: .immediate) }
      } else {
        _ = try Recording.request(attributes: RecordingAttributes(), content: content, pushType: nil)
      }
    }
  }
}

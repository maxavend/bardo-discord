import ActivityKit
import Foundation

struct RecordingAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    var since: Date
    var pausedSeconds: Int?
  }
}

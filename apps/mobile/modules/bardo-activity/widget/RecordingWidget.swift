import ActivityKit
import SwiftUI
import WidgetKit

private let lilac = Color(red: 0.77, green: 0.51, blue: 1)

private struct RecordingTime: View {
  let state: RecordingAttributes.ContentState
  var body: some View {
    Group {
      if let s = state.pausedSeconds {
        Text(Duration.seconds(s).formatted(.time(pattern: s >= 3600 ? .hourMinuteSecond : .minuteSecond)))
      } else {
        Text(timerInterval: state.since...Date.distantFuture, countsDown: false)
      }
    }
    .monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
    .multilineTextAlignment(.trailing)
  }
}

@main
struct BardoRecording: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: RecordingAttributes.self) { context in
      let paused = context.state.pausedSeconds != nil
      HStack(spacing: 12) {
        Image(systemName: paused ? "pause.fill" : "waveform")
          .font(.title2).foregroundStyle(lilac)
        VStack(alignment: .leading, spacing: 3) {
          Text("Bardo").font(.subheadline.weight(.medium)).foregroundStyle(lilac)
          Text(paused ? "Grabación en pausa" : "Grabando nota de voz").font(.headline)
        }.layoutPriority(1)
        Spacer(minLength: 0)
        RecordingTime(state: context.state).font(.title2.weight(.semibold)).frame(maxWidth: 110, alignment: .trailing)
      }
      .foregroundStyle(.white).padding(18)
      .activityBackgroundTint(Color(red: 0.086, green: 0.082, blue: 0.11))
      .activitySystemActionForegroundColor(lilac)
    } dynamicIsland: { context in
      let paused = context.state.pausedSeconds != nil
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          Label("Bardo", systemImage: paused ? "pause.fill" : "waveform").foregroundStyle(lilac)
        }
        DynamicIslandExpandedRegion(.trailing) {
          RecordingTime(state: context.state).font(.headline).frame(width: 92)
        }
        DynamicIslandExpandedRegion(.bottom) {
          Text(paused ? "Grabación en pausa" : "Grabando nota de voz")
            .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 6)
        }
      } compactLeading: {
        Image(systemName: paused ? "pause.fill" : "waveform").foregroundStyle(lilac)
      } compactTrailing: {
        RecordingTime(state: context.state).font(.caption.weight(.semibold)).frame(width: 52)
      } minimal: {
        Image(systemName: paused ? "pause.fill" : "mic.fill").foregroundStyle(lilac)
      }.keylineTint(lilac)
    }
  }
}

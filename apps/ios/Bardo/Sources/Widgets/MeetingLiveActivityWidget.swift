import ActivityKit
import SwiftUI
import WidgetKit

/// Reunión en curso en la pantalla bloqueada y en la Dynamic Island: bloque,
/// tema y el reloj del bloque, que corre solo («Quedan», «+» al pasarse,
/// «Sin límite»). Un punto rojo si se está grabando el tema.
struct MeetingLiveActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: MeetingActivityAttributes.self) { context in
            MeetingLockScreenView(attributes: context.attributes, state: context.state)
                .padding()
                .activityBackgroundTint(nil)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    MeetingPhaseIcon(state: context.state)
                        .font(.title3)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    MeetingClockText(state: context.state)
                        .font(.title3.monospacedDigit().weight(.semibold))
                        .multilineTextAlignment(.trailing)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(context.attributes.title)
                            .font(.headline)
                            .lineLimit(1)
                        if let current = MeetingLiveText.current(context.state) {
                            Text(current)
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                        if let progress = context.state.progress {
                            ProgressView(value: progress)
                                .tint(.accentColor)
                                .accessibilityLabel("Temas tratados")
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            } compactLeading: {
                MeetingPhaseIcon(state: context.state)
            } compactTrailing: {
                MeetingClockText(state: context.state, compact: true)
                    .monospacedDigit()
                    .frame(maxWidth: 56)
            } minimal: {
                MeetingPhaseIcon(state: context.state)
                    .accessibilityLabel("Reunión en curso")
            }
            .keylineTint(.accentColor)
        }
    }
}

private struct MeetingLockScreenView: View {
    let attributes: MeetingActivityAttributes
    let state: MeetingActivityAttributes.ContentState

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .center, spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(attributes.title)
                        .font(.headline)
                        .lineLimit(1)
                    if let current = MeetingLiveText.current(state) {
                        Text(current)
                            .font(.subheadline)
                            .lineLimit(2)
                    }
                    Text(state.summary ?? attributes.channelLabel)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 8)
                VStack(alignment: .trailing, spacing: 2) {
                    MeetingClockText(state: state)
                        .font(.title2.monospacedDigit().weight(.semibold))
                        .multilineTextAlignment(.trailing)
                    HStack(spacing: 4) {
                        if state.isRecording {
                            Circle()
                                .fill(state.isRecordingPaused ? Color.secondary : Color.red)
                                .frame(width: 7, height: 7)
                                .accessibilityHidden(true)
                        }
                        Text(MeetingLiveText.phase(state))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            if let progress = state.progress, !state.isCompleted {
                ProgressView(value: progress)
                    .tint(.accentColor)
                    .accessibilityLabel("Temas tratados")
            }
        }
        .accessibilityElement(children: .combine)
    }
}

private struct MeetingPhaseIcon: View {
    let state: MeetingActivityAttributes.ContentState

    var body: some View {
        if state.isRecording && !state.isRecordingPaused && !state.isPaused {
            Image(systemName: "record.circle")
                .foregroundStyle(.red)
                .accessibilityLabel("Grabando")
        } else if state.isCompleted {
            Image(systemName: "checkmark.circle")
                .foregroundStyle(.tint)
                .accessibilityLabel("Reunión terminada")
        } else if state.isPaused {
            Image(systemName: "pause.circle")
                .foregroundStyle(.tint)
                .accessibilityLabel("En pausa")
        } else if state.isBreak {
            Image(systemName: "cup.and.saucer")
                .foregroundStyle(.tint)
                .accessibilityLabel("Descanso")
        } else {
            Image(systemName: "calendar")
                .foregroundStyle(.tint)
                .accessibilityLabel("Reunión en curso")
        }
    }
}

/// Reloj del bloque: corre solo, sin actualizar la actividad cada segundo.
private struct MeetingClockText: View {
    let state: MeetingActivityAttributes.ContentState
    var compact = false

    var body: some View {
        if state.isCompleted {
            Image(systemName: "flag.checkered")
                .accessibilityLabel("Terminada")
        } else if state.isPaused {
            if state.isUnlimited, let elapsed = state.elapsedWhenPaused {
                Text(Duration.seconds(elapsed), format: .time(pattern: .minuteSecond))
            } else if let remaining = state.remainingWhenPaused {
                if remaining >= 0 {
                    Text(Duration.seconds(remaining), format: .time(pattern: .minuteSecond))
                } else {
                    HStack(spacing: 0) {
                        Text("+")
                        Text(Duration.seconds(-remaining), format: .time(pattern: .minuteSecond))
                    }
                }
            } else {
                Text("—")
            }
        } else if state.isUnlimited, let start = state.blockStartDate {
            Text(start, style: .timer)
        } else if let end = state.endDate {
            if end > .now {
                Text(timerInterval: Date.now...end, countsDown: true)
            } else {
                // Pasado de su tiempo: cuenta hacia arriba desde el fin.
                HStack(spacing: 0) {
                    Text("+")
                    Text(end, style: .timer)
                }
            }
        } else {
            Text("—")
        }
    }
}

private enum MeetingLiveText {
    /// «Bloque · Tema», o «Descanso».
    static func current(_ state: MeetingActivityAttributes.ContentState) -> String? {
        if state.isBreak { return "Descanso" }
        let parts = [state.blockTitle, state.pointTitle].compactMap { $0?.isEmpty == false ? $0 : nil }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// Mismas etiquetas que la web (session-runner.js).
    static func phase(_ state: MeetingActivityAttributes.ContentState) -> String {
        switch state.phase {
        case "paused": return "En pausa"
        case "completed": return "Terminada"
        default:
            if state.isUnlimited { return "Sin límite" }
            if let end = state.endDate, end <= .now { return "Tiempo cumplido" }
            return "Quedan"
        }
    }
}

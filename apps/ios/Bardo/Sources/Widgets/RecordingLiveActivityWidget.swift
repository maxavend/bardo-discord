import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

/// Grabación de voz en curso en la pantalla bloqueada y en la Dynamic Island,
/// con el reloj que corre solo (`Text(timerInterval:)`) y botones para pausar
/// o detener sin buscar la app.
struct RecordingLiveActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: RecordingActivityAttributes.self) { context in
            RecordingLockScreenView(attributes: context.attributes, state: context.state)
                .padding()
                .activityBackgroundTint(nil)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    RecordingIcon(state: context.state)
                        .font(.title2)
                        .padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    RecordingElapsedText(state: context.state)
                        .font(.title3.monospacedDigit().weight(.semibold))
                        .padding(.trailing, 4)
                }
                DynamicIslandExpandedRegion(.center) {
                    VStack(spacing: 0) {
                        Text(context.attributes.name)
                            .font(.headline)
                            .lineLimit(1)
                        Text(RecordingText.status(context.state, source: context.attributes.sourcesLabel))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }
                DynamicIslandExpandedRegion(.bottom) {
                    RecordingControls(state: context.state)
                        .padding(.top, 4)
                }
            } compactLeading: {
                RecordingIcon(state: context.state)
            } compactTrailing: {
                RecordingElapsedText(state: context.state)
                    .monospacedDigit()
                    .frame(maxWidth: 52)
            } minimal: {
                RecordingIcon(state: context.state)
            }
            .keylineTint(.red)
        }
    }
}

private struct RecordingLockScreenView: View {
    let attributes: RecordingActivityAttributes
    let state: RecordingActivityAttributes.ContentState

    var body: some View {
        VStack(spacing: 12) {
            HStack(spacing: 12) {
                RecordingIcon(state: state)
                    .font(.title2)
                VStack(alignment: .leading, spacing: 2) {
                    Text(attributes.name)
                        .font(.headline)
                        .lineLimit(1)
                    Text(RecordingText.status(state, source: attributes.sourcesLabel))
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 8)
                RecordingElapsedText(state: state)
                    .font(.title2.monospacedDigit().weight(.semibold))
            }
            .accessibilityElement(children: .combine)
            RecordingControls(state: state)
        }
    }
}

/// Pausar/Reanudar y Detener (App Intents de la actividad en vivo).
private struct RecordingControls: View {
    let state: RecordingActivityAttributes.ContentState

    var body: some View {
        HStack(spacing: 12) {
            Button(intent: ToggleVoiceRecordingPauseIntent()) {
                Label(state.isPaused ? "Reanudar" : "Pausar", systemImage: state.isPaused ? "play.fill" : "pause.fill")
                    .frame(maxWidth: .infinity)
            }
            .tint(.secondary)
            .accessibilityLabel(state.isPaused ? "Reanudar grabación" : "Pausar grabación")
            Button(intent: StopVoiceRecordingIntent()) {
                Label("Detener", systemImage: "stop.fill")
                    .frame(maxWidth: .infinity)
            }
            .tint(.red)
            .accessibilityLabel("Detener grabación")
        }
        .buttonStyle(.bordered)
        .buttonBorderShape(.capsule)
        .font(.subheadline.weight(.semibold))
    }
}

private struct RecordingIcon: View {
    let state: RecordingActivityAttributes.ContentState

    var body: some View {
        Image(systemName: state.isPaused ? "pause.circle.fill" : "waveform")
            .foregroundStyle(state.isPaused ? Color.secondary : Color.red)
            .symbolEffect(.variableColor.iterative, isActive: !state.isPaused)
            .accessibilityLabel(state.isPaused ? "Grabación en pausa" : "Grabando")
    }
}

/// Tiempo grabado: corre solo mientras se graba.
private struct RecordingElapsedText: View {
    let state: RecordingActivityAttributes.ContentState

    var body: some View {
        if state.isPaused {
            Text(Duration.seconds(state.elapsedWhenPaused ?? 0), format: .time(pattern: .minuteSecond))
        } else {
            Text(timerInterval: state.startDate...Date.distantFuture, countsDown: false)
                .multilineTextAlignment(.trailing)
        }
    }
}

private enum RecordingText {
    /// «Grabando · Micrófono» o «En pausa · AirPods Pro».
    static func status(_ state: RecordingActivityAttributes.ContentState, source: String) -> String {
        "\(state.isPaused ? "En pausa" : "Grabando") · \(source)"
    }
}

// MARK: Centro de control

/// Control «Grabar nota» para el Centro de control, la pantalla bloqueada y el
/// botón de Acción: abre Bardo grabando.
struct RecordingControlWidget: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "app.bardo.voice.record") {
            ControlWidgetButton(action: StartVoiceRecordingIntent()) {
                Label("Grabar nota", systemImage: "mic.fill")
            }
        }
        .displayName("Grabar nota de voz")
        .description("Empieza a grabar una nota de voz en Bardo.")
    }
}

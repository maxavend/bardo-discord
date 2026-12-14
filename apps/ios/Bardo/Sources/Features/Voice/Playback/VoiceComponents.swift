import SwiftUI
import UniformTypeIdentifiers

// MARK: Onda

/// Onda de barras (los picos de `waveformPeaks`). Lo reproducido va en el
/// acento; tocar o arrastrar busca. La accesibilidad la da el control de
/// posición que la acompaña, así que la onda en sí queda oculta para VoiceOver.
struct VoiceWaveformView: View {
    let peaks: [Float]
    var progress: Double = 0
    var height: CGFloat = 56

    var body: some View {
        Canvas { context, size in
            guard !peaks.isEmpty else { return }
            let gap: CGFloat = peaks.count > 128 ? 1 : 2
            let barWidth = max(1, (size.width - gap * CGFloat(peaks.count - 1)) / CGFloat(peaks.count))
            for (index, peak) in peaks.enumerated() {
                let x = CGFloat(index) * (barWidth + gap)
                let barHeight = max(3, size.height * CGFloat(peak))
                let rect = CGRect(x: x, y: (size.height - barHeight) / 2, width: barWidth, height: barHeight)
                let played = (Double(index) + 0.5) / Double(peaks.count) <= progress
                context.fill(Path(roundedRect: rect, cornerRadius: barWidth / 2),
                             with: played ? .style(.tint) : .style(.secondary.opacity(0.55)))
            }
        }
        .frame(height: height)
        .contentShape(.rect)
        .accessibilityHidden(true)
    }
}

/// Onda con su ancho medido, para buscar con el dedo.
struct SeekableWaveform: View {
    let peaks: [Float]
    let progress: Double
    var height: CGFloat = 56
    let onSeek: (Double) -> Void

    @State private var width: CGFloat = 1

    var body: some View {
        VoiceWaveformView(peaks: peaks, progress: progress, height: height)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = max($0, 1) }
            .gesture(DragGesture(minimumDistance: 0).onChanged { value in
                onSeek(min(max(value.location.x / width, 0), 1))
            })
    }
}

/// Onda en vivo mientras se graba: los niveles recientes, de derecha a izquierda.
struct LiveLevelsView: View {
    let levels: [Float]
    var active = true

    var body: some View {
        Canvas { context, size in
            let count = 72
            let gap: CGFloat = 2
            let width = max(1, (size.width - gap * CGFloat(count - 1)) / CGFloat(count))
            let values = Array(repeating: Float(0), count: max(0, count - levels.count)) + levels.suffix(count)
            for (index, level) in values.enumerated() {
                let height = max(3, size.height * CGFloat(level))
                let rect = CGRect(x: CGFloat(index) * (width + gap), y: (size.height - height) / 2, width: width, height: height)
                context.fill(Path(roundedRect: rect, cornerRadius: width / 2), with: active ? .color(.red) : .style(.secondary))
            }
        }
        .accessibilityHidden(true)
    }
}

// MARK: Medidor

/// Medidor de una entrada (SoundMeter.jsx): nombre, estado, dBFS y barra.
struct SoundMeterView: View {
    let label: String
    let signal: VoiceSignal

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline) {
                    Text(label).font(.footnote.weight(.medium))
                    Spacer()
                    status
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(label).font(.footnote.weight(.medium))
                    status
                }
            }
            Gauge(value: signal.level) {
                Text("Nivel de \(label.lowercased())")
            }
            .gaugeStyle(.accessoryLinearCapacity)
            .tint(signal.isClipping ? Color.red : Color.accentColor)
            .accessibilityValue("\(signal.status), \(signal.dbLabel)")
        }
        .accessibilityElement(children: .contain)
    }

    private var status: some View {
        Text("\(signal.status) · \(Text(signal.dbLabel).monospacedDigit())")
            .font(.footnote)
            .foregroundStyle(.secondary)
    }
}

// MARK: Avisos

/// Aviso breve arriba (el toast de la web). VoiceOver lo anuncia.
struct VoiceNoticeOverlay: ViewModifier {
    @Environment(VoiceLibrary.self) private var library: VoiceLibrary?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var hostID = UUID()

    func body(content: Content) -> some View {
        content.overlay(alignment: .top) {
            if let notice = library?.notice, library?.noticeHosts.last == hostID {
                Label(notice.text, systemImage: notice.isError ? "exclamationmark.triangle.fill" : "checkmark.circle.fill")
                    .font(.subheadline.weight(.medium))
                    .symbolRenderingMode(.multicolor)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .glassEffect(.regular, in: .capsule)
                    .padding(.horizontal)
                    .padding(.top, 8)
                    .transition(reduceMotion ? .opacity : .move(edge: .top).combined(with: .opacity))
                    .id(notice.id)
                    .onTapGesture { library?.notice = nil }
                    .task(id: notice.id) {
                        AccessibilityNotification.Announcement(notice.text).post()
                        try? await Task.sleep(for: .seconds(3.5))
                        if library?.notice?.id == notice.id { library?.notice = nil }
                    }
                    .accessibilityAddTraits(.isStaticText)
            }
        }
        .animation(reduceMotion ? nil : .smooth, value: library?.notice?.id)
        .onAppear { library?.registerNoticeHost(hostID) }
        .onDisappear { library?.unregisterNoticeHost(hostID) }
    }
}

extension View {
    func voiceNotices() -> some View { modifier(VoiceNoticeOverlay()) }
}

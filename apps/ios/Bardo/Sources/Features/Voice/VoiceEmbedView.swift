import SwiftUI

/// Nota de voz dentro de un documento: una línea «[Nombre](bardo-voice:id)»
/// (DocumentVoicePlayer.jsx). Reproductor en línea con el nombre insertado,
/// reproducir y pausar, onda real para buscar (±1 s con VoiceOver), tiempos,
/// velocidad cíclica (0,75× → 2×), silenciar y descargar. El audio vive en el
/// dispositivo que grabó, así que se busca en la biblioteca de la cuenta; si
/// no está, se avisa en vez de fallar.
struct VoiceEmbedView: View {
    let noteID: String
    let label: String

    /// Opcional: el lector también se usa fuera de la app (previews, pruebas).
    @Environment(VoiceLibrary.self) private var library: VoiceLibrary?
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .body) private var playSize: CGFloat = 40

    @State private var phase: Phase = .loading
    @State private var url: URL?
    @State private var peaks: [Float]?

    enum Phase: Equatable {
        case loading, ready, unavailable, unreadable
    }

    private var note: VoiceNote? { library?.note(id: noteID) }
    /// Como la web: el nombre que se insertó en el documento (renombrar la nota no lo cambia).
    private var name: String {
        let inserted = label.trimmingCharacters(in: .whitespacesAndNewlines)
        return inserted.isEmpty ? note?.name ?? "Nota de voz" : VoiceNoteReference.cleanName(inserted)
    }
    private var player: VoicePlayer? { library?.player }
    private var isMine: Bool { player?.isCurrent(noteID) ?? false }
    private var isPlaying: Bool { isMine && (player?.isPlaying ?? false) }
    private var duration: Double {
        if isMine, let player, player.duration > 0 { return player.duration }
        return (note?.durationMs ?? 0) / 1000
    }
    private var time: Double { isMine ? player?.currentTime ?? 0 : 0 }
    private var isMuted: Bool { isMine && (player?.isMuted ?? false) }
    private var failure: String? {
        guard isMine, player?.failure != nil else { return nil }
        return "No se pudo reproducir este archivo de audio."
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(name)
                .font(.subheadline.weight(.semibold))
                .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                .accessibilityAddTraits(.isHeader)
            if let status {
                Text(status)
                    .font(.footnote)
                    .foregroundStyle(failure == nil ? AnyShapeStyle(.secondary) : AnyShapeStyle(.red))
            }
            if phase == .ready, failure == nil {
                if typeSize.isAccessibilitySize {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack { playButton; Spacer(); actions }
                        wave
                    }
                } else {
                    HStack(alignment: .center, spacing: 10) {
                        playButton
                        wave
                        actions
                    }
                }
            }
        }
        .padding(12)
        .background(.fill.quaternary, in: .rect(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(.separator, lineWidth: 0.5))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Nota de voz: \(name)")
        .task(id: noteID) { await load() }
        .onChange(of: library?.notes.value?.count) {
            // Si la nota aparece o desaparece (se grabó, se borró), se vuelve a buscar.
            Task { await load() }
        }
    }

    private var status: String? {
        switch phase {
        case .loading: "Cargando nota de voz…"
        case .unavailable: "Esta nota no está disponible en esta cuenta o dispositivo."
        case .unreadable: "No pudimos leer el audio de este dispositivo."
        case .ready: failure
        }
    }

    // MARK: Partes

    private var playButton: some View {
        Button {
            ensureLoaded()
            player?.toggle()
        } label: {
            Image(systemName: isPlaying ? "pause.fill" : "play.fill")
                .font(.body.weight(.semibold))
                .contentTransition(.symbolEffect(.replace))
                .frame(width: min(playSize, 56) - 8, height: min(playSize, 56) - 8)
        }
        .buttonStyle(.glassProminent)
        .buttonBorderShape(.circle)
        .accessibilityLabel(isPlaying ? "Pausar nota de voz" : "Reproducir nota de voz")
    }

    private var wave: some View {
        VStack(spacing: 2) {
            Group {
                if let peaks {
                    SeekableWaveform(peaks: peaks, progress: progress, height: 28) { fraction in
                        seek(to: fraction * duration)
                    }
                } else {
                    // Sin onda todavía: una barra de progreso que también busca.
                    ProgressBarSeeker(progress: progress) { fraction in seek(to: fraction * duration) }
                        .frame(height: 28)
                }
            }
            .accessibilityElement()
            .accessibilityLabel("Posición de reproducción")
            .accessibilityValue("\(VoiceFormat.clock(seconds: time)) de \(VoiceFormat.clock(seconds: duration))")
            .accessibilityAdjustableAction { direction in
                ensureLoaded()
                player?.skip(by: direction == .increment ? 1 : -1)
            }
            HStack {
                Text(VoiceFormat.clock(seconds: time))
                Spacer()
                Text(VoiceFormat.clock(seconds: duration))
            }
            .font(.caption2)
            .monospacedDigit()
            .foregroundStyle(.secondary)
            .accessibilityHidden(true)
        }
        .frame(maxWidth: .infinity)
    }

    private var progress: Double { duration > 0 ? min(max(time / duration, 0), 1) : 0 }

    private var actions: some View {
        HStack(spacing: 2) {
            Button {
                guard let player else { return }
                player.setRate(VoiceFormat.nextDocumentSpeed(after: player.rate))
            } label: {
                Text(VoiceFormat.speedLabel(player?.rate ?? 1))
                    .font(.caption.weight(.semibold))
                    .monospacedDigit()
                    .frame(minWidth: 34, minHeight: 28)
            }
            .buttonStyle(.bordered)
            .buttonBorderShape(.capsule)
            .accessibilityLabel("Velocidad de reproducción, \(VoiceFormat.speedLabel(player?.rate ?? 1))")
            .accessibilityHint("Cambia a la siguiente velocidad")
            Button {
                ensureLoaded()
                player?.toggleMute()
            } label: {
                Image(systemName: isMuted ? "speaker.slash.fill" : "speaker.wave.2.fill")
                    .frame(width: 32, height: 32)
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("Silenciar audio")
            .accessibilityAddTraits(isMuted ? .isSelected : [])
            if let note, let library {
                ShareLink(item: VoiceNoteTransfer(note: note, library: library, fileTitle: name),
                          preview: SharePreview(name, image: Image(systemName: "waveform"))) {
                    Image(systemName: "square.and.arrow.down")
                        .frame(width: 32, height: 32)
                }
                .buttonStyle(.borderless)
                .accessibilityLabel("Descargar audio")
            }
        }
        .fixedSize()
    }

    // MARK: Datos

    private func ensureLoaded() {
        guard let player, let url, !isMine else { return }
        player.load(id: noteID, url: url, title: name, knownDuration: duration)
    }

    private func seek(to seconds: Double) {
        ensureLoaded()
        player?.seek(to: seconds)
    }

    private func load() async {
        guard let library else {
            phase = .unavailable
            return
        }
        await library.loadIfNeeded()
        guard VoiceNoteReference.isValidID(noteID), library.note(id: noteID) != nil else {
            phase = library.notes.value == nil && library.userID != nil ? .unreadable : .unavailable
            return
        }
        do {
            if let found = try await library.audioURL(for: noteID) {
                url = found
                phase = .ready
                peaks = await library.peaks(for: noteID)
            } else {
                phase = .unavailable
            }
        } catch {
            phase = .unreadable
        }
    }
}

/// Barra de progreso que busca con el dedo (mientras no hay onda).
private struct ProgressBarSeeker: View {
    let progress: Double
    let onSeek: (Double) -> Void

    @State private var width: CGFloat = 1

    var body: some View {
        ZStack(alignment: .leading) {
            Capsule().fill(.separator).frame(height: 3)
            Capsule().fill(.tint).frame(width: max(0, width * progress), height: 3)
        }
        .frame(maxHeight: .infinity)
        .contentShape(.rect)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = max($0, 1) }
        .gesture(DragGesture(minimumDistance: 0).onChanged { value in
            onSeek(min(max(value.location.x / width, 0), 1))
        })
    }
}

#if DEBUG
#Preview("Nota en un documento") {
    ChannelPreview {
        VStack(spacing: 16) {
            VoiceEmbedView(noteID: "vn-onboarding", label: "Ideas para el onboarding")
            VoiceEmbedView(noteID: "rec-otra-cuenta", label: "Nota de otra cuenta")
        }
        .padding()
    }
}
#endif

import SwiftUI

/// Hoja de la grabadora: medidor, grabación y revisión. La presenta la raíz de
/// la app (`voiceRecorderHost`) o, sin ella, la biblioteca.
struct VoiceRecorderSheet: View {
    @Environment(VoiceLibrary.self) private var library

    var body: some View {
        NavigationStack {
            VoiceRecorderPanel(onShowLibrary: {
                library.recorder.dismiss()
                library.requestLibrary()
            })
        }
        .voiceNotices()
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .interactiveDismissDisabled(library.recorder.isSaving || library.recorder.stage == .finishing)
    }
}

/// Contenido de la grabadora (AudioSourcesDialog + dock + «Revisar grabación»
/// de la web). Lo usan la hoja global y el selector de notas de un documento.
struct VoiceRecorderPanel: View {
    /// «Mis grabaciones» (solo en la hoja global).
    var onShowLibrary: (() -> Void)? = nil

    @Environment(VoiceLibrary.self) private var library
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @FocusState private var nameFocused: Bool

    private var recorder: VoiceRecorder { library.recorder }
    private var engine: AudioRecorderEngine { recorder.engine }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                switch recorder.stage {
                case .idle, .preparing, .ready:
                    prepareSection
                case .recording, .paused, .finishing:
                    recordingSection
                case .review:
                    reviewSection
                }
            }
            .padding()
            .frame(maxWidth: 560, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { toolbar }
        .sensoryFeedback(.start, trigger: recorder.stage == .recording)
        .sensoryFeedback(.stop, trigger: recorder.stage == .review)
    }

    private var title: String {
        switch recorder.stage {
        case .review: "Revisar grabación"
        case .recording, .paused, .finishing: "Grabación en curso"
        default: "Grabar audio"
        }
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        switch recorder.stage {
        case .idle, .preparing, .ready:
            ToolbarItem(placement: .cancellationAction) {
                Button("Cancelar", role: .cancel) {
                    recorder.dismiss()
                    dismiss()
                }
            }
        case .recording, .paused, .finishing:
            ToolbarItem(placement: .cancellationAction) {
                Button {
                    recorder.dismiss()
                    dismiss()
                } label: {
                    Label("Ocultar", systemImage: "chevron.down")
                }
                .accessibilityHint("La grabación sigue en curso")
            }
        case .review:
            ToolbarItem(placement: .cancellationAction) {
                Button("Descartar", role: .destructive) {
                    recorder.discard()
                    dismiss()
                }
                .disabled(recorder.isSaving)
            }
            ToolbarItem(placement: .confirmationAction) {
                Button(recorder.isSaving ? "Guardando…" : recorder.insertsAfterSave ? "Guardar e insertar" : "Guardar grabación") {
                    Task {
                        if await recorder.save() != nil { dismiss() }
                    }
                }
                .disabled(recorder.isSaving)
            }
        }
    }

    // MARK: Preparar

    @ViewBuilder
    private var prepareSection: some View {
        Text("El audio queda en este dispositivo.")
            .foregroundStyle(.secondary)
        if let problem = recorder.problem {
            VStack(alignment: .leading, spacing: 12) {
                Label(problem.errorDescription ?? "", systemImage: "exclamationmark.triangle.fill")
                    .foregroundStyle(.red)
                if problem.opensSettings {
                    Button("Abrir Ajustes") {
                        if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                    }
                    .buttonStyle(.bordered)
                }
                Button("Volver a intentar") {
                    Task { await recorder.prepare() }
                }
                .buttonStyle(.glassProminent)
            }
        } else if recorder.stage == .ready {
            VStack(alignment: .leading, spacing: 12) {
                SoundMeterView(label: engine.inputName, signal: engine.signal)
                Text("Habla o reproduce un sonido para comprobar los niveles.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            .padding()
            .background(.fill.quaternary, in: .rect(cornerRadius: 16))
            Button {
                Task { await recorder.start() }
            } label: {
                Label("Empezar a grabar", systemImage: "record.circle")
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 6)
            }
            .buttonStyle(.glassProminent)
            .tint(.red)
            .controlSize(.large)
        } else {
            HStack(spacing: 12) {
                ProgressView()
                Text("Preparando audio…")
            }
            .frame(maxWidth: .infinity, minHeight: 120)
        }
        if let onShowLibrary {
            Button("Mis grabaciones", action: onShowLibrary)
                .frame(maxWidth: .infinity)
        }
    }

    // MARK: Grabar

    @ViewBuilder
    private var recordingSection: some View {
        VStack(spacing: 16) {
            HStack(spacing: 8) {
                Circle()
                    .fill(recorder.stage == .paused ? Color.secondary : Color.red)
                    .frame(width: 10, height: 10)
                    .accessibilityHidden(true)
                Text(statusText)
                    .font(.headline)
            }
            .accessibilityElement(children: .combine)
            Text(VoiceFormat.clock(seconds: engine.elapsed))
                .font(.system(size: 56, weight: .semibold, design: .rounded))
                .monospacedDigit()
                .contentTransition(reduceMotion ? .identity : .numericText())
                .accessibilityLabel("Tiempo grabado")
                .accessibilityValue(VoiceFormat.clock(seconds: engine.elapsed))
            LiveLevelsView(levels: engine.levels, active: recorder.stage == .recording)
                .frame(height: 64)
            Text(engine.inputName)
                .font(.subheadline)
                .foregroundStyle(.secondary)
            if let message = recorder.message ?? (engine.storageFailing ? "El almacenamiento local está fallando. Descarga el audio al detener." : nil) {
                Label(message, systemImage: "exclamationmark.circle")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            HStack(spacing: 24) {
                Button {
                    recorder.togglePause()
                } label: {
                    Label(recorder.stage == .paused ? "Reanudar" : "Pausar",
                          systemImage: recorder.stage == .paused ? "play.fill" : "pause.fill")
                        .frame(minWidth: 120)
                        .padding(.vertical, 6)
                }
                .buttonStyle(.glass)
                .accessibilityLabel(recorder.stage == .paused ? "Reanudar grabación" : "Pausar grabación")
                Button {
                    Task { await recorder.stop() }
                } label: {
                    Label("Detener", systemImage: "stop.fill")
                        .frame(minWidth: 120)
                        .padding(.vertical, 6)
                }
                .buttonStyle(.glassProminent)
                .tint(.red)
                .accessibilityLabel("Detener grabación")
            }
            .controlSize(.large)
            .disabled(recorder.stage == .finishing)
        }
        .frame(maxWidth: .infinity)
    }

    private var statusText: String {
        switch recorder.stage {
        case .paused: "En pausa"
        case .finishing: "Finalizando…"
        default: "Grabando"
        }
    }

    // MARK: Revisar

    @ViewBuilder
    private var reviewSection: some View {
        if let review = recorder.review {
            Text("\(review.sourcesLabel) · \(VoiceFormat.clock(ms: review.durationMs))")
                .foregroundStyle(.secondary)
            if let message = recorder.message {
                Label(message, systemImage: "info.circle")
                    .font(.subheadline)
            }
            VoiceTakePlayer(id: review.id, url: review.url, title: recorder.reviewName, durationMs: review.durationMs)
            VStack(alignment: .leading, spacing: 6) {
                Text("Nombre")
                    .font(.subheadline.weight(.medium))
                TextField("Nota de voz", text: Bindable(recorder).reviewName)
                    .textFieldStyle(.roundedBorder)
                    .focused($nameFocused)
                    .submitLabel(.done)
                    .accessibilityLabel("Nombre")
            }
            ShareLink(item: VoiceAudioFile(url: review.url, name: recorder.reviewName.isEmpty ? VoiceRecorder.defaultName : recorder.reviewName),
                      preview: SharePreview(recorder.reviewName.isEmpty ? VoiceRecorder.defaultName : recorder.reviewName, image: Image(systemName: "waveform"))) {
                Label("Compartir audio", systemImage: "square.and.arrow.up")
            }
            .buttonStyle(.bordered)
            if recorder.insertsAfterSave {
                Text("Al guardar, la nota se inserta en el documento.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
    }
}

/// Reproductor compacto para una toma sin guardar o una muestra.
struct VoiceTakePlayer: View {
    let id: String
    let url: URL
    let title: String
    let durationMs: Double

    @Environment(VoiceLibrary.self) private var library

    private var player: VoicePlayer { library.player }
    private var isMine: Bool { player.isCurrent(id) }
    private var duration: Double { isMine && player.duration > 0 ? player.duration : durationMs / 1000 }
    private var time: Double { isMine ? player.currentTime : 0 }

    var body: some View {
        HStack(spacing: 12) {
            Button {
                if !isMine { player.load(id: id, url: url, title: title.isEmpty ? VoiceRecorder.defaultName : title, knownDuration: durationMs / 1000) }
                player.toggle()
            } label: {
                Image(systemName: isMine && player.isPlaying ? "pause.fill" : "play.fill")
                    .contentTransition(.symbolEffect(.replace))
                    .frame(width: 32, height: 32)
            }
            .buttonStyle(.glassProminent)
            .buttonBorderShape(.circle)
            .accessibilityLabel(isMine && player.isPlaying ? "Pausar grabación" : "Escuchar grabación")
            Slider(value: Binding(get: { min(time, duration) }, set: { value in
                if !isMine { player.load(id: id, url: url, title: title, knownDuration: durationMs / 1000) }
                player.seek(to: value)
            }), in: 0...max(duration, 0.1)) {
                Text("Posición de reproducción")
            }
            .accessibilityValue("\(VoiceFormat.clock(seconds: time)) de \(VoiceFormat.clock(seconds: duration))")
            Text("\(VoiceFormat.clock(seconds: time)) / \(VoiceFormat.clock(seconds: duration))")
                .font(.caption)
                .monospacedDigit()
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
        }
        .padding(12)
        .background(.fill.quaternary, in: .rect(cornerRadius: 16))
        .onDisappear { if isMine { player.stop() } }
    }
}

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
        .toastHost(.modal)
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
    @State private var confirmsDiscard = false

    private var recorder: VoiceRecorder { library.recorder }
    private var engine: AudioRecorderEngine { recorder.engine }

    var body: some View {
        Group {
            if recorder.stage == .review {
                // Revisar es un formulario del sistema: el audio, el nombre en
                // una fila agrupada y compartir, como guardar en Notas de voz.
                reviewForm
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 20) {
                        switch recorder.stage {
                        case .recording, .paused, .finishing:
                            recordingSection
                        default:
                            prepareSection
                        }
                    }
                    .padding()
                    .frame(maxWidth: 560, alignment: .leading)
                    .frame(maxWidth: .infinity)
                }
            }
        }
        .confirmationDialog("¿Descartar esta grabación?", isPresented: $confirmsDiscard, titleVisibility: .visible) {
            Button("Descartar grabación", role: .destructive) {
                recorder.discard()
                dismiss()
            }
            Button("Seguir revisando", role: .cancel) {}
        } message: {
            Text("El audio se borrará de este dispositivo.")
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
                Button("Cerrar", systemImage: "xmark", role: .close) {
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
            // Descartar borra el audio: papelera roja y confirmación, no una ×
            // que parezca «cerrar y conservar».
            ToolbarItem(placement: .cancellationAction) {
                Button("Descartar grabación", systemImage: "trash", role: .destructive) {
                    confirmsDiscard = true
                }
                .disabled(recorder.isSaving)
            }
            ToolbarItem(placement: .confirmationAction) {
                if recorder.isSaving {
                    ProgressView()
                        .accessibilityLabel("Guardando…")
                } else {
                    Button(recorder.insertsAfterSave ? "Guardar e insertar" : "Guardar grabación", systemImage: "checkmark", role: .confirm) {
                        save()
                    }
                }
            }
        }
    }

    // MARK: Preparar

    /// Explicación antes del aviso del sistema (solo la primera vez).
    private var microphoneConsent: some View {
        VStack(spacing: 16) {
            Image(systemName: "mic.circle.fill")
                .font(.system(size: 56))
                .symbolRenderingMode(.hierarchical)
                .foregroundStyle(.tint)
                .accessibilityHidden(true)
            VStack(spacing: 6) {
                Text("Bardo necesita tu micrófono")
                    .font(.title3.weight(.semibold))
                    .accessibilityAddTraits(.isHeader)
                Text("Para grabar notas de voz y reuniones. El audio queda en este dispositivo y tú decides qué compartir. Puedes cambiarlo cuando quieras en Ajustes.")
                    .foregroundStyle(.secondary)
            }
            .multilineTextAlignment(.center)
            Button {
                Task { await recorder.grantMicrophoneConsent() }
            } label: {
                Text("Continuar")
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 6)
            }
            .buttonStyle(.glassProminent)
            .controlSize(.large)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 12)
    }

    @ViewBuilder
    private var prepareSection: some View {
        if recorder.needsMicrophoneConsent {
            microphoneConsent
        } else {
            Text("El audio queda en este dispositivo.")
                .foregroundStyle(.secondary)
        }
        if recorder.needsMicrophoneConsent {
            EmptyView()
        } else if let problem = recorder.problem {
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

    private func save() {
        Task {
            if await recorder.save() != nil { dismiss() }
        }
    }

    private var reviewForm: some View {
        Form {
            if let review = recorder.review {
                let shareName = recorder.reviewName.isEmpty ? VoiceRecorder.defaultName : recorder.reviewName
                Section {
                    VoiceTakePlayer(id: review.id, url: review.url, title: recorder.reviewName, durationMs: review.durationMs, inList: true)
                } footer: {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("\(review.sourcesLabel) · \(VoiceFormat.clock(ms: review.durationMs))")
                        if let message = recorder.message {
                            Label(message, systemImage: "info.circle")
                        }
                    }
                }
                Section {
                    NameField(title: "Nota de voz", text: Bindable(recorder).reviewName, autofocus: true, maxLength: 120) {
                        if !recorder.isSaving { save() }
                    }
                    .accessibilityLabel("Nombre")
                } header: {
                    Text("Nombre")
                } footer: {
                    if recorder.insertsAfterSave {
                        Text("Al guardar, la nota se inserta en el documento.")
                    }
                }
                Section {
                    ShareLink(item: VoiceAudioFile(url: review.url, name: shareName),
                              preview: SharePreview(shareName, image: Image(systemName: "waveform"))) {
                        Label("Compartir audio", systemImage: "square.and.arrow.up")
                    }
                }
            }
        }
        .disabled(recorder.isSaving)
    }
}

/// Reproductor compacto para una toma sin guardar o una muestra.
struct VoiceTakePlayer: View {
    let id: String
    let url: URL
    let title: String
    let durationMs: Double
    /// Dentro de una fila de `Form`: sin fondo propio (la fila ya lo tiene).
    var inList = false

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
        .padding(inList ? 0 : 12)
        .background(inList ? AnyShapeStyle(.clear) : AnyShapeStyle(.fill.quaternary), in: .rect(cornerRadius: 16))
        .onDisappear { if isMine { player.stop() } }
    }
}

import SwiftUI
import UniformTypeIdentifiers

/// «Reemplazar selección» (AudioReplacement.jsx): graba otra toma o elige un
/// archivo y devuelve el audio para ponerlo en lugar de la selección.
struct VoiceReplacementSheet: View {
    let selectionLabel: String
    let onReplace: (AudioClip) -> Void

    @Environment(VoiceLibrary.self) private var library
    @Environment(\.dismiss) private var dismiss
    @State private var engine = AudioRecorderEngine()
    @State private var phase: Phase = .idle
    @State private var error: String?
    @State private var importing = false
    @State private var takeURL: URL?

    enum Phase: Equatable {
        case idle, opening, recording, preparing
    }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 20) {
                Text("Graba otra toma o elige un archivo de audio.")
                    .foregroundStyle(.secondary)
                Text("Selección: \(selectionLabel)")
                    .font(.subheadline)
                    .monospacedDigit()
                content
                if let error {
                    Label(error, systemImage: "exclamationmark.triangle")
                        .font(.footnote)
                        .foregroundStyle(.red)
                }
                Spacer(minLength: 0)
            }
            .padding()
            .navigationTitle("Reemplazar selección")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancelar", systemImage: "xmark", role: .cancel) {
                        cancel()
                        dismiss()
                    }
                    .disabled(phase == .preparing)
                }
            }
            .fileImporter(isPresented: $importing, allowedContentTypes: VoiceImporter.contentTypes) { result in
                if case .success(let url) = result {
                    Task { await useFile(url) }
                }
            }
        }
        .presentationDetents([.medium])
        .interactiveDismissDisabled(phase == .recording || phase == .preparing)
        .onDisappear { cancel() }
        .onAppear {
            engine.onEvent = { event in
                if event == .interrupted {
                    cancel()
                    error = "Se interrumpió la grabación. Puedes volver a intentarlo."
                }
            }
        }
    }

    @ViewBuilder
    private var content: some View {
        switch phase {
        case .idle:
            ViewThatFits(in: .horizontal) {
                HStack { buttons }
                VStack(alignment: .leading) { buttons }
            }
        case .opening:
            HStack(spacing: 12) {
                ProgressView()
                Text("Abriendo el micrófono…")
            }
        case .recording:
            VStack(alignment: .leading, spacing: 12) {
                Text(VoiceFormat.clock(seconds: engine.elapsed))
                    .font(.title.monospacedDigit().weight(.semibold))
                    .accessibilityLabel("Tiempo grabado")
                    .accessibilityValue(VoiceFormat.clock(seconds: engine.elapsed))
                SoundMeterView(label: engine.inputName, signal: engine.signal)
                Button {
                    Task { await finishTake() }
                } label: {
                    Label("Detener y reemplazar", systemImage: "stop.fill")
                }
                .buttonStyle(.glassProminent)
                .tint(.red)
            }
        case .preparing:
            HStack(spacing: 12) {
                ProgressView()
                Text("Preparando audio…")
            }
        }
    }

    @ViewBuilder
    private var buttons: some View {
        Button {
            Task { await record() }
        } label: {
            Label("Grabar reemplazo", systemImage: "mic")
        }
        .buttonStyle(.glassProminent)
        Button {
            importing = true
        } label: {
            Label("Elegir archivo", systemImage: "folder")
        }
        .buttonStyle(.bordered)
    }

    private func record() async {
        error = nil
        library.player.pause()
        phase = .opening
        do {
            try await engine.open(settings: library.settings)
            let url = URL.temporaryDirectory.appending(path: "bardo-replacement-\(UUID().uuidString).caf")
            try engine.startRecording(to: url)
            takeURL = url
            phase = .recording
        } catch {
            engine.close()
            phase = .idle
            self.error = (error as? VoiceCaptureError)?.errorDescription ?? VoiceCaptureError.failed.errorDescription
        }
    }

    private func finishTake() async {
        phase = .preparing
        let take = engine.finish()
        engine.close()
        guard let take, take.frames > 0 else {
            phase = .idle
            error = "No se recibió audio. Prepara las fuentes y vuelve a intentarlo."
            return
        }
        await deliver(take.url, removeAfter: true)
    }

    private func useFile(_ url: URL) async {
        error = nil
        phase = .preparing
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        await deliver(url, removeAfter: false)
    }

    private func deliver(_ url: URL, removeAfter: Bool) async {
        do {
            let clip = try await VoiceAudioIO.decode(url, maxSampleRate: 48_000)
            if removeAfter { try? FileManager.default.removeItem(at: url) }
            guard clip.length > 0 else { throw VoiceAudioError.noSound }
            phase = .idle
            onReplace(clip)
            dismiss()
        } catch {
            phase = .idle
            self.error = "No pudimos abrir ese audio. Prueba con un archivo WAV, MP3 o M4A."
        }
    }

    private func cancel() {
        guard engine.isActive else { return }
        if let take = engine.finish() { try? FileManager.default.removeItem(at: take.url) }
        engine.close()
        if phase != .preparing { phase = .idle }
    }
}

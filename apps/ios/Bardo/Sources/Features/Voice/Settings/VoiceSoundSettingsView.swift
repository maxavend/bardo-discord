import AVFoundation
import SwiftUI

/// Ajustes de sonido (SoundSettings.jsx): micrófono de entrada, calidad de
/// grabación, voz y llamadas, nivel de entrada y una prueba de sonido de ocho
/// segundos con consejo y muestra para escuchar. Se guardan por cuenta.
struct VoiceSoundSettingsView: View {
    @Environment(VoiceLibrary.self) private var library
    @Environment(\.dismiss) private var dismiss
    @Environment(\.isPresented) private var isPresented

    @State private var draft = VoiceSoundSettings()
    @State private var inputs: [AVAudioSessionPortDescription] = []
    @State private var test = SoundTest()

    var body: some View {
        Form {
            inputSection
            qualitySection
            voiceSection
            testSection
        }
        .navigationTitle("Ajustes de sonido")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if isPresented {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Listo", systemImage: "checkmark", role: .confirm) { dismiss() }
                }
            }
        }
        .onAppear {
            draft = library.settings
            refreshInputs()
        }
        .onChange(of: draft) { _, value in library.saveSettings(value) }
        .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.routeChangeNotification).receive(on: RunLoop.main)) { _ in
            refreshInputs()
        }
        .onDisappear { test.cancel(player: library.player) }
        .disabled(library.recorder.isCapturing)
        .overlay(alignment: .bottom) {
            if library.recorder.isCapturing {
                Text("Termina la grabación en curso para cambiar los ajustes.")
                    .font(.footnote)
                    .padding(12)
                    .glassEffect(.regular, in: .capsule)
                    .padding()
            }
        }
    }

    // MARK: Entrada

    private var inputSection: some View {
        Section {
            Picker("Micrófono de entrada", selection: $draft.deviceId) {
                Text("Predeterminado del sistema").tag("")
                ForEach(inputs, id: \.uid) { port in
                    Text(AudioRecorderEngine.label(for: port)).tag(port.uid)
                }
                if !draft.deviceId.isEmpty, !inputs.contains(where: { $0.uid == draft.deviceId }) {
                    Text("Micrófono guardado").tag(draft.deviceId)
                }
            }
            if inputs.isEmpty {
                Text("Prueba el micrófono para ver las entradas disponibles.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            if AVAudioSession.sharedInstance().isInputGainSettable {
                VStack(alignment: .leading) {
                    Text("Nivel de entrada")
                    Slider(value: Binding(get: { draft.inputGain ?? Double(AVAudioSession.sharedInstance().inputGain) },
                                          set: { draft.inputGain = $0 }),
                           in: 0...1) {
                        Text("Nivel de entrada")
                    } minimumValueLabel: {
                        Image(systemName: "speaker.fill").accessibilityHidden(true)
                    } maximumValueLabel: {
                        Image(systemName: "speaker.wave.3.fill").accessibilityHidden(true)
                    }
                }
            }
        } header: {
            Text("Entrada")
        } footer: {
            Text("Si conectas AirPods o un micrófono, aparecen aquí. Si el guardado no está conectado, se usa el del sistema.")
        }
    }

    private var qualitySection: some View {
        Section {
            Picker("Calidad de grabación", selection: $draft.audioBitsPerSecond) {
                ForEach(VoiceSoundSettings.qualities, id: \.value) { quality in
                    Text(quality.label).tag(quality.value)
                }
            }
        } footer: {
            Text("Una calidad mayor ocupa más espacio en este dispositivo.")
        }
    }

    private var voiceSection: some View {
        Section {
            Toggle(isOn: $draft.echoCancellation) {
                Text("Cancelar eco")
                Text("Reduce el sonido de los altavoces que vuelve al micrófono.")
            }
            Toggle(isOn: $draft.noiseSuppression) {
                Text("Reducir ruido de fondo")
                Text("Atenúa sonidos constantes, como un ventilador.")
            }
            Toggle(isOn: $draft.autoGainControl) {
                Text("Nivelar volumen de voz")
                Text("Compensa los cambios de volumen al hablar.")
            }
            Button {
                AVCaptureDevice.showSystemUserInterface(.microphoneModes)
            } label: {
                Label("Modo de micrófono del sistema", systemImage: "mic.badge.plus")
            }
        } header: {
            Text("Voz y llamadas")
        } footer: {
            Text("Estos ajustes se aplican a tus grabaciones en Bardo. En el iPhone, cancelar eco y reducir ruido usan el procesamiento de voz del sistema; para música o sonido ambiente, apágalos.")
        }
    }

    // MARK: Prueba

    private var testSection: some View {
        Section {
            Text("Habla durante ocho segundos y escucha la muestra.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
            if test.engine.isActive {
                SoundMeterView(label: test.engine.inputName, signal: test.engine.signal)
            }
            Button {
                Task { await test.toggle(settings: draft, library: library) }
            } label: {
                Text(test.buttonTitle)
                    .monospacedDigit()
            }
            .disabled(test.phase == .opening || test.phase == .preparing)
            if let error = test.error {
                Label(error, systemImage: "exclamationmark.triangle")
                    .foregroundStyle(.red)
                    .font(.footnote)
            }
            if let result = test.result {
                Text(result.advice)
                    .font(.subheadline)
                VoiceTakePlayer(id: "sound-test", url: result.url, title: "Prueba de sonido", durationMs: result.durationMs)
                    .listRowInsets(EdgeInsets(top: 8, leading: 8, bottom: 8, trailing: 8))
                DisclosureGroup("Detalles técnicos") {
                    LabeledContent("Entrada", value: result.inputName)
                    LabeledContent("Frecuencia", value: "\(Int(result.sampleRate)) Hz")
                    LabeledContent("Canales", value: result.channels == 1 ? "Mono" : "\(result.channels)")
                    LabeledContent("Pico", value: VoiceSignal(db: result.loudestDb, peak: result.maxPeak).dbLabel)
                    LabeledContent("Procesamiento", value: result.processing.isEmpty ? "Ninguno" : result.processing.joined(separator: ", "))
                }
                .font(.subheadline)
            }
        } header: {
            Text("Prueba de sonido")
        }
        .sensoryFeedback(.success, trigger: test.result?.url)
    }

    private func refreshInputs() {
        inputs = AVAudioSession.sharedInstance().availableInputs ?? []
    }
}

/// La prueba de sonido: su propio motor, ocho segundos, consejo y muestra.
@Observable
final class SoundTest {
    enum Phase: Equatable { case idle, opening, recording, preparing }

    struct Result: Equatable {
        let url: URL
        let durationMs: Double
        let advice: String
        let inputName: String
        let sampleRate: Double
        let channels: Int
        let maxPeak: Double
        let loudestDb: Double
        let processing: [String]
    }

    let engine = AudioRecorderEngine()
    private(set) var phase: Phase = .idle
    private(set) var remaining = 8
    private(set) var result: Result?
    private(set) var error: String?
    @ObservationIgnored private var timer: Task<Void, Never>?

    var buttonTitle: String {
        switch phase {
        case .idle: "Probar micrófono"
        case .opening: "Abriendo audio…"
        case .recording: "Terminar prueba · \(remaining) s"
        case .preparing: "Preparando muestra…"
        }
    }

    func toggle(settings: VoiceSoundSettings, library: VoiceLibrary) async {
        if phase == .recording {
            await finish(settings: settings)
            return
        }
        guard phase == .idle else { return }
        library.player.stopIfCurrent("sound-test")
        error = nil
        result = nil
        phase = .opening
        do {
            try await engine.open(settings: settings)
            engine.resetPeaks()
            let url = URL.temporaryDirectory.appending(path: "bardo-sound-test-\(UUID().uuidString).caf")
            try engine.startRecording(to: url)
            phase = .recording
            remaining = 8
            timer = Task { [weak self] in
                for _ in 0..<8 {
                    try? await Task.sleep(for: .seconds(1))
                    guard let self, !Task.isCancelled, self.phase == .recording else { return }
                    self.remaining -= 1
                }
                await self?.finish(settings: settings)
            }
        } catch {
            engine.close()
            phase = .idle
            self.error = (error as? VoiceCaptureError)?.errorDescription ?? VoiceCaptureError.failed.errorDescription
        }
    }

    private func finish(settings: VoiceSoundSettings) async {
        guard phase == .recording else { return }
        timer?.cancel()
        phase = .preparing
        let inputName = engine.inputName
        let rate = engine.sampleRate
        let channels = engine.channelCount
        let peak = engine.maxPeak
        let loudest = engine.loudestDb
        let processing = engine.appliedProcessing
        let take = engine.finish()
        engine.close()
        guard let take, take.frames > 0 else {
            phase = .idle
            error = "No se recibió audio. Prepara las fuentes y vuelve a intentarlo."
            return
        }
        let m4a = take.url.deletingPathExtension().appendingPathExtension("m4a")
        do {
            let duration = try await VoiceAudioIO.encodeRecording(take.url, to: m4a, bitRate: settings.audioBitsPerSecond)
            try? FileManager.default.removeItem(at: take.url)
            result = Result(url: m4a, durationMs: duration, advice: VoiceSignal.testAdvice(maxPeak: peak, loudestDb: loudest),
                            inputName: inputName, sampleRate: rate, channels: channels, maxPeak: peak, loudestDb: loudest,
                            processing: processing)
        } catch {
            self.error = "No se pudo preparar la muestra."
        }
        phase = .idle
    }

    func cancel(player: VoicePlayer) {
        timer?.cancel()
        if engine.isActive {
            if let take = engine.finish() { try? FileManager.default.removeItem(at: take.url) }
            engine.close()
        }
        player.stopIfCurrent("sound-test")
        phase = .idle
    }
}

#if DEBUG
#Preview("Ajustes de sonido") {
    ChannelPreview(root: false) {
        VoiceSoundSettingsView()
    }
}
#endif

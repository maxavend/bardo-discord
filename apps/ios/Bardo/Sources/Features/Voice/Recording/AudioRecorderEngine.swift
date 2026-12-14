import AVFoundation
import Foundation
import Observation

/// Errores al abrir el micrófono, con los textos de la web (recording-controller.js)
/// adaptados a iOS.
enum VoiceCaptureError: LocalizedError, Equatable {
    case permissionDenied
    case noInput
    case busy
    case captureInUse
    case failed

    var errorDescription: String? {
        switch self {
        case .permissionDenied:
            "Bardo no tiene permiso para usar tu micrófono. Permite el micrófono a Bardo en Ajustes y vuelve a intentarlo."
        case .noInput:
            "No encontramos un micrófono conectado. Conecta uno e inténtalo de nuevo."
        case .busy:
            "Tu micrófono está ocupado por otra aplicación o no responde. Cierra esa aplicación o vuelve a conectar el micrófono e inténtalo de nuevo."
        case .captureInUse:
            "Ya hay audio en uso en esta ventana. Detén la otra grabación para continuar."
        case .failed:
            "No pudimos empezar a grabar. Prueba las fuentes de nuevo."
        }
    }

    /// Si conviene ofrecer «Abrir Ajustes».
    var opensSettings: Bool { self == .permissionDenied }
}

/// Un solo dueño del micrófono en toda la app (el `captureInUse` de la web y el
/// lock entre pestañas): la grabación personal, la prueba de sonido, el
/// reemplazo de un tramo y, más adelante, las reuniones.
@MainActor
final class AudioCaptureCoordinator {
    static let shared = AudioCaptureCoordinator()
    private(set) var owner: ObjectIdentifier?

    func claim(_ engine: AudioRecorderEngine) -> Bool {
        let id = ObjectIdentifier(engine)
        if let owner, owner != id { return false }
        owner = id
        return true
    }

    func release(_ engine: AudioRecorderEngine) {
        if owner == ObjectIdentifier(engine) { owner = nil }
    }

    var isBusy: Bool { owner != nil }
}

/// Toma terminada: un CAF de PCM 16 bits listo para convertir.
nonisolated struct RecordedTake: Equatable, Sendable {
    let url: URL
    let frames: Int64
    let sampleRate: Double
    /// Si alguna escritura falló (el archivo puede estar incompleto).
    let storageFailed: Bool

    var durationMs: Double { sampleRate > 0 ? Double(frames) / sampleRate * 1000 : 0 }
}

/// Tomas que quedaron a medias en una carpeta (la app se cerró grabando):
/// cada CAF con audio, con su duración leída del propio archivo. Para que
/// Reuniones recupere sus grabaciones igual que las notas de voz.
nonisolated enum InterruptedTakes {
    static func find(in folder: URL, excluding active: Set<URL> = []) -> [RecordedTake] {
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        return files
            .filter { $0.pathExtension.lowercased() == "caf" && !active.contains($0.standardizedFileURL) }
            .compactMap { url in
                guard let info = try? CAFStreamWriter.info(of: url), info.frames > 0 else { return nil }
                return RecordedTake(url: url, frames: info.frames, sampleRate: info.sampleRate, storageFailed: false)
            }
            .sorted { $0.url.lastPathComponent < $1.url.lastPathComponent }
    }
}

/// Motor de grabación reutilizable (ver Features/Voice/RECORDER.md).
///
/// AVAudioEngine con un tap en la entrada: mide el nivel desde que se abre el
/// micrófono (el «Preparar audio» de la web) y, al grabar, escribe PCM en un
/// CAF que sobrevive a un cierre de la app. Pausa y reanuda sin cortar el
/// archivo, sigue con la pantalla bloqueada (UIBackgroundModes audio) y avisa
/// de llamadas y de micrófonos que se desconectan.
@Observable
final class AudioRecorderEngine {
    enum Phase: Equatable {
        case idle, opening, monitoring, recording, paused
    }

    enum Event: Equatable {
        /// Una llamada u otra app tomó el audio: la grabación quedó en pausa.
        case interrupted
        /// Terminó la interrupción: se puede reanudar.
        case interruptionEnded
        /// La entrada en uso desapareció (AirPods, micrófono USB): se sigue con otra.
        case inputLost(String)
    }

    private(set) var phase: Phase = .idle
    /// Nivel actual (se actualiza cada 0,1 s, como el SoundMeter de la web).
    private(set) var signal = VoiceSignal.silent
    /// Niveles recientes (0–1) para la onda en vivo, el más nuevo al final.
    private(set) var levels: [Float] = []
    /// Tiempo grabado, sin contar las pausas.
    private(set) var elapsed: TimeInterval = 0
    /// Nombre de la entrada («Micrófono del iPhone», «AirPods Pro»).
    private(set) var inputName = "Micrófono"
    private(set) var sampleRate: Double = 0
    private(set) var channelCount = 1
    /// Procesos aplicados («Cancelar eco», «Reducir ruido de fondo»…).
    private(set) var appliedProcessing: [String] = []
    /// El disco está fallando: conviene compartir el audio al detener.
    private(set) var storageFailing = false
    /// Máximos desde `resetPeaks()` (prueba de sonido).
    private(set) var maxPeak: Double = 0
    private(set) var loudestDb: Double = -.infinity

    /// Avisos para la interfaz (llamadas, desconexiones).
    @ObservationIgnored var onEvent: ((Event) -> Void)?

    @ObservationIgnored private var engine = AVAudioEngine()
    @ObservationIgnored private let processor = TapProcessor()
    @ObservationIgnored private var writer: CAFStreamWriter?
    @ObservationIgnored private var poller: Task<Void, Never>?
    @ObservationIgnored private var observers: [NSObjectProtocol] = []
    @ObservationIgnored private var settings = VoiceSoundSettings()

    init() {}

    var isActive: Bool { phase != .idle }
    var isCapturing: Bool { phase == .recording || phase == .paused }

    // MARK: Abrir y cerrar

    /// Pide permiso, configura la sesión y abre el micrófono con el medidor.
    func open(settings: VoiceSoundSettings) async throws {
        guard phase == .idle else { return }
        guard AudioCaptureCoordinator.shared.claim(self) else { throw VoiceCaptureError.captureInUse }
        phase = .opening
        do {
            guard await AVAudioApplication.requestRecordPermission() else { throw VoiceCaptureError.permissionDenied }
            self.settings = settings
            try configureSession(settings)
            try startEngine()
            installObservers()
            startPolling()
            phase = .monitoring
        } catch {
            teardown()
            throw (error as? VoiceCaptureError) ?? VoiceCaptureError.busy
        }
    }

    /// Cierra el micrófono. Si había una toma sin terminar, se descarta.
    func close() {
        if let writer {
            writer.close()
            try? FileManager.default.removeItem(at: writer.url)
        }
        teardown()
    }

    // MARK: Grabar

    /// Empieza a escribir en `url` (un .caf).
    func startRecording(to url: URL) throws {
        guard phase == .monitoring else { throw VoiceCaptureError.failed }
        let rate = sampleRate > 0 ? sampleRate : 48_000
        let writer = try CAFStreamWriter(url: url, sampleRate: rate, channels: 1)
        self.writer = writer
        processor.setWriter(writer, targetRate: rate)
        elapsed = 0
        storageFailing = false
        phase = .recording
    }

    func pause() {
        guard phase == .recording else { return }
        processor.setWriting(false)
        engine.pause()
        updateFromProcessor()
        phase = .paused
    }

    func resume() throws {
        guard phase == .paused else { return }
        try? AVAudioSession.sharedInstance().setActive(true)
        do {
            try engine.start()
        } catch {
            throw VoiceCaptureError.busy
        }
        processor.setWriting(true)
        phase = .recording
    }

    /// Termina la toma y libera el micrófono.
    func finish() -> RecordedTake? {
        guard let writer else {
            teardown()
            return nil
        }
        processor.setWriter(nil, targetRate: sampleRate)
        writer.close()
        let take = RecordedTake(url: writer.url, frames: writer.framesWritten, sampleRate: writer.sampleRate, storageFailed: writer.hasFailed)
        self.writer = nil
        teardown()
        return take
    }

    /// Cierra la toma en curso y sigue grabando en otro archivo sin soltar el
    /// micrófono ni cortar el medidor (Reuniones: un audio por tema). Si estaba
    /// en pausa, sigue en pausa. Devuelve la toma cerrada, lista para convertir.
    /// En el cambio se puede perder como mucho un bloque del tap (~90 ms).
    @discardableResult
    func rollOver(to url: URL) throws -> RecordedTake {
        guard isCapturing, let current = writer else { throw VoiceCaptureError.failed }
        let next = try CAFStreamWriter(url: url, sampleRate: current.sampleRate, channels: 1)
        processor.swapWriter(next)
        current.close()
        writer = next
        elapsed = 0
        return RecordedTake(url: current.url, frames: current.framesWritten, sampleRate: current.sampleRate, storageFailed: current.hasFailed)
    }

    /// Reinicia los máximos del medidor (para la prueba de sonido).
    func resetPeaks() {
        processor.resetPeaks()
        maxPeak = 0
        loudestDb = -.infinity
    }

    // MARK: Sesión y motor

    private func configureSession(_ settings: VoiceSoundSettings) throws {
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.playAndRecord, mode: .default, options: [.allowBluetoothHFP, .defaultToSpeaker])
            try session.setActive(true)
        } catch {
            throw VoiceCaptureError.busy
        }
        guard session.isInputAvailable else { throw VoiceCaptureError.noInput }
        let preferred = settings.deviceId.isEmpty ? nil : session.availableInputs?.first { $0.uid == settings.deviceId }
        try? session.setPreferredInput(preferred)
        if let gain = settings.inputGain, session.isInputGainSettable {
            try? session.setInputGain(Float(gain))
        }
        updateInputName()
    }

    private func startEngine() throws {
        let input = engine.inputNode
        var applied: [String] = []
        if (try? input.setVoiceProcessingEnabled(settings.usesVoiceProcessing)) != nil, settings.usesVoiceProcessing {
            input.isVoiceProcessingAGCEnabled = settings.autoGainControl
            if settings.echoCancellation { applied.append("Cancelar eco") }
            if settings.noiseSuppression { applied.append("Reducir ruido de fondo") }
            if settings.autoGainControl { applied.append("Nivelar volumen de voz") }
        }
        appliedProcessing = applied
        // El procesamiento de voz necesita la salida en el grafo.
        _ = engine.mainMixerNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { throw VoiceCaptureError.noInput }
        sampleRate = writer?.sampleRate ?? format.sampleRate
        channelCount = Int(format.channelCount)
        input.removeTap(onBus: 0)
        input.installTap(onBus: 0, bufferSize: 4_096, format: format, block: processor.makeTapBlock())
        engine.prepare()
        do {
            try engine.start()
        } catch {
            input.removeTap(onBus: 0)
            throw VoiceCaptureError.busy
        }
    }

    /// Tras un cambio de ruta o de formato el motor se detiene: se vuelve a armar.
    private func restartEngine() {
        guard phase == .monitoring || phase == .recording else { return }
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        do {
            try startEngine()
        } catch {
            pause()
        }
    }

    private func teardown() {
        poller?.cancel()
        poller = nil
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        observers = []
        processor.setWriter(nil, targetRate: sampleRate)
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        engine = AVAudioEngine()
        writer = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        AudioCaptureCoordinator.shared.release(self)
        signal = .silent
        levels = []
        phase = .idle
    }

    private func updateInputName() {
        let port = AVAudioSession.sharedInstance().currentRoute.inputs.first
        inputName = Self.label(for: port)
    }

    /// «Micrófono» para el integrado; el nombre del puerto para el resto.
    static func label(for port: AVAudioSessionPortDescription?) -> String {
        guard let port else { return "Micrófono" }
        if port.portType == .builtInMic { return "Micrófono" }
        return port.portName.isEmpty ? "Micrófono" : port.portName
    }

    // MARK: Medidor

    private func startPolling() {
        poller?.cancel()
        poller = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(100))
                self?.updateFromProcessor()
            }
        }
    }

    private func updateFromProcessor() {
        let snapshot = processor.snapshot()
        signal = snapshot.signal
        levels = snapshot.levels
        maxPeak = snapshot.maxPeak
        loudestDb = snapshot.loudestDb
        if let writer {
            elapsed = Double(writer.framesWritten) / writer.sampleRate
            if writer.hasFailed { storageFailing = true }
        }
    }

    // MARK: Avisos del sistema

    private func installObservers() {
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
            let raw = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? NSNumber)?.uintValue ?? 0
            MainActor.assumeIsolated { self?.handleInterruption(AVAudioSession.InterruptionType(rawValue: raw)) }
        })
        observers.append(center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
            let raw = (note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? NSNumber)?.uintValue ?? 0
            MainActor.assumeIsolated { self?.handleRouteChange(AVAudioSession.RouteChangeReason(rawValue: raw)) }
        })
        observers.append(center.addObserver(forName: .AVAudioEngineConfigurationChange, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.restartEngine() }
        })
    }

    private func handleInterruption(_ type: AVAudioSession.InterruptionType?) {
        switch type {
        case .began:
            if phase == .recording {
                pause()
                onEvent?(.interrupted)
            }
        case .ended:
            if phase == .paused { onEvent?(.interruptionEnded) }
        default:
            break
        }
    }

    private func handleRouteChange(_ reason: AVAudioSession.RouteChangeReason?) {
        let previous = inputName
        updateInputName()
        if reason == .oldDeviceUnavailable, isCapturing || phase == .monitoring {
            onEvent?(.inputLost(previous))
        }
    }
}

// MARK: Tap

/// Lo que corre en el hilo del tap: mezcla a mono, mide y escribe. Todo su
/// estado va bajo un candado; no toca nada del hilo principal.
nonisolated private final class TapProcessor: @unchecked Sendable {
    struct Snapshot {
        var signal: VoiceSignal
        var levels: [Float]
        var maxPeak: Double
        var loudestDb: Double
    }

    private let lock = NSLock()
    private var writer: CAFStreamWriter?
    private var writing = false
    private var targetRate: Double = 48_000
    private var signal = VoiceSignal.silent
    private var levels: [Float] = []
    private var maxPeak: Double = 0
    private var loudestDb: Double = -.infinity
    private var converter: AVAudioConverter?
    private var converterRate: Double = 0

    func makeTapBlock() -> AVAudioNodeTapBlock {
        { [self] buffer, _ in process(buffer) }
    }

    func setWriter(_ writer: CAFStreamWriter?, targetRate: Double) {
        lock.withLock {
            self.writer = writer
            self.writing = writer != nil
            self.targetRate = targetRate
        }
    }

    /// Cambia de archivo sin tocar si se está escribiendo (pausa).
    func swapWriter(_ writer: CAFStreamWriter) {
        lock.withLock { self.writer = writer }
    }

    func setWriting(_ value: Bool) {
        lock.withLock { writing = value && writer != nil }
    }

    func resetPeaks() {
        lock.withLock {
            maxPeak = 0
            loudestDb = -.infinity
        }
    }

    func snapshot() -> Snapshot {
        lock.withLock { Snapshot(signal: signal, levels: levels, maxPeak: maxPeak, loudestDb: loudestDb) }
    }

    private func process(_ buffer: AVAudioPCMBuffer) {
        let frames = Int(buffer.frameLength)
        guard frames > 0, let data = buffer.floatChannelData else { return }
        let channels = Int(buffer.format.channelCount)
        let stride = buffer.stride
        var mono = [Float](repeating: 0, count: frames)
        for channel in 0..<channels {
            let samples = data[channel]
            for frame in 0..<frames { mono[frame] += samples[frame * stride] }
        }
        if channels > 1 {
            let scale = 1 / Float(channels)
            for frame in 0..<frames { mono[frame] *= scale }
        }
        let reading = VoiceFormat.readSignal(mono)
        let (writer, writing, targetRate) = lock.withLock {
            signal = reading
            levels.append(Float(reading.level))
            if levels.count > 72 { levels.removeFirst(levels.count - 72) }
            maxPeak = max(maxPeak, reading.peak)
            loudestDb = max(loudestDb, reading.db)
            return (self.writer, self.writing, self.targetRate)
        }
        guard writing, let writer else { return }
        let rate = buffer.format.sampleRate
        if rate == targetRate {
            mono.withUnsafeBufferPointer { writer.append(interleaved: $0) }
        } else if let converted = convert(mono, from: rate, to: targetRate) {
            converted.withUnsafeBufferPointer { writer.append(interleaved: $0) }
        }
    }

    /// Si la ruta cambia a otra tasa (AirPods a 16/24 kHz) se mantiene la del archivo.
    private func convert(_ samples: [Float], from rate: Double, to target: Double) -> [Float]? {
        guard let inFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: rate, channels: 1, interleaved: false),
              let outFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: target, channels: 1, interleaved: false),
              let input = AVAudioPCMBuffer(pcmFormat: inFormat, frameCapacity: AVAudioFrameCount(samples.count)),
              let output = AVAudioPCMBuffer(pcmFormat: outFormat, frameCapacity: AVAudioFrameCount(Double(samples.count) * target / rate) + 64) else { return nil }
        if converter == nil || converterRate != rate {
            converter = AVAudioConverter(from: inFormat, to: outFormat)
            converterRate = rate
        }
        guard let converter, let channel = input.floatChannelData?[0] else { return nil }
        samples.withUnsafeBufferPointer { channel.update(from: $0.baseAddress!, count: samples.count) }
        input.frameLength = AVAudioFrameCount(samples.count)
        var consumed = false
        let status = converter.convert(to: output, error: nil) { _, outStatus in
            if consumed {
                outStatus.pointee = .noDataNow
                return nil
            }
            consumed = true
            outStatus.pointee = .haveData
            return input
        }
        guard status != .error, let result = output.floatChannelData?[0] else { return nil }
        return Array(UnsafeBufferPointer(start: result, count: Int(output.frameLength)))
    }
}

import AVFoundation
import Foundation
import Observation

/// Estado del editor de audio (ExcerptEditor.jsx): el audio decodificado, la
/// selección, las divisiones, el historial para deshacer y la vista previa.
/// Las ediciones nunca tocan la nota original: se guarda siempre una nota nueva.
@Observable
final class VoiceEditorModel {
    enum Phase: Equatable {
        case loading
        case ready
        case failed
    }

    /// Una versión del audio editado (para deshacer y rehacer).
    struct Snapshot {
        var clip: AudioClip
        var peaks: [Float]
        var marks: [Double]
        var start: Double
        var end: Double
        var edited: Bool
    }

    let note: VoiceNote

    private(set) var phase: Phase = .loading
    private(set) var clip = AudioClip(channels: [[]], sampleRate: 44_100)
    /// Picos detallados de toda la onda (se recalculan tras cada cambio).
    private(set) var peaks: [Float] = []
    /// Divisiones (segundos).
    private(set) var marks: [Double] = []
    /// Selección [start, end] en segundos.
    private(set) var start: Double = 0
    private(set) var end: Double = 0
    /// Cursor (al tocar la onda o al dividir); nil = el inicio de la selección.
    private(set) var cursor: Double?
    /// Hubo cambios (dividir, quitar, recortar, reemplazar).
    private(set) var edited = false
    private(set) var skipSilence = false
    /// «Dividir»: pulsar sobre la onda crea un punto de corte.
    var splitting = false {
        didSet { if splitting { stopPreview() } }
    }
    private(set) var zoom: Double = 1
    /// Nombre de la nota nueva (máx. 120).
    var name: String {
        didSet { if name.count > 120 { name = String(name.prefix(120)) } }
    }

    /// Mensaje de estado (se anuncia con VoiceOver).
    private(set) var status: String?
    private(set) var error: String?
    private(set) var isSaving = false
    private(set) var isWorking = false

    private(set) var isPreviewing = false
    /// Segundos transcurridos de la vista previa (sobre lo que suena).
    private(set) var previewElapsed: Double = 0

    @ObservationIgnored private var undoStack: [Snapshot] = []
    @ObservationIgnored private var redoStack: [Snapshot] = []
    private(set) var canUndo = false
    private(set) var canRedo = false

    /// Rangos con voz de todo el audio (se calculan una vez por versión).
    private(set) var speech: [FrameRange]?

    @ObservationIgnored private var previewEngine: AVAudioEngine?
    @ObservationIgnored private var previewNode: AVAudioPlayerNode?
    @ObservationIgnored private var previewTask: Task<Void, Never>?
    @ObservationIgnored private var previewRanges: [FrameRange] = []

    static let historyLimit = 5
    static let largeHistoryBytes = 32 * 1024 * 1024
    static let invalidSelection = "Elige un inicio anterior al fin, dentro de la duración de la nota."

    init(note: VoiceNote) {
        self.note = note
        name = VoiceEditorRules.excerptName(of: note.name)
    }

    // MARK: Cargar

    var duration: Double { clip.duration }

    func load(url: URL?) async {
        guard let url else {
            phase = .failed
            return
        }
        phase = .loading
        do {
            // Notas largas a menor resolución: el editor cabe en memoria y la voz no pierde nada.
            let maxRate: Double = note.durationMs > 15 * 60_000 ? 16_000 : note.durationMs > 5 * 60_000 ? 24_000 : 48_000
            let decoded = try await VoiceAudioIO.decode(url, maxSampleRate: maxRate)
            guard decoded.length > 0 else { throw VoiceAudioError.noSound }
            clip = decoded
            marks = note.cutPoints.filter { $0 > 0 && $0 < decoded.duration }.sorted()
            start = 0
            // La nota entera (la web redondea al ms hacia abajo y eso deja fuera
            // el último frame; aquí la selección inicial no es «parcial»).
            end = decoded.duration
            cursor = nil
            zoom = VoiceEditorRules.initialZoom(duration: decoded.duration)
            peaks = await Self.computePeaks(decoded)
            phase = .ready
        } catch {
            phase = .failed
        }
    }

    @concurrent
    private static func computePeaks(_ clip: AudioClip) async -> [Float] {
        VoiceTimeline.waveformPeaks(clip, bars: 1_024)
    }

    // MARK: Selección

    var isValidSelection: Bool { VoiceTimeline.isValidSelection(clip, start: start, end: end) }
    var isPartial: Bool { VoiceEditorRules.isPartial(clip, start: start, end: end) }
    var isFullSelection: Bool { !isPartial }

    /// Duración de lo que se guarda o se escucha (sin silencios si se omiten).
    var selectedSeconds: Double {
        guard isValidSelection, clip.sampleRate > 0 else { return 0 }
        let frames = audibleRanges().reduce(0) { $0 + $1.count }
        return Double(frames) / clip.sampleRate
    }

    /// Reloj junto a «Escuchar selección».
    var clockLabel: String {
        VoiceEditorRules.clock(selectedSeconds: selectedSeconds, previewElapsed: isPreviewing ? previewElapsed : nil)
    }

    /// Dónde va el cabezal: lo que suena, el cursor o el inicio.
    var playhead: Double {
        if isPreviewing {
            return VoiceTimeline.timeOnWave(elapsed: previewElapsed, start: start, end: end, ranges: previewRanges, sampleRate: clip.sampleRate)
        }
        return cursor ?? start
    }

    /// Arrastrar sobre la onda: selecciona entre los dos puntos.
    func select(from a: Double, to b: Double) {
        stopPreview()
        start = min(max(min(a, b), 0), duration)
        end = min(max(max(a, b), 0), duration)
        error = nil
    }

    /// Manija de inicio.
    func setStart(_ value: Double) {
        stopPreview()
        cursor = nil
        start = VoiceEditorRules.clampedStart(value, end: end)
        error = nil
    }

    /// Manija de fin.
    func setEnd(_ value: Double) {
        stopPreview()
        cursor = nil
        end = VoiceEditorRules.clampedEnd(value, start: start, duration: duration)
        error = nil
    }

    /// Empieza un gesto sobre la onda.
    func beginGesture(at time: Double) {
        stopPreview()
        cursor = clampTime(time)
    }

    /// Mueve el cursor durante el gesto (en modo Dividir solo se mueve el cursor).
    func moveCursor(to time: Double) {
        cursor = clampTime(time)
    }

    /// Termina un arrastre que seleccionó: el cabezal vuelve al inicio.
    func endDrag() {
        cursor = nil
    }

    /// Un toque sin arrastre: divide (modo Dividir) o elige el tramo entre dos divisiones.
    func tap(at time: Double) {
        let point = clampTime(time)
        if splitting {
            split(at: point)
            return
        }
        stopPreview()
        cursor = point
        guard !marks.isEmpty else { return }
        let segment = VoiceTimeline.segment(containing: point, marks: marks, duration: duration)
        start = segment.start
        end = segment.end
        cursor = segment.start
        error = nil
    }

    /// Con el teclado en modo Dividir: flechas de 0,1 s.
    func nudgeCursor(by seconds: Double) {
        let point = cursor ?? (start + end) / 2
        cursor = clampTime(point + seconds)
    }

    /// Intro o Espacio en modo Dividir.
    func splitAtCursor() {
        split(at: cursor ?? (start + end) / 2)
    }

    func selectAll() {
        stopPreview()
        start = 0
        end = duration
        cursor = nil
        error = nil
    }

    private func clampTime(_ time: Double) -> Double {
        min(max(time, 0), duration)
    }

    // MARK: Zoom

    func setZoom(_ value: Double) {
        zoom = min(max(value, VoiceEditorRules.zoomRange.lowerBound), VoiceEditorRules.zoomRange.upperBound)
    }

    func zoomIn() { setZoom(zoom * 2) }
    func zoomOut() { setZoom(zoom / 2) }

    // MARK: Ediciones

    /// Crea un punto de corte (alineado a un frame).
    func split(at seconds: Double) {
        guard let point = VoiceTimeline.splitPoint(seconds, marks: marks, duration: duration, sampleRate: clip.sampleRate) else {
            splitting = false
            return
        }
        stopPreview()
        remember()
        marks = (marks + [point]).sorted()
        markEdited()
        cursor = point
        splitting = false
        announce("División en \(VoiceFormat.timelineLabel(point)). Selecciona un tramo para editarlo.")
    }

    /// «Quitar tramo».
    func removeSelection() async {
        guard isPartial else { return }
        let range = VoiceTimeline.timelineRange(clip, start: start, end: end)
        let spliced = VoiceTimeline.spliceMarks(marks, start: start, end: end)
        await commit(message: "Tramo quitado. Puedes deshacer el cambio.", failure: "No pudimos quitar el tramo.", marks: spliced) { clip in
            try VoiceTimeline.replaceAudioRange(clip, start: range.start, end: range.end, replacement: nil)
        }
    }

    /// «Recortar»: queda solo la selección.
    func trimToSelection() async {
        guard isPartial else { return }
        let range = VoiceTimeline.timelineRange(clip, start: start, end: end)
        let kept = VoiceTimeline.trimMarks(marks, first: range.start, last: range.end, sampleRate: clip.sampleRate)
        let committed = await commit(message: "Recorte aplicado. Puedes deshacer el cambio.", failure: "No pudimos recortar la nota.", marks: kept) { clip in
            try VoiceTimeline.joinAudio(original: clip, pieces: [VoiceTimeline.Piece(source: clip, start: range.start, end: range.end)])
        }
        if committed { zoom = 1 }
    }

    /// «Reemplazar»: la selección por otra toma o archivo.
    func replaceSelection(with replacement: AudioClip) async {
        guard isValidSelection else {
            error = Self.invalidSelection
            return
        }
        let range = VoiceTimeline.timelineRange(clip, start: start, end: end)
        let targetRate = clip.sampleRate
        let channels = clip.numberOfChannels
        var source = replacement
        do {
            if abs(source.sampleRate - targetRate) > 0.5 {
                source = try await Self.resample(source, to: targetRate)
            }
            if source.numberOfChannels != channels {
                source = AudioClip(channels: (0..<channels).map { source.channels[min($0, source.numberOfChannels - 1)] }, sampleRate: targetRate)
            }
        } catch {
            self.error = "No pudimos abrir ese audio. Prueba con un archivo WAV, MP3 o M4A."
            return
        }
        let spliced = VoiceTimeline.spliceMarks(marks, start: start, end: end, replacementDuration: source.duration)
        let prepared = source
        await commit(message: "Tramo reemplazado. Puedes deshacer el cambio.", failure: "No pudimos abrir ese audio. Prueba con un archivo WAV, MP3 o M4A.", marks: spliced) { clip in
            try VoiceTimeline.replaceAudioRange(clip, start: range.start, end: range.end, replacement: prepared)
        }
    }

    @concurrent
    private static func resample(_ clip: AudioClip, to rate: Double) async throws -> AudioClip {
        try VoiceAudioIO.resample(clip, to: rate)
    }

    @concurrent
    private static func transform(_ clip: AudioClip, _ body: @Sendable (AudioClip) throws -> AudioClip) async throws -> AudioClip {
        try body(clip)
    }

    /// `commitAudio`: guarda el paso para deshacer, cambia el audio y selecciona todo.
    @discardableResult
    private func commit(message: String, failure: String, marks nextMarks: [Double], _ edit: @escaping @Sendable (AudioClip) throws -> AudioClip) async -> Bool {
        stopPreview()
        isWorking = true
        defer { isWorking = false }
        do {
            let result = try await Self.transform(clip, edit)
            let resultPeaks = await Self.computePeaks(result)
            remember()
            clip = result
            peaks = resultPeaks
            marks = nextMarks.filter { $0 > 0 && $0 < result.duration }
            start = 0
            end = result.duration
            cursor = nil
            splitting = false
            speech = nil
            markEdited()
            announce(message)
            return true
        } catch VoiceTimelineError.empty {
            self.error = "Deja al menos una parte de la nota."
        } catch {
            self.error = failure
        }
        return false
    }

    private func markEdited() {
        name = VoiceEditorRules.name(name, noteName: note.name, edited: true)
        edited = true
    }

    // MARK: Deshacer

    private var snapshot: Snapshot {
        Snapshot(clip: clip, peaks: peaks, marks: marks, start: start, end: end, edited: edited)
    }

    /// `remember`: cinco pasos; con audios de más de 32 MB, uno solo (como la web).
    private func remember() {
        redoStack.removeAll()
        undoStack.append(snapshot)
        let limit = clip.byteCount > Self.largeHistoryBytes ? 1 : Self.historyLimit
        if undoStack.count > limit { undoStack.removeFirst(undoStack.count - limit) }
        refreshHistoryFlags()
    }

    func undo() {
        guard !isSaving, let previous = undoStack.popLast() else { return }
        redoStack.append(snapshot)
        restore(previous, message: "Cambio deshecho.")
    }

    func redo() {
        guard !isSaving, let next = redoStack.popLast() else { return }
        undoStack.append(snapshot)
        restore(next, message: "Cambio rehecho.")
    }

    private func restore(_ previous: Snapshot, message: String) {
        stopPreview()
        clip = previous.clip
        peaks = previous.peaks
        marks = previous.marks
        edited = previous.edited
        start = previous.start
        end = previous.end
        cursor = nil
        splitting = false
        speech = nil
        name = VoiceEditorRules.name(name, noteName: note.name, edited: previous.edited)
        refreshHistoryFlags()
        announce(message)
    }

    private func refreshHistoryFlags() {
        canUndo = !undoStack.isEmpty
        canRedo = !redoStack.isEmpty
    }

    // MARK: Silencios

    /// `audibleRanges`: los rangos con voz dentro de [first, last) (todo si se escucha completo).
    private func audibleRanges(first: Int? = nil, last: Int? = nil) -> [FrameRange] {
        let range = VoiceTimeline.timelineRange(clip, start: start, end: end)
        return VoiceTimeline.audibleRanges(first: first ?? range.start, last: last ?? range.end, keep: skipSilence ? speech : nil)
    }

    /// «Omitir silencios». Si la vista previa suena, sigue desde el mismo punto.
    func setSkipSilence(_ value: Bool) async {
        guard value != skipSilence else { return }
        let playing = isPreviewing
        let from = playhead
        stopPreview()
        if value, speech == nil {
            isWorking = true
            let clip = self.clip
            speech = await Self.computeSpeech(clip)
            isWorking = false
        }
        skipSilence = value
        if playing, from < end { await startPreview(from: from) }
    }

    @concurrent
    private static func computeSpeech(_ clip: AudioClip) async -> [FrameRange] {
        VoiceTimeline.speechRanges(clip)
    }

    // MARK: Vista previa

    /// «Escuchar selección» / «Detener selección».
    func togglePreview() async {
        if isPreviewing {
            stopPreview()
            return
        }
        guard isValidSelection else {
            error = Self.invalidSelection
            return
        }
        await startPreview(from: VoiceEditorRules.previewStart(cursor: cursor, start: start, end: end))
    }

    /// «Ir a un punto de la grabación»: mueve el cursor y, si sonaba dentro de
    /// la selección, sigue desde ahí.
    func seek(to time: Double) async {
        let point = clampTime(time)
        let resume = isPreviewing && isValidSelection && point >= start && point < end
        stopPreview()
        cursor = point
        if resume { await startPreview(from: point) }
    }

    private func startPreview(from: Double) async {
        let ranges = audibleRanges()
        let rate = clip.sampleRate
        let offset = VoiceTimeline.previewOffset(from: from, ranges: ranges, sampleRate: rate)
        let clip = self.clip
        do {
            let rendered = try await Self.transform(clip) { clip in
                try VoiceTimeline.joinAudio(original: clip, pieces: ranges.map { VoiceTimeline.Piece(source: clip, start: $0.start, end: $0.end) })
            }
            let offsetFrames = min(rendered.length, Int((offset * rate).rounded(.down)))
            guard rendered.length - offsetFrames > 0 else { return }
            try play(rendered, fromFrame: offsetFrames, ranges: ranges)
        } catch {
            stopPreview()
            self.error = "No se pudo reproducir la selección."
        }
    }

    private func play(_ rendered: AudioClip, fromFrame offsetFrames: Int, ranges: [FrameRange]) throws {
        let remaining = rendered.length - offsetFrames
        guard let format = AVAudioFormat(standardFormatWithSampleRate: rendered.sampleRate, channels: AVAudioChannelCount(rendered.numberOfChannels)),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(remaining)),
              let data = buffer.floatChannelData else { throw VoiceAudioError.unreadable }
        buffer.frameLength = AVAudioFrameCount(remaining)
        for (index, channel) in rendered.channels.enumerated() {
            channel.withUnsafeBufferPointer { source in
                data[index].update(from: source.baseAddress! + offsetFrames, count: remaining)
            }
        }
        if !AudioCaptureCoordinator.shared.isBusy {
            try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
        }
        try AVAudioSession.sharedInstance().setActive(true)
        let engine = AVAudioEngine()
        let node = AVAudioPlayerNode()
        engine.attach(node)
        engine.connect(node, to: engine.mainMixerNode, format: format)
        try engine.start()
        node.scheduleBuffer(buffer, at: nil, options: [])
        node.play()
        previewEngine = engine
        previewNode = node
        previewRanges = ranges
        let offset = Double(offsetFrames) / rendered.sampleRate
        let total = rendered.duration
        previewElapsed = offset
        isPreviewing = true
        previewTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(50))
                guard let self, let node = self.previewNode else { return }
                guard let nodeTime = node.lastRenderTime, let playerTime = node.playerTime(forNodeTime: nodeTime) else { continue }
                let elapsed = offset + Double(playerTime.sampleTime) / playerTime.sampleRate
                if elapsed >= total {
                    self.stopPreview()
                    return
                }
                self.previewElapsed = max(offset, elapsed)
            }
        }
    }

    func stopPreview() {
        previewTask?.cancel()
        previewTask = nil
        previewNode?.stop()
        previewEngine?.stop()
        previewNode = nil
        previewEngine = nil
        if isPreviewing { isPreviewing = false }
        previewElapsed = 0
    }

    // MARK: Guardar

    /// Copia (con ediciones, o la nota entera sin silencios) o extracto.
    var savesCopy: Bool {
        VoiceEditorRules.savesCopy(edited: edited, skipSilence: skipSilence, partial: isPartial)
    }

    var saveTitle: String { VoiceEditorRules.saveTitle(saving: isSaving, copy: savesCopy) }
    var nameLabel: String { savesCopy ? "Nombre de la copia" : "Nombre del extracto" }

    var canSave: Bool {
        phase == .ready && !isSaving && !isWorking && (isValidSelection || edited)
            && !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// Guarda una nota nueva; la original no cambia.
    func save(in library: VoiceLibrary) async -> VoiceNote? {
        guard canSave, let userID = library.userID else { return nil }
        stopPreview()
        isSaving = true
        error = nil
        defer { isSaving = false }
        if skipSilence, speech == nil {
            let clip = self.clip
            speech = await Self.computeSpeech(clip)
        }
        let whole = savesCopy
        let ranges = whole ? audibleRanges(first: 0, last: clip.length) : audibleRanges()
        let clip = self.clip
        let marks = self.marks
        let excerpt = whole ? nil : VoiceNote.Excerpt(id: note.id, name: note.name, startMs: (start * 1000).rounded(), endMs: (end * 1000).rounded())
        let finalName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            let rendered = try await Self.transform(clip) { clip in
                try VoiceTimeline.joinAudio(original: clip, pieces: ranges.map { VoiceTimeline.Piece(source: clip, start: $0.start, end: $0.end) })
            }
            let folder = try await library.workDirectory(userID: userID)
            let id = VoiceNote.newID()
            let url = folder.appending(path: "\(id).m4a")
            try await VoiceAudioIO.encodeM4A(rendered, to: url, bitRate: library.settings.audioBitsPerSecond)
            let newNote = VoiceNote(
                id: id,
                name: String(finalName.prefix(120)),
                durationMs: (rendered.duration * 1000).rounded(),
                sourcesLabel: note.sourcesLabel,
                createdAt: .now,
                excerptOf: excerpt,
                mimeType: "audio/mp4",
                cutPoints: VoiceTimeline.cutPoints(marks, ranges: ranges, sampleRate: clip.sampleRate)
            )
            let saved = try await library.save(newNote, audioFrom: url, move: true)
            library.post(whole ? "Copia editada guardada." : "Extracto guardado como una nueva nota.")
            return saved
        } catch {
            self.error = "No se pudo guardar el extracto. Revisa el espacio disponible y vuelve a intentarlo."
            return nil
        }
    }

    // MARK: Avisos

    private func announce(_ text: String) {
        status = text
        error = nil
    }

    func clearMessages() {
        status = nil
        error = nil
    }
}

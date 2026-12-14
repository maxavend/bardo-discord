import AVFoundation
import Foundation
import Observation

/// Graba el audio de la reunión por tema, como `recording-controller.js`: al
/// pasar de tema la toma se cierra y la grabación sigue en un archivo nuevo sin
/// soltar el micrófono. Cada parte se convierte a M4A y queda en el iPhone; al
/// estado en vivo solo viajan sus datos (MeetingRecordingBook).
///
/// Mientras graba deja junto al CAF un manifiesto JSON: si la app se cierra a
/// la mitad, al volver a abrir la reunión se recupera lo grabado.
@MainActor
@Observable
final class MeetingRecorder {
    /// Una toma cerrada, lista para convertir y guardar.
    struct PendingTake {
        var book: MeetingRecordingBook
        var take: RecordedTake
        var endedAt: Double
        var name: String?
    }

    let engine = AudioRecorderEngine()
    private(set) var book: MeetingRecordingBook?
    /// Convirtiendo tomas a M4A.
    private(set) var finalizing = 0
    @ObservationIgnored private(set) var folder: URL?
    @ObservationIgnored var onEvent: ((AudioRecorderEngine.Event) -> Void)?
    @ObservationIgnored private var bitRate = 64_000

    init() {
        engine.onEvent = { [weak self] event in self?.onEvent?(event) }
    }

    var isActive: Bool { book != nil }
    var isPaused: Bool { engine.phase == .paused }
    /// Nivel de entrada (0…1) para el medidor.
    var level: Float { engine.levels.last ?? 0 }
    var elapsed: TimeInterval { engine.elapsed }

    // MARK: Archivos

    /// Application Support/BardoMeetings/<ámbito>/<reunión>/
    static func folder(scope: String, meetingID: String) -> URL {
        let base = URL.applicationSupportDirectory.appending(path: "BardoMeetings", directoryHint: .isDirectory)
        let safeScope = scope.replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: ":", with: "_")
        let safeID = meetingID.replacingOccurrences(of: "/", with: "_")
        return base.appending(path: safeScope, directoryHint: .isDirectory).appending(path: safeID, directoryHint: .isDirectory)
    }

    /// El audio de una grabación hecha en este dispositivo, si existe.
    static func audioURL(recordingID: String, in folder: URL) -> URL? {
        let url = folder.appending(path: "\(recordingID).m4a")
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    private static func cafURL(_ id: String, in folder: URL) -> URL { folder.appending(path: "\(id).caf") }
    private static func manifestURL(_ id: String, in folder: URL) -> URL { folder.appending(path: "\(id).json") }

    // MARK: Grabar

    /// Abre el micrófono (pide permiso la primera vez) y empieza a grabar el
    /// tema actual. Con la reunión en pausa empieza en pausa.
    func start(context: MeetingRecordingBook.Context, folder: URL, settings: VoiceSoundSettings, now: Double, paused: Bool) async throws {
        guard book == nil else { return }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        self.folder = folder
        bitRate = settings.audioBitsPerSecond
        try await engine.open(settings: settings)
        let id = MeetingRecordingBook.makeID(now: now)
        do {
            try engine.startRecording(to: Self.cafURL(id, in: folder))
        } catch {
            engine.close()
            throw error
        }
        var next = MeetingRecordingBook(recordingID: id, context: context, startedAt: now)
        if paused {
            engine.pause()
            next.pause(at: now)
        }
        book = next
        writeManifest()
    }

    func pause(now: Double) {
        guard var current = book, engine.phase == .recording else { return }
        engine.pause()
        current.pause(at: now)
        book = current
        writeManifest()
    }

    func resume(now: Double) throws {
        guard var current = book, engine.phase == .paused else { return }
        try engine.resume()
        current.resume(at: now)
        book = current
        writeManifest()
    }

    /// Cierra la parte del tema anterior y sigue grabando el nuevo.
    func rollOver(to context: MeetingRecordingBook.Context, now: Double) -> PendingTake? {
        guard var current = book, let folder else { return nil }
        let nextID = MeetingRecordingBook.makeID(now: now)
        do {
            let take = try engine.rollOver(to: Self.cafURL(nextID, in: folder))
            let next = current.rollOver(at: now, to: context, nextID: nextID)
            book = next
            writeManifest()
            return PendingTake(book: current, take: take, endedAt: now)
        } catch {
            // No se pudo abrir el archivo nuevo: se termina la grabación.
            return stop(now: now)
        }
    }

    /// Detiene la grabación y suelta el micrófono.
    func stop(now: Double) -> PendingTake? {
        guard var current = book else { return nil }
        current.pause(at: now)
        book = nil
        guard let take = engine.finish() else { return nil }
        return PendingTake(book: current, take: take, endedAt: now)
    }

    /// Descarta la grabación en curso sin guardarla.
    func cancel() {
        guard let current = book else { return }
        book = nil
        engine.close()
        if let folder { try? FileManager.default.removeItem(at: Self.manifestURL(current.recordingID, in: folder)) }
    }

    // MARK: Guardar

    /// Convierte la toma a M4A y devuelve la grabación con la forma de la web.
    /// Si no se pudo convertir, queda el CAF y la grabación lo informa.
    func finalize(_ pending: PendingTake) async -> MeetingRecording {
        finalizing += 1
        defer { finalizing -= 1 }
        let folder = pending.take.url.deletingLastPathComponent()
        let m4a = folder.appending(path: "\(pending.book.recordingID).m4a")
        let manifest = Self.manifestURL(pending.book.recordingID, in: folder)
        do {
            let durationMs = try await VoiceAudioIO.encodeRecording(pending.take.url, to: m4a, bitRate: bitRate)
            let size = (try? FileManager.default.attributesOfItem(atPath: m4a.path)[.size] as? Int) ?? 0
            try? FileManager.default.removeItem(at: pending.take.url)
            try? FileManager.default.removeItem(at: manifest)
            return pending.book.entity(endedAt: pending.endedAt, durationMs: durationMs, fileSize: size, name: pending.name)
        } catch {
            try? FileManager.default.removeItem(at: manifest)
            let durationMs = pending.take.durationMs > 0 ? pending.take.durationMs : pending.book.elapsedMs(at: pending.endedAt)
            if pending.take.frames == 0 { try? FileManager.default.removeItem(at: pending.take.url) }
            return pending.book.entity(endedAt: pending.endedAt, durationMs: durationMs, fileSize: 0, name: pending.name,
                                       failed: "No se pudo guardar el audio de esta grabación en el iPhone.")
        }
    }

    /// Borra el audio local de una grabación. false si existía y no se pudo borrar.
    static func deleteAudio(recordingID: String, in folder: URL) -> Bool {
        var ok = true
        for name in ["\(recordingID).m4a", "\(recordingID).caf", "\(recordingID).json"] {
            let url = folder.appending(path: name)
            guard FileManager.default.fileExists(atPath: url.path) else { continue }
            do { try FileManager.default.removeItem(at: url) } catch { ok = false }
        }
        return ok
    }

    // MARK: Recuperar

    private func writeManifest() {
        guard let book, let folder, let data = try? JSONEncoder().encode(book) else { return }
        try? data.write(to: Self.manifestURL(book.recordingID, in: folder), options: .atomic)
    }

    /// Tomas que quedaron a medias (la app se cerró grabando), excepto la actual.
    func interruptedTakes(in folder: URL) -> [PendingTake] {
        let active = book?.recordingID
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        return files.filter { $0.pathExtension == "json" }.compactMap { manifest -> PendingTake? in
            guard let data = try? Data(contentsOf: manifest),
                  var saved = try? JSONDecoder().decode(MeetingRecordingBook.self, from: data),
                  saved.recordingID != active else { return nil }
            let caf = Self.cafURL(saved.recordingID, in: folder)
            guard let take = InterruptedTakes.find(in: folder).first(where: { $0.url.standardizedFileURL == caf.standardizedFileURL }) else {
                try? FileManager.default.removeItem(at: manifest)
                return nil
            }
            let endedAt = (try? FileManager.default.attributesOfItem(atPath: caf.path)[.modificationDate] as? Date)
                .map(PlannerClock.ms) ?? saved.startedAt + take.durationMs
            saved.pause(at: endedAt)
            return PendingTake(book: saved, take: take, endedAt: endedAt)
        }
    }
}

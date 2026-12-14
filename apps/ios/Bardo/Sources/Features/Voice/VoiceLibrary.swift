import AVFoundation
import Foundation
import Observation
import UIKit
import UniformTypeIdentifiers

/// De dónde salen las notas de voz de una cuenta. Como en la web (IndexedDB),
/// viven en el dispositivo que grabó, separadas por persona: no son del servidor.
nonisolated protocol VoiceNoteStorage: Sendable {
    /// `listPersonal`, de la más nueva a la más antigua.
    func notes(userID: String) async throws -> [VoiceNote]
    /// El archivo de audio y los metadatos al día; nil si no está en este dispositivo.
    func audio(noteID: String, userID: String) async throws -> (url: URL, note: VoiceNote)?
    /// `savePersonal`: guarda (moviendo o copiando) el audio y los metadatos.
    func save(_ note: VoiceNote, audioFrom source: URL, move: Bool, userID: String) async throws -> VoiceNote
    /// Solo metadatos (nombre, transcripción, onda).
    func update(_ note: VoiceNote, userID: String) async throws
    func delete(noteID: String, userID: String) async throws
    /// Carpeta de trabajo de la cuenta (grabaciones en curso).
    func workDirectory(userID: String) async throws -> URL
}

/// Notas guardadas en este iPhone, en Application Support/VoiceNotes/<cuenta>.
nonisolated struct DeviceVoiceNoteStorage: VoiceNoteStorage {
    private static let files = VoiceNoteFileStore(root: VoiceNoteFileStore.deviceRoot())
    private let files: VoiceNoteFileStore

    init() {
        files = Self.files
    }

    /// Para pruebas: otra carpeta raíz.
    init(root: URL) {
        files = VoiceNoteFileStore(root: root)
    }

    func notes(userID: String) async throws -> [VoiceNote] {
        try await files.notes(userID: userID)
    }

    func audio(noteID: String, userID: String) async throws -> (url: URL, note: VoiceNote)? {
        guard let note = try await files.note(id: noteID, userID: userID),
              let url = try await files.audioURL(noteID: noteID, userID: userID) else { return nil }
        return (url, note)
    }

    func save(_ note: VoiceNote, audioFrom source: URL, move: Bool, userID: String) async throws -> VoiceNote {
        try await files.save(note, audioFrom: source, userID: userID, move: move)
    }

    func update(_ note: VoiceNote, userID: String) async throws {
        try await files.update(note, userID: userID)
    }

    func delete(noteID: String, userID: String) async throws {
        try await files.delete(noteID: noteID, userID: userID)
    }

    func workDirectory(userID: String) async throws -> URL {
        try await files.workDirectory(userID: userID)
    }
}

/// Aviso breve (el toast de la web).
struct VoiceNotice: Identifiable, Equatable {
    let id = UUID()
    let text: String
    var isError = false
}

/// Estado de la transcripción de una nota.
enum VoiceTranscriptionState: Equatable {
    case preparingModel
    case running
    case failed(String)
}

/// Biblioteca de notas de voz de la cuenta con sesión, para toda la app: la
/// pestaña Voz, las notas dentro de documentos (`VoiceEmbedView`), el selector
/// (`VoiceNotePicker`), la grabadora y el reproductor. Se crea en la raíz de la
/// app y va en el entorno.
@Observable
final class VoiceLibrary {
    /// Persona dueña de las notas cargadas.
    private(set) var userID: String?
    private(set) var notes: LoadState<[VoiceNote]> = .loading
    /// Reproductor único de la app.
    let player = VoicePlayer()
    /// Grabadora única de la app.
    private(set) var recorder: VoiceRecorder!
    /// Ajustes de sonido de la cuenta.
    private(set) var settings = VoiceSoundSettings()
    /// Aviso visible («Nota eliminada.», «Nombre guardado.»…).
    var notice: VoiceNotice?
    private(set) var isImporting = false
    /// Error de la última importación (se muestra en la biblioteca).
    var importError: String?
    /// Nota que conviene mostrar (recién grabada o importada).
    var focusedNoteID: String?
    /// Sube cada vez que una grabación guardada pide abrir la biblioteca.
    private(set) var libraryRequest = 0
    private(set) var transcriptions: [String: VoiceTranscriptionState] = [:]
    /// Cuántas hojas globales y accesorios de pestañas hay montados.
    private(set) var hostCount = 0
    private(set) var accessoryCount = 0

    @ObservationIgnored private let storage: any VoiceNoteStorage
    @ObservationIgnored private var importTask: Task<Void, Never>?
    @ObservationIgnored private var recovering = false
    @ObservationIgnored private var recoveredUsers: Set<String> = []

    init(storage: any VoiceNoteStorage) {
        self.storage = storage
        recorder = VoiceRecorder(library: self)
        VoiceRecordingCommands.shared.handler = { [weak self] command in self?.handle(command) }
        RecordingActivityController.endOrphans()
    }

    /// Cambia a la cuenta con sesión. Con otra persona, lo cargado se olvida.
    func activate(userID: String) {
        guard self.userID != userID else { return }
        if self.userID != nil { resetState() }
        self.userID = userID
        notes = .loading
        settings = VoiceSoundSettingsStore.read(userID: userID)
        // Una orden de Siri o del Centro de control que llegó antes de la sesión.
        for command in VoiceRecordingCommands.shared.takePending() { handle(command) }
    }

    /// Al cerrar sesión: nada de la cuenta anterior queda a la vista.
    func reset() {
        resetState()
        userID = nil
        notes = .loading
    }

    private func resetState() {
        player.stop()
        recorder.abandon()
        importTask?.cancel()
        importTask = nil
        isImporting = false
        importError = nil
        focusedNoteID = nil
        transcriptions = [:]
        notice = nil
    }

    // MARK: Cargar

    /// Carga solo si todavía no hay notas (al volver de un detalle no se recarga).
    func loadIfNeeded() async {
        if notes.value == nil { await reload() }
    }

    /// Lee las notas de nuevo. Si ya había notas, un error no las borra.
    func reload() async {
        guard let userID else { return }
        await recoverInterrupted(userID: userID)
        let storage = self.storage
        let result: Result<[VoiceNote], BardoError>
        do {
            result = .success(try await storage.notes(userID: userID))
        } catch {
            result = .failure(Self.readError)
        }
        // Si en la espera cambió la cuenta, el resultado ya no sirve.
        guard self.userID == userID else { return }
        notes = notes.merging(result.map(VoiceFormat.sortedNewestFirst))
    }

    /// Reintento tras un error: vuelve a mostrar la carga.
    func retry() async {
        notes = .loading
        await reload()
    }

    static let readError = BardoError.server(status: 0, code: "voice_local", message: "No pudimos leer tus notas en este dispositivo.")

    /// La nota con ese id, si está en este dispositivo y es de esta cuenta.
    func note(id: String) -> VoiceNote? {
        notes.value?.first { $0.id == id }
    }

    /// Notas de la cuenta (vacío mientras carga).
    var allNotes: [VoiceNote] { notes.value ?? [] }

    // MARK: Audio

    /// Archivo de la nota en este dispositivo (y metadatos al día, por ejemplo
    /// la duración del audio de ejemplo de la demo).
    func audioURL(for noteID: String) async throws -> URL? {
        guard let userID else { return nil }
        guard let found = try await storage.audio(noteID: noteID, userID: userID) else { return nil }
        if self.userID == userID, let current = note(id: noteID), current != found.note { replaceLocal(found.note) }
        return found.url
    }

    /// Onda de 96 barras, en caché en los metadatos.
    func peaks(for noteID: String) async -> [Float]? {
        if let cached = note(id: noteID)?.peaks, cached.count == 96 { return cached }
        guard let url = try? await audioURL(for: noteID),
              let peaks = try? await VoiceAudioIO.peaks(of: url, bars: 96) else { return nil }
        if var updated = note(id: noteID) {
            updated.peaks = peaks
            try? await update(updated)
        }
        return peaks
    }

    // MARK: Escribir

    /// Guarda una nota nueva (grabación, importación o extracto) y la pone arriba.
    @discardableResult
    func save(_ note: VoiceNote, audioFrom url: URL, move: Bool) async throws -> VoiceNote {
        guard let userID else { throw CocoaError(.userCancelled) }
        let saved = try await storage.save(note, audioFrom: url, move: move, userID: userID)
        guard self.userID == userID else { return saved }
        var list = allNotes.filter { $0.id != saved.id }
        list.append(saved)
        notes = .loaded(VoiceFormat.sortedNewestFirst(list))
        return saved
    }

    /// Metadatos (transcripción, onda).
    func update(_ note: VoiceNote) async throws {
        guard let userID else { return }
        try await storage.update(note, userID: userID)
        if self.userID == userID { replaceLocal(note) }
    }

    /// «Cambiar nombre». Los documentos que ya la enlazan conservan el nombre insertado.
    func rename(_ note: VoiceNote, to name: String) async -> Bool {
        let next = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !next.isEmpty else { return false }
        var updated = note
        updated.name = String(next.prefix(120))
        do {
            try await update(updated)
            post("Nombre guardado.")
            return true
        } catch {
            post("No se pudo guardar el cambio. Vuelve a intentarlo.", isError: true)
            return false
        }
    }

    /// «Eliminar nota»: audio y metadatos de este dispositivo. No hay papelera.
    func delete(_ note: VoiceNote) async -> Bool {
        guard let userID else { return false }
        do {
            player.stopIfCurrent(note.id)
            try await storage.delete(noteID: note.id, userID: userID)
            if self.userID == userID {
                notes = .loaded(allNotes.filter { $0.id != note.id })
            }
            post("Nota eliminada.")
            return true
        } catch {
            post("No se pudo guardar el cambio. Vuelve a intentarlo.", isError: true)
            return false
        }
    }

    /// «Copiar para documento»: `bardo-voice:<id>`.
    func copyReference(_ note: VoiceNote) {
        UIPasteboard.general.string = VoiceNoteReference(note).clipboardText
        post("Nota copiada. Pégala en cualquier documento de Bardo.")
    }

    private func replaceLocal(_ note: VoiceNote) {
        guard var list = notes.value, let index = list.firstIndex(where: { $0.id == note.id }) else { return }
        list[index] = note
        notes = .loaded(list)
    }

    func workDirectory(userID: String) async throws -> URL {
        try await storage.workDirectory(userID: userID)
    }

    // MARK: Avisos y navegación

    func post(_ text: String, isError: Bool = false) {
        notice = VoiceNotice(text: text, isError: isError)
    }

    /// Muestra la nota en la biblioteca (tras grabarla o importarla).
    func focus(_ noteID: String) {
        focusedNoteID = noteID
        libraryRequest += 1
    }

    /// Pide abrir la biblioteca («Mis grabaciones»).
    func requestLibrary() {
        libraryRequest += 1
    }

    // MARK: Importar

    /// «Importar audio» desde Archivos, Compartir, «Abrir en Bardo», un video o
    /// arrastrar. `temporary`: la copia de origen es nuestra y se borra al terminar.
    func importAudio(from url: URL, temporary: Bool = false) {
        guard !isImporting, let userID else {
            if temporary { Self.removeTemporary(url) }
            return
        }
        isImporting = true
        importError = nil
        importTask = Task { [weak self] in
            let scoped = url.startAccessingSecurityScopedResource()
            defer {
                if scoped { url.stopAccessingSecurityScopedResource() }
                if temporary { Self.removeTemporary(url) }
            }
            do {
                let folder = try await self?.storage.workDirectory(userID: userID)
                guard let folder else { return }
                let prepared = try await VoiceImporter.prepare(url, in: folder)
                try Task.checkCancellation()
                guard let self, self.userID == userID else { return }
                let saved: VoiceNote
                do {
                    saved = try await self.save(prepared.note, audioFrom: prepared.file, move: true)
                } catch {
                    throw VoiceAudioError.writeFailed
                }
                self.focus(saved.id)
                self.post("Audio importado.")
            } catch is CancellationError {
                // «Cancelar»: sin aviso.
            } catch {
                self?.importError = (error as? LocalizedError)?.errorDescription ?? "No se pudo importar el audio."
            }
            self?.isImporting = false
            self?.importTask = nil
        }
    }

    /// Borra una copia temporal (y su carpeta, si la creamos para ella).
    nonisolated private static func removeTemporary(_ url: URL) {
        let manager = FileManager.default
        try? manager.removeItem(at: url)
        let folder = url.deletingLastPathComponent()
        if folder.lastPathComponent.hasPrefix("VoiceImport-") { try? manager.removeItem(at: folder) }
    }

    /// Un audio abierto desde otra app («Abrir en Bardo», Compartir, Archivos).
    /// Devuelve false si la URL no es un archivo de audio o video.
    @discardableResult
    func importOpenedFile(_ url: URL) -> Bool {
        guard url.isFileURL else { return false }
        let ext = url.pathExtension.lowercased()
        let type = UTType(filenameExtension: ext)
        let isMedia = VoiceFormat.importTypes[ext] != nil || type?.conforms(to: .audio) == true || type?.conforms(to: .audiovisualContent) == true
        guard isMedia else { return false }
        guard userID != nil else {
            importError = "Abre tu cuenta para ver tus notas de voz."
            return true
        }
        // Los archivos copiados a Documents/Inbox son nuestros: se borran tras importarlos.
        let inbox = url.pathComponents.contains("Inbox")
        requestLibrary()
        importAudio(from: url, temporary: inbox)
        return true
    }

    func cancelImport() {
        importTask?.cancel()
    }

    // MARK: Espacio

    /// Bytes que ocupan las notas de la cuenta en este dispositivo.
    var usedBytes: Int { allNotes.reduce(0) { $0 + max(0, $1.fileSize) } }

    // MARK: Reuniones

    /// «Guardar en notas de voz» de una grabación de reunión hecha en este
    /// dispositivo (PlannerAudioPlayer.jsx): id `meeting-<recordingId>` y solo
    /// si no existe ya. Copia el audio; el original queda donde estaba.
    @discardableResult
    func saveMeetingRecording(recordingID: String, name: String, audioFrom url: URL, durationMs: Double,
                              createdAt: Date = .now, sourcesLabel: String = "Micrófono") async -> VoiceNote? {
        await loadIfNeeded()
        let id = VoiceReferenceID.valid("meeting-\(recordingID)")
        if let existing = note(id: id) {
            post("Disponible en Notas de voz.")
            return existing
        }
        let ext = url.pathExtension.lowercased()
        let note = VoiceNote(id: id, name: VoiceNoteReference.cleanName(name), durationMs: durationMs.rounded(),
                             sourcesLabel: sourcesLabel, createdAt: createdAt,
                             mimeType: VoiceFormat.importTypes[ext] ?? "audio/mp4")
        do {
            let saved = try await save(note, audioFrom: url, move: false)
            post("Disponible en Notas de voz.")
            return saved
        } catch {
            post("No se pudo guardar este archivo. Revisa el espacio disponible y vuelve a intentarlo.", isError: true)
            return nil
        }
    }

    // MARK: Transcribir

    /// «Transcribir»: en el dispositivo, guardada con la nota.
    func transcribe(_ noteID: String) async {
        guard transcriptions[noteID] == nil || transcriptions[noteID] != .running else { return }
        transcriptions[noteID] = .running
        do {
            guard let url = try await audioURL(for: noteID) else { throw VoiceTranscriptionError.failed }
            let text = try await VoiceTranscriber.transcribe(url) { [weak self] stage in
                Task { @MainActor in
                    guard let self, self.transcriptions[noteID] != nil else { return }
                    self.transcriptions[noteID] = stage == .preparingModel ? .preparingModel : .running
                }
            }
            transcriptions[noteID] = nil
            if var note = note(id: noteID) {
                note.transcript = text
                try await update(note)
            }
        } catch {
            transcriptions[noteID] = .failed((error as? LocalizedError)?.errorDescription ?? VoiceTranscriptionError.failed.errorDescription ?? "")
        }
    }

    /// Tras guardar una grabación: transcribe sin preguntar si el sistema lo
    /// permite sin pedir permisos (SpeechAnalyzer en el dispositivo).
    func transcribeInBackground(_ note: VoiceNote) {
        guard VoiceTranscriber.canTranscribeSilently else { return }
        Task { await transcribe(note.id) }
    }

    // MARK: Ajustes de sonido

    func saveSettings(_ value: VoiceSoundSettings) {
        settings = value
        if let userID { VoiceSoundSettingsStore.save(value, userID: userID) }
    }

    // MARK: Recuperar

    /// Rescata las grabaciones que quedaron a medias (la app se cerró o se
    /// quedó sin batería): «Nota de voz (recuperada)».
    func recoverInterrupted(userID: String) async {
        guard !recovering, !recoveredUsers.contains(userID) else { return }
        recovering = true
        defer { recovering = false }
        guard let folder = try? await storage.workDirectory(userID: userID) else { return }
        let manager = FileManager.default
        let markers = ((try? manager.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? [])
            .filter { $0.pathExtension == "json" }
        var failed = false
        for marker in markers {
            let id = marker.deletingPathExtension().lastPathComponent
            if id == recorder.activeTakeID { continue }
            let caf = folder.appending(path: "\(id).caf")
            let leftover = folder.appending(path: "\(id).m4a")
            guard let data = try? Data(contentsOf: marker),
                  let meta = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  (meta["sessionId"] as? String ?? "personal-audio") == "personal-audio" else { continue }
            let info = try? CAFStreamWriter.info(of: caf)
            guard let info, info.frames > 0 else {
                try? manager.removeItem(at: marker)
                try? manager.removeItem(at: caf)
                try? manager.removeItem(at: leftover)
                continue
            }
            do {
                let durationMs = try await VoiceAudioIO.encodeRecording(caf, to: leftover, bitRate: settings.audioBitsPerSecond)
                let started = (meta["startedAt"] as? Double).map { Date(timeIntervalSince1970: $0 / 1000) } ?? .now
                let title = (meta["blockTitle"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "Grabación"
                let note = VoiceNote(id: VoiceReferenceID.valid(id), name: VoiceNoteReference.cleanName("\(title) (recuperada)"),
                                     durationMs: durationMs.rounded(), sourcesLabel: meta["sourcesLabel"] as? String ?? "Micrófono",
                                     createdAt: started, mimeType: "audio/mp4", recovered: true)
                _ = try await storage.save(note, audioFrom: leftover, move: true, userID: userID)
                try? manager.removeItem(at: marker)
                try? manager.removeItem(at: caf)
            } catch {
                failed = true
            }
        }
        recoveredUsers.insert(userID)
        if failed { post("No pudimos recuperar las grabaciones interrumpidas.", isError: true) }
    }

    // MARK: Órdenes externas

    private func handle(_ command: VoiceRecordingCommands.Command) {
        guard userID != nil else {
            // Sin sesión todavía: se guarda para cuando entre la cuenta.
            if command == .start { VoiceRecordingCommands.shared.enqueue(.start) }
            return
        }
        recorder.perform(command)
    }

    // MARK: Hojas y accesorios

    /// Lugares que pueden mostrar avisos; solo el último en aparecer los muestra
    /// (así una hoja abierta no los deja ocultos debajo ni salen repetidos).
    private(set) var noticeHosts: [UUID] = []
    func registerNoticeHost(_ id: UUID) {
        noticeHosts.removeAll { $0 == id }
        noticeHosts.append(id)
    }
    func unregisterNoticeHost(_ id: UUID) { noticeHosts.removeAll { $0 == id } }

    func registerHost() { hostCount += 1 }
    func unregisterHost() { hostCount = max(0, hostCount - 1) }
    func registerAccessory() { accessoryCount += 1 }
    func unregisterAccessory() { accessoryCount = max(0, accessoryCount - 1) }
}

/// Ids heredados que no cumplen el formato reciben uno nuevo.
enum VoiceReferenceID {
    static func valid(_ id: String) -> String {
        VoiceNoteReference.isValidID(id) ? id : VoiceNote.newID()
    }
}

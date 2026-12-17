import AVFoundation
import Foundation
import Observation
import UIKit

/// Grabación de una nota de voz personal, de principio a fin: abrir el
/// micrófono con el medidor, grabar (con pausa), detener, revisar y guardar o
/// descartar. Es el PersonalRecorder de la web; hay uno solo por app (vive en
/// `VoiceLibrary`), así que no puede haber dos grabaciones a la vez.
@Observable
final class VoiceRecorder {
    enum Stage: Equatable {
        case idle
        /// Abriendo el micrófono («Preparando…»).
        case preparing
        /// Micrófono abierto con medidor, listo para «Empezar a grabar».
        case ready
        case recording
        case paused
        /// Cerrando el archivo («Finalizando…»).
        case finishing
        /// «Revisar grabación».
        case review
    }

    /// Quién muestra la grabadora: la hoja global (`voiceRecorderHost`) o una
    /// pantalla que la lleva dentro (el selector de notas de un documento).
    enum Presentation: Equatable {
        case host
        case embedded
    }

    /// Toma terminada, a la espera de guardarse.
    struct Review: Equatable {
        let id: String
        let url: URL
        let durationMs: Double
        let sourcesLabel: String
        let createdAt: Date
    }

    private(set) var stage: Stage = .idle
    private(set) var presentation: Presentation = .host
    /// La hoja de la grabadora está a la vista (solo con `.host`).
    var isSheetPresented = false
    private(set) var review: Review?
    /// Nombre en «Revisar grabación» (máx. 120).
    var reviewName = "" {
        didSet { if reviewName.count > 120 { reviewName = String(reviewName.prefix(120)) } }
    }
    /// Error que impide grabar (permiso, micrófono ocupado…).
    private(set) var problem: VoiceCaptureError?
    /// Antes del aviso del sistema: la grabadora explica para qué es el
    /// micrófono y la persona decide cuándo pedirlo («Continuar»).
    private(set) var needsMicrophoneConsent = false
    /// Aviso durante la grabación o en la revisión.
    private(set) var message: String?
    private(set) var isSaving = false
    /// Al guardar se inserta en un documento («Guardar e insertar»).
    var insertsAfterSave: Bool { afterSave != nil }

    let engine = AudioRecorderEngine()

    @ObservationIgnored private unowned let library: VoiceLibrary
    @ObservationIgnored private var afterSave: ((VoiceNoteReference) -> Void)?
    @ObservationIgnored private var take: (id: String, startedAt: Date, caf: URL, marker: URL)?
    @ObservationIgnored private let activity = RecordingActivityController()
    @ObservationIgnored private var interrupted = false
    @ObservationIgnored private var startsAfterConsent = false

    init(library: VoiceLibrary) {
        self.library = library
        engine.onEvent = { [weak self] event in self?.handle(event) }
    }

    /// Hay una grabación abierta (de preparar a revisar).
    var isBusy: Bool { stage != .idle }
    /// El micrófono está grabando o en pausa (para el dock y el accesorio).
    var isCapturing: Bool { stage == .recording || stage == .paused || stage == .finishing }

    static let defaultName = "Nota de voz"

    // MARK: Abrir

    /// Empieza el flujo. Si ya hay una grabación, avisa como la web y devuelve false.
    @discardableResult
    func begin(presentation: Presentation = .host, autoStart: Bool = false, afterSave: ((VoiceNoteReference) -> Void)? = nil) -> Bool {
        guard library.userID != nil else { return false }
        if isBusy {
            if stage == .review || stage == .ready {
                // Una revisión pendiente o un micrófono preparado: se vuelve a mostrar.
                show(presentation)
                return stage == .ready
            }
            library.post("Termina la grabación en curso para crear otra nota.", style: .warning)
            if self.presentation == .host { isSheetPresented = true }
            return false
        }
        self.afterSave = afterSave
        problem = nil
        message = nil
        show(presentation)
        // Primera vez: primero se explica por qué, después el aviso del sistema.
        if AVAudioApplication.shared.recordPermission == .undetermined {
            needsMicrophoneConsent = true
            startsAfterConsent = autoStart
            return true
        }
        Task { await prepare(thenStart: autoStart) }
        return true
    }

    private func show(_ presentation: Presentation) {
        self.presentation = presentation
        isSheetPresented = presentation == .host
    }

    /// «Preparar audio»: permiso, sesión y medidor.
    func prepare(thenStart: Bool = false) async {
        guard stage == .idle || problem != nil else { return }
        needsMicrophoneConsent = false
        problem = nil
        stage = .preparing
        do {
            try await engine.open(settings: library.settings)
            stage = .ready
            if thenStart { await start() }
        } catch {
            stage = .idle
            problem = (error as? VoiceCaptureError) ?? .failed
        }
    }

    /// «Continuar» en la explicación del micrófono: ahora sí, el aviso del sistema.
    func grantMicrophoneConsent() async {
        let autoStart = startsAfterConsent
        startsAfterConsent = false
        await prepare(thenStart: autoStart)
    }

    // MARK: Grabar

    /// «Empezar a grabar».
    func start() async {
        guard stage == .ready, let userID = library.userID else { return }
        do {
            let folder = try await library.workDirectory(userID: userID)
            let id = VoiceNote.newID()
            let caf = folder.appending(path: "\(id).caf")
            let marker = folder.appending(path: "\(id).json")
            let startedAt = Date()
            // Marcador de grabación en curso (el store `inprogress` de la web).
            let meta: [String: Any] = [
                "id": id, "sessionId": "personal-audio", "blockTitle": Self.defaultName,
                "startedAt": (startedAt.timeIntervalSince1970 * 1000).rounded(),
                "sourcesLabel": engine.inputName, "mimeType": "audio/x-caf",
            ]
            let data = try JSONSerialization.data(withJSONObject: meta)
            try data.write(to: marker, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            try engine.startRecording(to: caf)
            take = (id, startedAt, caf, marker)
            interrupted = false
            message = nil
            stage = .recording
            activity.start(noteID: id, name: Self.defaultName, sourcesLabel: engine.inputName, elapsed: 0)
        } catch {
            problem = .failed
            engine.close()
            stage = .idle
        }
    }

    func togglePause() {
        switch stage {
        case .recording:
            engine.pause()
            stage = .paused
            activity.update(isPaused: true, elapsed: engine.elapsed)
        case .paused:
            do {
                try engine.resume()
                stage = .recording
                message = nil
                activity.update(isPaused: false, elapsed: engine.elapsed)
            } catch {
                message = VoiceCaptureError.busy.errorDescription
            }
        default:
            break
        }
    }

    /// «Detener»: cierra el archivo, lo pasa a M4A y abre «Revisar grabación».
    func stop() async {
        guard stage == .recording || stage == .paused, let take else { return }
        stage = .finishing
        activity.end()
        let source = engine.inputName
        let recorded = engine.finish()
        guard let recorded, recorded.frames > 0 else {
            cleanUp(take)
            self.take = nil
            stage = .idle
            isSheetPresented = false
            library.post("No se recibió audio. Prepara las fuentes y vuelve a intentarlo.", isError: true)
            return
        }
        let m4a = take.caf.deletingPathExtension().appendingPathExtension("m4a")
        do {
            let durationMs = try await VoiceAudioIO.encodeRecording(recorded.url, to: m4a, bitRate: library.settings.audioBitsPerSecond)
            review = Review(id: take.id, url: m4a, durationMs: durationMs, sourcesLabel: source, createdAt: take.startedAt)
        } catch {
            // Si no se pudo convertir, se revisa el CAF tal cual (se puede compartir igual).
            review = Review(id: take.id, url: recorded.url, durationMs: recorded.durationMs, sourcesLabel: source, createdAt: take.startedAt)
        }
        reviewName = Self.defaultName
        if recorded.storageFailed {
            message = "El almacenamiento local está fallando. Descarga el audio antes de cerrar."
        } else if interrupted {
            message = "La grabación se interrumpió. Puedes guardar lo que se grabó."
        } else {
            message = nil
        }
        stage = .review
        if presentation == .host { isSheetPresented = true }
    }

    // MARK: Revisar

    /// «Guardar grabación» o «Guardar e insertar».
    @discardableResult
    func save() async -> VoiceNote? {
        guard stage == .review, let review, let take, !isSaving else { return nil }
        isSaving = true
        defer { isSaving = false }
        let name = VoiceReference.cleanOrDefault(reviewName, fallback: Self.defaultName)
        let isCAF = review.url.pathExtension.lowercased() == "caf"
        let note = VoiceNote(
            id: review.id, name: name, durationMs: review.durationMs.rounded(), sourcesLabel: review.sourcesLabel,
            createdAt: review.createdAt, mimeType: isCAF ? "audio/x-caf" : "audio/mp4"
        )
        do {
            library.player.stopIfCurrent(review.id)
            let saved = try await library.save(note, audioFrom: review.url, move: true)
            cleanUp(take)
            let insert = afterSave
            reset()
            if let insert {
                insert(VoiceNoteReference(saved))
            } else {
                library.post("Grabación guardada en este dispositivo.")
                library.focus(saved.id)
            }
            library.transcribeInBackground(saved)
            return saved
        } catch {
            message = "No pudimos completar la acción. Puedes descargar el audio antes de cerrar."
            return nil
        }
    }

    /// «Descartar».
    func discard() {
        if let review {
            library.player.stopIfCurrent(review.id)
            try? FileManager.default.removeItem(at: review.url)
        }
        if let take { cleanUp(take) }
        reset()
    }

    /// Cierra sin grabar (micrófono preparado o error). Una grabación en curso sigue.
    func dismiss() {
        switch stage {
        case .idle, .preparing, .ready:
            engine.close()
            reset()
        default:
            isSheetPresented = false
            // Si el selector que la mostraba se cierra, la hoja global la retoma.
            presentation = .host
        }
    }

    /// Al cerrar sesión: se detiene sin borrar. El CAF queda para recuperarse
    /// la próxima vez que entre esa cuenta.
    func abandon() {
        activity.end()
        if engine.isActive { _ = engine.finish() }
        if let review { try? FileManager.default.removeItem(at: review.url) }
        take = nil
        reset()
    }

    /// Id de la toma en curso (para no recuperarla como interrumpida).
    var activeTakeID: String? { take?.id }

    private func reset() {
        review = nil
        take = nil
        afterSave = nil
        stage = .idle
        problem = nil
        needsMicrophoneConsent = false
        startsAfterConsent = false
        message = nil
        reviewName = ""
        isSheetPresented = false
        presentation = .host
    }

    private func cleanUp(_ take: (id: String, startedAt: Date, caf: URL, marker: URL)) {
        let manager = FileManager.default
        try? manager.removeItem(at: take.caf)
        try? manager.removeItem(at: take.marker)
        try? manager.removeItem(at: take.caf.deletingPathExtension().appendingPathExtension("m4a"))
    }

    // MARK: Avisos

    private func handle(_ event: AudioRecorderEngine.Event) {
        switch event {
        case .interrupted:
            interrupted = true
            stage = .paused
            activity.update(isPaused: true, elapsed: engine.elapsed)
            message = "La grabación se pausó por una llamada u otra app. Puedes reanudarla."
        case .interruptionEnded:
            message = "Puedes reanudar la grabación."
        case .inputLost(let name):
            message = "Se desconectó \(name). Seguimos con \(engine.inputName)."
        }
    }

    /// Órdenes de Siri, el Centro de control o la actividad en vivo.
    func perform(_ command: VoiceRecordingCommands.Command) {
        switch command {
        case .start:
            switch stage {
            case .idle: begin(presentation: .host, autoStart: true)
            case .ready: Task { await start() }
            default: isSheetPresented = presentation == .host
            }
        case .togglePause:
            togglePause()
        case .stop:
            Task { await stop() }
        }
    }
}

/// Nombre final de una nota: el escrito (sin espacios sobrantes) o el por defecto.
enum VoiceReference {
    static func cleanOrDefault(_ value: String, fallback: String) -> String {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? fallback : String(trimmed.prefix(120))
    }
}

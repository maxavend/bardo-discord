import Foundation
import Observation
import SwiftUI

/// Dirige la reunión en vivo desde este iPhone, como los handlers de
/// PlannerModule.jsx: iniciar, avanzar, saltar, pausar, sumar tiempo, terminar,
/// reabrir, anotar acuerdos y grabar por tema. Cada cambio reemplaza el estado
/// en vivo completo (POST /live) con la hora marcada, así gana el más nuevo y
/// nunca pisa uno posterior. El reloj sale de las marcas de tiempo, no de un
/// contador: sobrevive a la pantalla bloqueada y a otros dispositivos.
@MainActor
@Observable
final class MeetingLiveController {
    /// «¿Terminar la reunión?» con el modo que la terminaría.
    struct FinishRequest: Identifiable {
        let id = UUID()
        var mode: SessionRunner.FinishMode
        var message: String
    }

    @ObservationIgnored unowned let session: MeetingSession
    let recorder = MeetingRecorder()

    /// Confirmación de terminar a la vista.
    var finishRequest: FinishRequest?
    /// Grabación recién guardada: para nombrarla o descartarla.
    var savedRecording: MeetingRecording?
    /// Error del micrófono (con «Abrir Ajustes» si falta el permiso).
    var microphoneError: VoiceCaptureError?
    /// Explicación de los avisos del bloque antes del permiso del sistema.
    var explainsAlertsPermission = false
    /// Para hápticos: cambian en cada bloque nuevo, aviso de 5 min y paso de tema.
    private(set) var blockChangeTick = 0
    private(set) var warningTick = 0
    private(set) var stepTick = 0

    /// «#diseño · Estudio Norte» para la actividad en vivo.
    @ObservationIgnored var channelLabel = ""
    @ObservationIgnored var soundSettings = VoiceSoundSettings()
    /// Enlace que abre la reunión desde un aviso.
    @ObservationIgnored var openURL: URL?

    @ObservationIgnored private lazy var activity = MeetingLiveActivity(meetingID: session.id)
    @ObservationIgnored private var warnedBlocks: Set<String> = []
    @ObservationIgnored private var expiredBlocks: Set<String> = []
    @ObservationIgnored private var ticker: Task<Void, Never>?
    @ObservationIgnored private var lastStepAt: Date = .distantPast
    /// La reunión y la grabación se pausaron juntas (al reanudar, vuelven juntas).
    @ObservationIgnored private var pausedRecordingWithMeeting = false
    @ObservationIgnored private var recovered = false

    init(session: MeetingSession) {
        self.session = session
        recorder.onEvent = { [weak self] event in self?.handleRecorder(event) }
    }

    // MARK: Estado

    /// La agenda con los tiempos calculados (un bloque sin duración cuenta 30 min).
    var meeting: Meeting? { session.meeting.map(TimeEngine.computePlannerTimes) }
    var live: MeetingLiveState? { session.live }
    private var now: Double { PlannerClock.nowMs }

    /// Puede dirigir la reunión (no archivada y con permiso).
    var canControl: Bool {
        guard let stored = session.meeting else { return false }
        return session.loaded && !stored.isArchived && session.liveReadOnlyMessage == nil
    }

    var isRunning: Bool { live?.status == SessionRunner.Status.running }
    var isPaused: Bool { live?.status == SessionRunner.Status.paused }
    var isActive: Bool { isRunning || isPaused }
    var isFinished: Bool { [SessionRunner.Status.completed, SessionRunner.Status.interrupted].contains(live?.status ?? "") }

    /// Aún no empieza: se puede iniciar.
    var canStart: Bool {
        guard canControl, session.meeting?.isClosed != true else { return false }
        guard let status = live?.status else { return true }
        return status == SessionRunner.Status.idle
    }

    func isLeftOpen(now date: Date = .now) -> Bool {
        guard let meeting, let live, isActive else { return false }
        return MeetingLiveRules.isLeftOpen(meeting, live, now: PlannerClock.ms(date))
    }

    /// «¿Grabar este tema?»: en curso, sin grabar y sin haberlo descartado.
    var showsRecordingPrompt: Bool {
        guard canControl, isRunning, !recorder.isActive, let meeting, let live,
              let block = SessionRunner.activeBlock(meeting, live), !TimeEngine.isBreakBlock(block),
              let key = SessionRunner.recordingContextKey(live) else { return false }
        return live.recordingPromptsDismissed[key] != true && !isLeftOpen()
    }

    /// Nombre del tema que se está grabando.
    var recordingName: String? { recorder.book?.defaultName }

    // MARK: Preparar

    /// Al abrir la reunión: datos para la actividad, avisos y grabaciones a medias.
    func configure(channelLabel: String, settings: VoiceSoundSettings, openURL: URL?) {
        self.channelLabel = channelLabel
        self.soundSettings = settings
        self.openURL = openURL
        if isActive { startTicker() }
        guard !recovered, session.loaded, live != nil else { return }
        recovered = true
        Task { await recoverInterruptedRecordings() }
    }

    var folder: URL { MeetingRecorder.folder(scope: session.storageScope, meetingID: session.id) }

    func localAudio(_ recording: MeetingRecording) -> URL? {
        MeetingRecorder.audioURL(recordingID: recording.id, in: folder)
    }

    // MARK: Iniciar y avanzar

    func start() {
        guard canControl, let meeting else { return }
        guard !(meeting.blocks ?? []).isEmpty else {
            session.notify("Agrega al menos un bloque antes de iniciar la reunión.", style: .warning)
            return
        }
        var state = SessionRunner.createLiveSession(meeting, now: now)
        // Lo que ya había en el estado (acuerdos o grabaciones de un ensayo) no se pierde.
        if let previous = live {
            if state.decisions?.isEmpty != false, let decisions = previous.decisions, !decisions.isEmpty { state.decisions = decisions }
            if state.recordings?.isEmpty != false, let recordings = previous.recordings, !recordings.isEmpty { state.recordings = recordings }
        }
        warnedBlocks = []
        expiredBlocks = []
        commit(state, drive: true)
        session.notify("Reunión iniciada", style: .success, systemImage: "play.circle.fill")
        Task {
            if await MeetingBlockAlerts.shouldExplainPermission() {
                self.explainsAlertsPermission = true
            } else {
                self.refreshAlerts()
            }
        }
    }

    /// Acción principal: «Siguiente tema», «Siguiente bloque» o «Terminar reunión».
    func primary() {
        guard canControl, let meeting, let live, isActive, debounceStep() else { return }
        if isPaused {
            resume()
            return
        }
        if SessionAssistant.primaryAction(meeting, live).key == .finish {
            requestFinish(.advance)
            return
        }
        step(.advance)
    }

    func skipPoint() {
        guard debounceStep() else { return }
        step(.skipPoint)
    }

    func skipBlock() {
        guard debounceStep() else { return }
        step(.skipBlock)
    }

    /// Un doble toque nunca avanza dos temas.
    private func debounceStep() -> Bool {
        let date = Date.now
        guard date.timeIntervalSince(lastStepAt) > 0.45 else { return false }
        lastStepAt = date
        return true
    }

    private func step(_ mode: SessionRunner.FinishMode) {
        guard canControl, let meeting, let live, isActive else { return }
        let next: MeetingLiveState
        switch mode {
        case .advance: next = SessionRunner.advance(meeting, live, now: now)
        case .skipPoint: next = SessionRunner.skipPoint(meeting, live, now: now)
        case .skipBlock: next = SessionRunner.skipBlock(meeting, live, now: now)
        case .finish:
            requestFinish(.finish)
            return
        }
        // Lo que terminaría la reunión se confirma primero.
        if next.status == SessionRunner.Status.completed {
            requestFinish(mode)
            return
        }
        commit(next, drive: true)
        stepTick += 1
        switch mode {
        case .skipPoint: session.notify("Tema saltado")
        case .skipBlock: session.notify("Bloque saltado")
        default:
            if next.liveActiveBlockId != live.liveActiveBlockId, let block = SessionRunner.activeBlock(meeting, next) {
                session.notify("Siguiente bloque: \(block.displayTitle)")
            } else if let point = SessionRunner.activePoint(meeting, next) {
                session.notify("Siguiente tema: \(point.displayTitle)")
            }
        }
    }

    // MARK: Pausa

    func togglePause() {
        isPaused ? resume() : pause()
    }

    func pause() {
        guard canControl, let live, isRunning else { return }
        let together = recorder.isActive && !recorder.isPaused
        if together { recorder.pause(now: now) }
        pausedRecordingWithMeeting = together
        commit(SessionRunner.pause(live, now: now), drive: true)
        session.notify(together ? "Reunión y grabación en pausa" : "Reunión en pausa")
    }

    func resume() {
        guard canControl, let live, isPaused else { return }
        var together = false
        if pausedRecordingWithMeeting, recorder.isActive, recorder.isPaused {
            together = (try? recorder.resume(now: now)) != nil
        }
        pausedRecordingWithMeeting = false
        commit(SessionRunner.resume(live, now: now), drive: true)
        session.notify(together ? "Reunión y grabación reanudadas" : "Reunión reanudada")
    }

    // MARK: Tiempo del bloque

    func extendBlock() {
        guard canControl, let live, isActive, let blockID = live.liveActiveBlockId else { return }
        warnedBlocks.remove(blockID)
        expiredBlocks.remove(blockID)
        commit(SessionRunner.extendBlock(live, blockID: blockID), drive: true)
        session.notify("Se sumaron 5 min a este bloque")
    }

    func removeTimeLimit() {
        guard canControl, let live, isActive, let blockID = live.liveActiveBlockId else { return }
        commit(SessionRunner.setUnlimited(live, blockID: blockID), drive: true)
        session.notify("Este bloque ya no tiene límite de tiempo")
    }

    var activeBlockIsUnlimited: Bool {
        guard let live, let blockID = live.liveActiveBlockId else { return false }
        return live.blockExtensions[blockID]?.isUnlimited == true
    }

    /// Marca un tema como tratado o lo devuelve a pendiente (solo en curso).
    func togglePoint(_ pointID: String) {
        guard canControl, let live, isActive else { return }
        let current = SessionRunner.pointStatus(live, pointID)
        let next = current == SessionRunner.PointStatus.done ? SessionRunner.PointStatus.pending : SessionRunner.PointStatus.done
        commit(SessionRunner.setPointStatus(live, pointID: pointID, status: next), drive: false)
        stepTick += 1
    }

    // MARK: Terminar

    func requestFinish(_ mode: SessionRunner.FinishMode = .finish) {
        guard canControl, let meeting, let live, isActive else { return }
        finishRequest = FinishRequest(mode: mode, message: MeetingLiveRules.finishMessage(
            meeting, live, mode: mode, now: now, activeRecordingName: recorder.isActive ? recordingName : nil))
    }

    func finish(_ mode: SessionRunner.FinishMode) {
        finishRequest = nil
        guard canControl, let meeting, let live, isActive else { return }
        let finished = SessionRunner.finish(mode, meeting, live, now: now)
        let pending = recorder.stop(now: now)
        pausedRecordingWithMeeting = false
        commit(finished, drive: true)
        if let pending {
            session.notify("Reunión terminada. Se guardó la grabación «\(pending.book.defaultName)».")
            Task { await self.store(pending) }
        } else {
            session.notify("Reunión terminada. Este es el resumen.")
        }
    }

    func reopen() {
        guard canControl, let meeting, let live, live.status == SessionRunner.Status.completed,
              !(meeting.blocks ?? []).isEmpty else { return }
        warnedBlocks = []
        expiredBlocks = []
        commit(SessionRunner.reopen(meeting, live, now: now), drive: true)
        session.notify("Reunión reabierta. El tiempo que estuvo cerrada no se cuenta.")
    }

    func resumeInterrupted() {
        guard canControl, let live, live.status == SessionRunner.Status.interrupted else { return }
        commit(SessionRunner.resumeInterrupted(live, now: now), drive: true)
        session.notify("Reunión reanudada")
    }

    // MARK: Acuerdos

    /// Anota un acuerdo en el bloque (y su tema, si es el que está en curso),
    /// en la agenda y en el estado en vivo, como handleCaptureDecision.
    func captureAgreement(_ content: String, owner: DiscordMember?, blockID: String) {
        let text = content.trimmingCharacters(in: .whitespacesAndNewlines)
        guard canControl, !text.isEmpty, let meeting,
              let block = meeting.blocks?.first(where: { $0.id == blockID }) else { return }
        let state = live
        let isLiveBlock = state?.liveActiveBlockId == blockID
        let ownerName = owner.map { name in
            let display = plannerNonEmpty(name.globalName) ?? plannerNonEmpty(name.username) ?? name.displayName
            return display.hasPrefix("@") ? String(display.dropFirst()) : display
        }
        let ownerID = owner.flatMap { $0.id.allSatisfy(\.isNumber) && !$0.id.isEmpty ? $0.id : nil }
        var decision = MeetingDecision(id: "d-\(Int64(now))", content: text, owner: ownerName, ownerId: ownerID,
                                       blockId: blockID, pointId: isLiveBlock ? state?.liveActivePointId : nil)
        decision.sessionId = SessionRunner.orNull(state?.sessionId) ?? session.id
        decision.timestamp = now.rounded()
        session.updateBlock(blockID) { $0.decisions = ($0.decisions ?? []) + [decision] }
        if let state {
            commit(SessionRunner.addDecision(state, decision), drive: false)
        }
        stepTick += 1
        session.notify("Acuerdo agregado a «\(block.displayTitle)»")
    }

    /// Marca acuerdos como decididos (Tarea, MD o Descartar) en la agenda y en vivo.
    func applyTriage(_ triage: [String: String]) {
        guard !triage.isEmpty, let stored = session.meeting else { return }
        let marked = AgreementTriage.mark(stored, triage)
        if marked.blocks != stored.blocks { session.update { $0 = marked } }
        if let state = live, let next = AgreementTriage.mark(state, triage) {
            commit(next, drive: false)
        }
    }

    // MARK: Grabación

    func dismissRecordingPrompt() {
        guard let live else { return }
        commit(SessionRunner.dismissRecordingPrompt(live), drive: false)
    }

    func startRecording() async {
        guard canControl, isActive, !recorder.isActive, let meeting, let live,
              let context = MeetingRecordingBook.context(meeting, live) else { return }
        do {
            try await recorder.start(context: context, folder: folder, settings: soundSettings, now: now, paused: isPaused)
            session.notify("Grabación iniciada: \(recordingName ?? "Grabación")")
            refreshActivity()
        } catch let error as VoiceCaptureError {
            microphoneError = error
        } catch {
            microphoneError = .failed
        }
    }

    func toggleRecordingPause() {
        guard recorder.isActive else { return }
        if recorder.isPaused {
            do { try recorder.resume(now: now) } catch { microphoneError = .busy }
        } else {
            recorder.pause(now: now)
        }
        pausedRecordingWithMeeting = false
        refreshActivity()
    }

    /// «Detener y guardar»: se guarda ya y se ofrece nombrarla o descartarla.
    func stopRecording() {
        guard let pending = recorder.stop(now: now) else { return }
        refreshActivity()
        Task {
            let saved = await self.store(pending)
            session.notify("Se guardó la grabación «\(saved.displayName)» (\(SessionAssistant.formatMsToClock(saved.durationMs ?? 0))).")
            savedRecording = saved
        }
    }

    /// Guarda la grabación en el estado en vivo (reemplaza la del mismo id).
    @discardableResult
    private func store(_ pending: MeetingRecorder.PendingTake) async -> MeetingRecording {
        let recording = await recorder.finalize(pending)
        if let current = session.live {
            commit(SessionRunner.saveFinalizedRecording(current, recording), drive: false)
        }
        return recording
    }

    func renameRecording(_ id: String, to name: String, saving: Bool = false) {
        let clean = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let live, !clean.isEmpty else { return }
        if live.recordings?.first(where: { $0.id == id })?.name != clean {
            commit(SessionRunner.renameRecording(live, id: id, name: String(clean.prefix(120))), drive: false)
        }
        session.notify(saving ? "Grabación guardada en la reunión" : "Grabación renombrada")
    }

    func discardRecording(_ id: String) {
        guard let live else { return }
        _ = MeetingRecorder.deleteAudio(recordingID: id, in: folder)
        commit(SessionRunner.deleteRecording(live, id: id), drive: false)
        session.notify("Grabación descartada")
    }

    func deleteRecording(_ id: String) {
        guard canControl, let live else { return }
        VoicePlayerGuard.stop(id)
        let removed = MeetingRecorder.deleteAudio(recordingID: id, in: folder)
        commit(SessionRunner.deleteRecording(live, id: id), drive: false)
        session.notify(removed ? "Grabación eliminada"
                       : "Se quitó la grabación de la reunión, pero su audio no se pudo eliminar de este dispositivo.")
    }

    /// Grabaciones que quedaron a medias (la app se cerró grabando).
    private func recoverInterruptedRecordings() async {
        let pendings = recorder.interruptedTakes(in: folder)
        for pending in pendings {
            let recording = await store(pending)
            session.notify("Se recuperó la grabación interrumpida «\(recording.displayName)».")
        }
    }

    private func handleRecorder(_ event: AudioRecorderEngine.Event) {
        switch event {
        case .interrupted:
            session.notify("La grabación se pausó por una llamada o por otra app.")
            if let book = recorder.book, !book.isPaused { recorder.pause(now: now) }
        case .interruptionEnded:
            session.notify("Puedes reanudar la grabación cuando quieras.")
        case .inputLost(let name):
            session.notify("Se desconectó \(name). La grabación está en pausa.")
            recorder.pause(now: now)
        }
        refreshActivity()
    }

    // MARK: Cambios del estado

    /// `drive`: esta persona dirige la reunión desde aquí (actividad en vivo y avisos).
    private func commit(_ state: MeetingLiveState, drive: Bool) {
        if drive, [SessionRunner.Status.running, SessionRunner.Status.paused].contains(state.status ?? "") {
            startActivity(for: state)
        }
        session.commitLive(state)
    }

    /// Lo llama la sesión con cada estado nuevo (propio o de otro dispositivo).
    func liveDidChange(from previous: MeetingLiveState?, remote: Bool) {
        guard let meeting, let live else { return }
        if previous?.liveActiveBlockId != live.liveActiveBlockId, live.isActive, previous != nil {
            blockChangeTick += 1
            if let block = SessionRunner.activeBlock(meeting, live) {
                AccessibilityNotification.Announcement("Bloque: \(block.displayTitle)").post()
            }
        }
        if remote, recorder.isActive {
            if !live.isActive {
                if let pending = recorder.stop(now: now) { Task { await self.store(pending) } }
            } else if SessionRunner.recordingContextKey(previous ?? live) != SessionRunner.recordingContextKey(live) {
                rollRecording(meeting, live)
            }
        } else if !remote, recorder.isActive, live.isActive,
                  previous.flatMap(SessionRunner.recordingContextKey) != SessionRunner.recordingContextKey(live) {
            rollRecording(meeting, live)
        }
        if live.isActive {
            startTicker()
        } else {
            ticker?.cancel()
            ticker = nil
        }
        refreshActivity()
        refreshAlerts()
    }

    /// Un audio por tema: la grabación sigue en el tema nuevo.
    private func rollRecording(_ meeting: Meeting, _ live: MeetingLiveState) {
        guard let context = MeetingRecordingBook.context(meeting, live), let previousName = recordingName,
              let pending = recorder.rollOver(to: context, now: now) else { return }
        let nextName = recordingName ?? context.blockTitle ?? "Grabación"
        session.notify("Se guardó «\(previousName)». La grabación sigue en «\(nextName)».")
        Task { await self.store(pending) }
    }

    // MARK: Reloj, avisos y actividad

    /// Revisa cada segundo el aviso de 5 minutos y el fin del bloque.
    private func startTicker() {
        guard ticker == nil else { return }
        ticker = Task { [weak self] in
            while !Task.isCancelled {
                self?.tick()
                try? await Task.sleep(for: .seconds(1))
            }
        }
    }

    private func tick() {
        guard let meeting, let live, isRunning, let block = SessionRunner.activeBlock(meeting, live),
              live.blockExtensions[block.id]?.isUnlimited != true else { return }
        let remaining = SessionRunner.remainingActiveBlockMs(block, live, now: now)
        let planned = SessionRunner.blockPlannedMs(block, live)
        if remaining > 0, remaining <= 5 * 60_000, planned > 5 * 60_000, !warnedBlocks.contains(block.id) {
            warnedBlocks.insert(block.id)
            warningTick += 1
            session.notify(SessionAssistant.fiveMinuteWarningText(block), seconds: 6)
        }
        if remaining <= 0, !expiredBlocks.contains(block.id) {
            expiredBlocks.insert(block.id)
            warnedBlocks.insert(block.id)
            warningTick += 1
            session.notify("Se acabó el tiempo de «\(block.displayTitle)».", seconds: 6)
        }
    }

    private func activityState(_ state: MeetingLiveState) -> MeetingActivityAttributes.ContentState? {
        guard let meeting else { return nil }
        let recordingSince = recorder.book.map { PlannerClock.date($0.startedAt) }
        return MeetingLiveRules.activityState(meeting, state, now: now, recordingStartedAt: recordingSince,
                                              recordingPaused: recorder.isPaused)
    }

    private func startActivity(for state: MeetingLiveState) {
        guard let meeting, let content = activityState(state) else { return }
        activity.start(title: meeting.displayTitle, channelLabel: channelLabel, state: content)
    }

    private func refreshActivity() {
        guard activity.isRunning, let live, let meeting else { return }
        if live.isActive {
            if let content = activityState(live) { activity.update(content) }
        } else {
            var final = activityState(live)
            if live.status == SessionRunner.Status.completed {
                let recap = SessionAssistant.recap(meeting, live, now: now)
                final?.summary = [
                    recap.leftOpen ? nil : "Duró \(TimeEngine.formatSpokenDuration(Double(recap.actualDurationMinutes)))",
                    AgreementTriage.plural(recap.decisions.count, "1 acuerdo", "# acuerdos"),
                ].compactMap { $0 }.joined(separator: " · ")
            }
            activity.end(final: final)
        }
    }

    /// Respuesta a la explicación de los avisos del bloque.
    func answerAlertsPermission(allow: Bool) {
        explainsAlertsPermission = false
        guard allow else {
            MeetingBlockAlerts.declinePermission()
            return
        }
        Task {
            await MeetingBlockAlerts.requestPermissionIfNeeded()
            self.refreshAlerts()
        }
    }

    /// Los avisos locales solo los programa quien dirige la reunión aquí.
    private func refreshAlerts() {
        guard let meeting, let live, live.isActive, activity.isRunning, !isLeftOpen() else {
            MeetingBlockAlerts.cancel(meetingID: session.id)
            return
        }
        MeetingBlockAlerts.schedule(MeetingLiveRules.alerts(meeting, live, now: now), meetingID: session.id, url: openURL)
    }
}

/// Detiene la reproducción de una grabación que se borra (el reproductor es
/// compartido con Notas de voz y vive en VoiceLibrary).
@MainActor
enum VoicePlayerGuard {
    static weak var player: VoicePlayer?
    static func stop(_ recordingID: String) {
        player?.stopIfCurrent("meeting-audio-\(recordingID)")
    }
}

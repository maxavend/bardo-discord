import Foundation
import Observation

/// Una reunión abierta: su agenda, su estado en vivo (lo maneja `runner`), la
/// edición con guardado continuo, «Deshacer» y el sondeo cada 4 s.
/// Port de la parte de PlannerModule.jsx que maneja la reunión abierta.
@MainActor
@Observable
final class MeetingSession {
    let id: String
    @ObservationIgnored private unowned let store: MeetingsStore

    private(set) var meeting: Meeting?
    private(set) var live: MeetingLiveState?
    /// Ya llegó la versión del servidor (o el borrador local).
    private(set) var loaded = false
    private(set) var loadError: BardoError?
    /// Error del sondeo («No pudimos actualizar la reunión…»).
    private(set) var pollError: String?
    var isEditing = false
    /// Aviso «empieza en N min» cerrado.
    var upcomingDismissed = false
    /// Publicando la agenda en el canal.
    private(set) var isSharingAgenda = false
    /// El servidor no acepta cambios en vivo de esta persona (403): se ve en solo lectura.
    private(set) var liveReadOnlyMessage: String?

    /// La reunión en vivo: controles, grabación, avisos y actividad en vivo.
    @ObservationIgnored private(set) lazy var runner = MeetingLiveController(session: self)
    /// Ya existe el controlador en vivo (para no crearlo solo por sondear).
    @ObservationIgnored private var hasRunner = false

    /// Último borrado que se puede deshacer (solo el último, solo en esta reunión).
    @ObservationIgnored private var undoRemoved: AgendaEdits.Removed?
    @ObservationIgnored private var undoLiveDecision: MeetingDecision?
    private var lastAgendaHashKey: String { "bardo.planner.agendaHash.\(store.api?.plannerStorageScope ?? "")/\(id)" }

    init(id: String, store: MeetingsStore, initial: Meeting? = nil) {
        self.id = id
        self.store = store
        if let initial {
            meeting = initial
            loaded = true
        } else {
            meeting = store.summary(id: id)
        }
    }

    var syncState: PlannerSyncState { store.sync?.state(for: id) ?? .idle }

    // MARK: Carga

    /// Lectura fresca al abrir (readForOpen): si el servidor aún no la tiene y
    /// hay un borrador local, se muestra el borrador.
    func load() async {
        guard let api = store.api else { return }
        let startedWithDraft = store.sync?.draftMeeting(id) != nil
        do {
            let row = try await api.meeting(id: id, fresh: true)
            guard row.id == id else { throw BardoError.unexpected }
            apply(row, force: true)
            loadError = nil
        } catch {
            let status = PlannerSyncRules.status(of: error)
            if status == 404, let draft = store.sync?.draftMeeting(id) {
                meeting = draft
                loaded = true
                loadError = nil
            } else if status == 404, startedWithDraft, let confirmed = store.sync?.confirmedMeeting(id) {
                // La lectura salió antes de que el alta llegara al servidor.
                apply(confirmed, force: true)
                loadError = nil
            } else {
                loadError = error.asBardoError
                // Sin acceso o ya no existe: no se muestra la copia de la lista
                // como si estuviera vigente (la web limpia la reunión abierta).
                if [401, 403, 404].contains(status) {
                    meeting = nil
                    loaded = false
                    isEditing = false
                    return
                }
            }
        }
        if let remote = try? await api.meetingLive(id: id) {
            adoptLive(remote)
        } else if live == nil, let pending = store.sync?.pendingLive(id), let meeting {
            live = PlannerSyncRules.reconcile(meeting, local: nil, remote: pending).state
        }
    }

    /// Mensaje para abrir una reunión que falló (enlace o lista).
    var loadErrorMessage: String {
        guard let loadError else { return "" }
        switch PlannerSyncRules.status(of: loadError) {
        case 404: return "Esta reunión ya no existe en este canal."
        case 403: return "Ya no tienes acceso a las reuniones de este canal."
        case 401: return "Tu sesión venció. Vuelve a entrar a Bardo."
        default: return loadError.errorDescription ?? "No se pudieron cargar las reuniones. Revisa la conexión e inténtalo de nuevo."
        }
    }

    /// Sondeo cada 4 s mientras la reunión está a la vista (la vista lo corta
    /// al salir o pasar a segundo plano).
    func pollWhileVisible() async {
        while !Task.isCancelled {
            try? await Task.sleep(for: PlannerSyncRules.remotePoll)
            guard !Task.isCancelled else { return }
            await poll()
        }
    }

    func poll() async {
        guard let api = store.api, loaded else { return }
        do {
            let row = try await api.meeting(id: id, fresh: false)
            let liveState = try await api.meetingLive(id: id)
            apply(row, force: false)
            if let liveState { adoptLive(liveState) }
            pollError = nil
        } catch {
            switch PlannerSyncRules.status(of: error) {
            case 401, 403:
                pollError = Self.accessDenied(error)
            case 404 where store.sync?.draftMeeting(id) != nil:
                pollError = nil
            default:
                pollError = "No pudimos actualizar la reunión. Volveremos a intentarlo."
            }
        }
    }

    private static func accessDenied(_ error: Error) -> String {
        PlannerSyncRules.status(of: error) == 401 ? "Tu sesión venció. Vuelve a entrar a Bardo." : "Ya no tienes acceso a las reuniones de este canal."
    }

    /// La agenda del servidor se adopta solo si es más nueva y no hay cambios locales sin enviar.
    private func apply(_ row: Meeting, force: Bool) {
        let pending = store.sync?.hasPendingEdits(id) ?? false
        if force {
            // Con cambios sin enviar, la base sigue siendo la versión sobre la
            // que se editó: si se adoptara la del servidor, el PATCH pisaría en
            // silencio lo que otra persona guardó entretanto (sin 409).
            if !pending { store.sync?.setBaseVersion(id, row.updatedAt) }
            meeting = store.sync?.materialize(row) ?? row
            loaded = true
            if !pending, let meeting { store.upsertRow(meeting) }
            return
        }
        guard PlannerSyncRules.shouldAdoptRemote(local: meeting, remote: row, hasPendingEdits: pending) else { return }
        store.sync?.setBaseVersion(id, row.updatedAt)
        meeting = row
        loaded = true
        store.upsertRow(row)
    }

    private func adoptLive(_ remote: MeetingLiveState) {
        let previous = live
        if let meeting {
            live = PlannerSyncRules.reconcile(TimeEngine.computePlannerTimes(meeting), local: live, remote: remote).state
        } else {
            live = remote
        }
        if live != previous, hasRunner || live?.isActive == true { liveRunner().liveDidChange(from: previous, remote: true) }
    }

    /// El controlador en vivo, creado la primera vez que se necesita.
    func liveRunner() -> MeetingLiveController {
        hasRunner = true
        return runner
    }

    /// Conflicto: se muestra la versión del servidor.
    func adoptRemote(_ server: Meeting) {
        store.sync?.setBaseVersion(id, server.updatedAt)
        meeting = server
        loaded = true
    }

    /// Archivar y restaurar cambian solo el estado, sin guardar la agenda.
    func markStatus(_ status: String) {
        meeting?.status = status
    }

    /// Guardado confirmado: la nueva versión base.
    func didSave(_ saved: Meeting) {
        guard var current = meeting else { return }
        current.updatedAt = saved.updatedAt
        for key in ["createdAt", "createdBy", "updatedBy", "guildId", "channelId", "hostId"] {
            if let value = saved.raw[key] { current.raw[key] = value }
        }
        // Como la web (savedHandler): la zona y el instante que resolvió el
        // servidor se adoptan solo si el horario local sigue siendo el mismo.
        // El resto (título, duración) no se toca, para no cambiar lo que la
        // persona está escribiendo.
        let sameSchedule = current.date == saved.date && current.startTime == saved.startTime
            && (current.timeZone == nil || current.timeZone == saved.timeZone)
            && (current.scheduledAt == nil || current.scheduledAt == saved.scheduledAt)
        if sameSchedule {
            for key in ["timeZone", "scheduledAt"] {
                if let value = saved.raw[key] { current.raw[key] = value }
            }
        }
        meeting = current
    }

    // MARK: Edición

    /// Aplica un cambio a la agenda y programa el guardado (1 s después).
    func update(_ change: (inout Meeting) -> Void) {
        guard var next = meeting else { return }
        change(&next)
        meeting = next
        store.upsertRow(next)
        store.sync?.schedule(next)
    }

    /// «Listo»: envía ya lo pendiente y avisa si quedó guardado.
    func finishEditing() async {
        isEditing = false
        guard let sync = store.sync else { return }
        guard sync.hasPendingEdits(id) else { return }
        sync.flush(id)
        await sync.whenIdle()
        let pending = sync.hasPendingEdits(id)
        store.show(pending
                   ? "Los cambios aún no se guardaron. Lo intentaremos de nuevo en un momento."
                   : "Cambios guardados",
                   style: pending ? .warning : .success)
    }

    func setTitle(_ title: String) { update { $0.title = title } }
    func setDescription(_ text: String) { update { $0.description = text } }
    func setHosts(_ names: [String]) { update { $0.hostName = PlannerPeople.join(names) } }
    func setParticipants(_ tags: [String]) { update { $0.mentions = PlannerPeople.joinMentions(tags) } }

    /// Fecha, hora, zona o instante: se vuelven a resolver con las reglas de
    /// cambio de hora; si no existen, se avisa y no se cambia nada.
    @discardableResult
    func setSchedule(date: String? = nil, startTime: String? = nil, timeZone: String? = nil, scheduledAt: String? = nil, fallbackZone: TimeZone) -> Bool {
        guard let meeting else { return false }
        let nextDate = date ?? meeting.date
        let nextStart = startTime ?? meeting.startTime
        let zone = timeZone ?? meeting.timeZone ?? fallbackZone.identifier
        switch MeetingTime.resolve(date: nextDate, startTime: nextStart, timeZone: zone, preferred: scheduledAt) {
        case .failure(let error):
            store.show(error.message, style: .warning)
            return false
        case .success(let resolved):
            update {
                $0.date = nextDate
                $0.startTime = nextStart
                $0.timeZone = resolved.timeZone
                $0.scheduledAt = resolved.scheduledAt
            }
            return true
        }
    }

    /// «Término»: calcula lo reservado. Un término más temprano cruza la
    /// medianoche solo si da 12 h o menos.
    @discardableResult
    func setEndTime(_ end: String) -> Bool {
        guard let meeting else { return false }
        guard let minutes = TimeEngine.durationUntil(startTime: meeting.startTime, endTime: end, meeting: meeting) else {
            store.show("El término debe ser después de la hora de inicio. Revisa si elegiste a.m. o p.m.", style: .warning)
            return false
        }
        update { $0.targetDuration = minutes }
        return true
    }

    // MARK: Bloques

    func addBlock(at index: Int? = nil) -> String {
        let id = PlannerIDs.block()
        let block = AgendaEdits.createBlock(id: id, topicID: PlannerIDs.topic())
        update { meeting in
            var blocks = meeting.blocks ?? []
            if let index, index >= 0, index <= blocks.count { blocks.insert(block, at: index) } else { blocks.append(block) }
            meeting.blocks = blocks
        }
        store.show("Bloque agregado", style: .success)
        return id
    }

    func addBreak(at index: Int? = nil) -> String {
        let id = PlannerIDs.block()
        let block = AgendaEdits.createBreak(id: id)
        update { meeting in
            var blocks = meeting.blocks ?? []
            if let index, index >= 0, index <= blocks.count { blocks.insert(block, at: index) } else { blocks.append(block) }
            meeting.blocks = blocks
        }
        store.show("Descanso agregado", style: .success)
        return id
    }

    func updateBlock(_ blockID: String, _ change: (inout MeetingBlock) -> Void) {
        update { meeting in
            meeting.blocks = (meeting.blocks ?? []).map { block in
                guard block.id == blockID else { return block }
                var next = block
                change(&next)
                return next
            }
        }
    }

    func moveBlock(_ blockID: String, by offset: Int) {
        update { $0 = AgendaEdits.moveBlock($0, blockID: blockID, by: offset) }
    }

    func moveBlocks(from source: IndexSet, to destination: Int) {
        update { meeting in
            var blocks = meeting.blocks ?? []
            blocks.move(fromOffsets: source, toOffset: destination)
            meeting.blocks = blocks
        }
    }

    func deleteBlock(_ blockID: String) {
        guard let meeting else { return }
        let result = AgendaEdits.removeBlock(meeting, blockID: blockID)
        guard let removed = result.removed else { return }
        update { $0 = result.meeting }
        offerUndo(removed)
    }

    // MARK: Temas

    func addTopic(to blockID: String) -> String {
        let id = PlannerIDs.addedTopic()
        updateBlock(blockID) { block in
            block.subpoints = (block.subpoints ?? []) + [AgendaEdits.createTopic(id: id)]
        }
        return id
    }

    func updateTopic(_ blockID: String, _ pointID: String, _ change: (inout MeetingPoint) -> Void) {
        updateBlock(blockID) { block in
            block.subpoints = (block.subpoints ?? []).map { point in
                guard point.id == pointID else { return point }
                var next = point
                change(&next)
                return next
            }
        }
    }

    func moveTopic(_ blockID: String, _ pointID: String, by offset: Int) {
        update { $0 = AgendaEdits.moveTopic($0, blockID: blockID, pointID: pointID, by: offset) }
    }

    func deleteTopic(_ blockID: String, _ pointID: String) {
        guard let meeting else { return }
        let result = AgendaEdits.removeTopic(meeting, blockID: blockID, pointID: pointID)
        guard let removed = result.removed else { return }
        update { $0 = result.meeting }
        offerUndo(removed)
    }

    /// Quita un acuerdo de la agenda y del estado en vivo; «Deshacer» devuelve ambos.
    func deleteAgreement(_ blockID: String, _ decisionID: String) {
        guard let meeting else { return }
        let result = AgendaEdits.removeAgreement(meeting, blockID: blockID, decisionID: decisionID)
        let liveDecision = live?.decisions?.first { $0.id == decisionID }
        if result.removed != nil { update { $0 = result.meeting } }
        if let liveDecision, var state = live {
            state.decisions = (state.decisions ?? []).filter { $0.id != decisionID }
            commitLive(state)
        }
        guard result.removed != nil || liveDecision != nil else { return }
        undoRemoved = result.removed
        undoLiveDecision = liveDecision
        presentUndo("Acuerdo eliminado")
    }

    /// Guarda el estado en vivo completo (POST /live reemplaza todo): se
    /// marca la hora para que gane sobre versiones más viejas.
    func commitLive(_ state: MeetingLiveState) {
        let previous = live
        let stamped = PlannerSyncRules.stamp(state)
        live = stamped
        store.sync?.pushLive(id, stamped)
        if hasRunner || stamped.isActive { liveRunner().liveDidChange(from: previous, remote: false) }
    }

    /// El servidor rechazó el estado en vivo: sin permiso se pasa a solo lectura.
    func liveRejected(status: Int, error: BardoError) {
        switch status {
        case 401: liveReadOnlyMessage = "Tu sesión venció. Vuelve a entrar a Bardo."
        case 403: liveReadOnlyMessage = "No tienes permiso para dirigir esta reunión. Puedes seguirla en modo lectura."
        default: return
        }
        store.show(liveReadOnlyMessage ?? "", style: .warning)
        Task { await poll() }
    }

    /// Aviso breve en la reunión (y anuncio de VoiceOver).
    func notify(_ message: String, style: Toast.Style? = nil, systemImage: String? = nil, actionTitle: String? = nil,
                seconds: Double? = nil, throttleKey: String? = nil, action: (@MainActor () -> Void)? = nil) {
        store.show(message, style: style, systemImage: systemImage, actionTitle: actionTitle, seconds: seconds,
                   throttleKey: throttleKey, action: action)
    }

    /// Envía ya lo pendiente (agenda y estado en vivo) y espera a que termine:
    /// el servidor lee la reunión guardada, por ejemplo para enviar acuerdos por MD.
    func flushNow() async {
        store.sync?.flush(id)
        await store.sync?.whenIdle()
    }

    /// Ámbito de almacenamiento (cuenta y canal) para los archivos locales de la reunión.
    var storageScope: String { store.api?.plannerStorageScope ?? "local" }
    var api: (any PlannerAPI)? { store.api }

    // MARK: Deshacer

    private func offerUndo(_ removed: AgendaEdits.Removed) {
        undoRemoved = removed
        undoLiveDecision = nil
        presentUndo(removed.undoMessage)
    }

    private func presentUndo(_ message: String) {
        store.show(message, style: .success, actionTitle: "Deshacer", tag: undoTag) { [weak self] in
            self?.undoLast()
        }
    }

    /// Devuelve lo último que se quitó, en su lugar.
    func undoLast() {
        if let removed = undoRemoved {
            update { $0 = AgendaEdits.restore($0, removed) }
        }
        if let decision = undoLiveDecision, let state = live {
            commitLive(AgendaEdits.restoreSessionAgreement(state, decision))
        }
        clearUndo()
    }

    /// Etiqueta del «Deshacer» de esta reunión, para quitarlo al salir.
    private var undoTag: String { "meeting-undo-\(id)" }

    /// Al salir de la reunión no se puede deshacer en otra.
    func clearUndo() {
        undoRemoved = nil
        undoLiveDecision = nil
        store.toasts.dismiss(tag: undoTag)
    }

    // MARK: Compartir

    /// «Copiar anuncio»: el texto para pegar en Discord.
    var announcement: String {
        meeting.map(PlannerMarkdown.announcement) ?? ""
    }

    /// Enlace web que abre esta reunión (la web lo copia fuera de Discord).
    func shareURL(guildID: String, channelID: String) -> URL? {
        var components = URLComponents(url: BardoConfig.origin, resolvingAgainstBaseURL: false)
        components?.path = "/"
        components?.queryItems = [
            URLQueryItem(name: "guild", value: guildID),
            URLQueryItem(name: "channel", value: channelID),
            URLQueryItem(name: "document", value: "planner-session:\(id)"),
        ]
        return components?.url
    }

    /// «Te comparto la reunión «…» en Bardo.» (título de hasta 80 caracteres).
    var shareMessage: String {
        let title = String((meeting?.title ?? "").prefix(80))
        return "Te comparto la reunión «\(SessionRunner.orNull(title) ?? "Reunión")» en Bardo."
    }

    /// «Compartir agenda en el canal»: deja al día el documento de agenda
    /// (salvo que alguien lo haya editado en Documentos) y publica su tarjeta.
    func shareAgendaToChannel(channelName: String? = nil) async {
        guard let api = store.api, let meeting, !isSharingAgenda else { return }
        isSharingAgenda = true
        defer { isSharingAgenda = false }
        let documentID = PlannerMarkdown.agendaDocumentID(meeting)
        let title = SessionRunner.orNull(meeting.title) ?? "Reunión"
        let description = PlannerMarkdown.agendaDescription(meeting)
        let markdown = "# \(title)\n\n\(PlannerMarkdown.agenda(meeting))".trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            // La reunión tiene que existir en el servidor antes de enlazarla.
            store.sync?.flush(id)
            await store.sync?.whenIdle()
            var existing = try await api.agendaDocument(id: documentID)
            let lastHash = UserDefaults.standard.string(forKey: lastAgendaHashKey)
            var plan = PlannerMarkdown.planSave(existingMarkdown: existing?.markdown, generated: markdown, lastGeneratedHash: lastHash)
            if plan == .create {
                do {
                    existing = try await api.createAgendaDocument(id: documentID, title: title, description: description, markdown: markdown)
                    rememberAgendaHash(existing?.markdown ?? markdown)
                } catch let error as BardoError where error.code == "exists" {
                    // Otra persona (u otro dispositivo) la creó entretanto: se
                    // decide de nuevo con esa versión, sin pisar una edición.
                    existing = error.existingDocument
                    plan = existing == nil ? .confirm : PlannerMarkdown.planSave(existingMarkdown: existing?.markdown, generated: markdown, lastGeneratedHash: lastHash)
                }
            }
            if plan == .update {
                if existing?.markdown != markdown {
                    existing = try await api.updateAgendaDocument(id: documentID, title: title, description: description, markdown: markdown, baseUpdatedAt: existing?.updatedAt)
                }
                // La huella de lo que quedó guardado: así la próxima vez se
                // sabe si alguien la editó después en Documentos.
                rememberAgendaHash(existing?.markdown ?? markdown)
            }
            // `.confirm`: alguien la editó en Documentos y se comparte esa versión.
            try await api.postAgendaCard(documentID: documentID, meetingID: id)
            store.show("Documento compartido en \(plannerNonEmpty(channelName).map { "#\($0)" } ?? "este canal")", style: .success)
        } catch {
            store.show(Self.shareError(error), style: .error)
        }
    }

    private func rememberAgendaHash(_ markdown: String) {
        UserDefaults.standard.set(PlannerMarkdown.contentHash(markdown), forKey: lastAgendaHashKey)
    }

    static func shareError(_ error: Error) -> String {
        let bardo = error.asBardoError
        switch (PlannerSyncRules.status(of: error), bardo.code ?? "") {
        case (0, _): return "Revisa tu conexión e inténtalo de nuevo."
        case (_, "publish_failed"):
            return "Bardo no tiene permiso para escribir en este canal. Pide a quien administra el servidor que le permita enviar mensajes aquí."
        case (_, "send_forbidden"): return "Necesitas permiso para escribir en este canal para compartir aquí."
        case (_, "discord_unavailable"), (429, _), (503, _):
            return "Discord no respondió a tiempo. Inténtalo de nuevo en unos segundos."
        default:
            return bardo.message.flatMap(SessionRunner.orNull) ?? "No se pudo compartir el documento en el canal. Inténtalo de nuevo."
        }
    }

    // MARK: Aviso de inicio

    /// Minutos hasta el inicio, si corresponde mostrar «empieza en N min»: una
    /// reunión guardada, sin empezar, entre 60 min después y 30 min antes.
    func upcomingMinutes(now: Date) -> Int? {
        guard let meeting, loaded, !isEditing, !upcomingDismissed, !meeting.isArchived, !meeting.isClosed else { return nil }
        let status = live?.status ?? SessionRunner.Status.idle
        guard status == SessionRunner.Status.idle else { return nil }
        let nowMs = PlannerClock.ms(now)
        guard SessionAssistant.evaluate(meeting, live, now: nowMs).event == .sessionUpcoming else { return nil }
        return SessionAssistant.minutesUntilMeeting(meeting, now: nowMs)
    }
}

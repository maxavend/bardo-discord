import Foundation
import Observation

/// Reuniones de un canal abierto: el historial (activas y archivadas, con
/// búsqueda en el servidor y páginas), la lista que usa Inicio, las reuniones
/// abiertas y el guardado. Habla solo con `PlannerAPI`.
@MainActor
@Observable
final class MeetingsStore {
    enum Scope: String, Hashable, CaseIterable, Identifiable {
        case active, archived
        var id: String { rawValue }
        var title: String { self == .active ? "Activas" : "Archivadas" }
    }

    /// Una pestaña del historial.
    struct History: Equatable {
        var rows: [Meeting] = []
        var nextCursor: String?
        var isLoading = false
        var isLoadingMore = false
        /// Ya cargó al menos una vez con la búsqueda actual.
        var loaded = false
        var error: String?
        /// La búsqueda con la que se cargó.
        var query = ""
    }

    /// Primera página de las activas, sin búsqueda: la usa Inicio.
    private(set) var meetings: LoadState<[Meeting]> = .loading
    private(set) var active = History()
    private(set) var archived = History()
    /// Avisos breves (los «toast» de la web): la cola de la ventana
    /// (`ChannelSpace.attachToasts`); uno a la vez.
    @ObservationIgnored var toasts = ToastCenter()

    @ObservationIgnored private(set) var api: (any PlannerAPI)?
    @ObservationIgnored private(set) var sync: PlannerSyncEngine?
    @ObservationIgnored private var sessions: [String: MeetingSession] = [:]
    @ObservationIgnored private var historyTasks: [Scope: Task<Void, Never>] = [:]
    @ObservationIgnored private var lastToastAt: [String: Date] = [:]

    static let pageSize = 25

    func attach(_ api: any PlannerAPI) {
        self.api = api
        let engine = PlannerSyncEngine(api: api)
        engine.onSaved = { [weak self] saved, _ in self?.didSave(saved) }
        engine.onConflict = { [weak self] id, local, server in self?.didConflict(id: id, local: local, server: server) }
        engine.onLiveRejected = { [weak self] id, status, error in
            self?.sessions[id]?.liveRejected(status: status, error: error)
        }
        sync = engine
        engine.resumePending()
    }

    /// Recarga la primera página (Inicio y la pestaña abierta) y envía lo pendiente.
    func reload() async {
        guard let api else { return }
        sync?.resumePending()
        let result = await Result.capture { try await api.meetingsPage(archived: false, query: "", cursor: nil, limit: Self.pageSize) }
        let rows = result.map { withLocalDrafts(materialized($0.sessions)) }
        meetings = meetings.merging(rows)
        if active.query.isEmpty, case .success(let page) = result {
            active.rows = withLocalDrafts(materialized(page.sessions))
            active.nextCursor = page.nextCursor
            active.loaded = true
            active.error = nil
        } else if !active.query.isEmpty {
            await loadFirstPage(.active, query: active.query)
        }
        if archived.loaded { await loadFirstPage(.archived, query: archived.query) }
    }

    // MARK: Historial

    func history(_ scope: Scope) -> History { scope == .active ? active : archived }

    private func setHistory(_ scope: Scope, _ update: (inout History) -> Void) {
        if scope == .active { update(&active) } else { update(&archived) }
    }

    /// Primera página de una pestaña con una búsqueda.
    func loadFirstPage(_ scope: Scope, query: String) async {
        guard let api else { return }
        let trimmed = String(query.trimmingCharacters(in: .whitespacesAndNewlines).prefix(100))
        setHistory(scope) {
            $0.isLoading = true
            $0.error = nil
            if $0.query != trimmed { $0.rows = []; $0.nextCursor = nil; $0.loaded = false }
            $0.query = trimmed
        }
        do {
            let page = try await api.meetingsPage(archived: scope == .archived, query: trimmed, cursor: nil, limit: Self.pageSize)
            guard history(scope).query == trimmed else { return }
            var rows = materialized(page.sessions)
            if scope == .active && trimmed.isEmpty {
                rows = withLocalDrafts(rows)
                meetings = .loaded(rows)
            }
            setHistory(scope) {
                $0.rows = rows
                $0.nextCursor = page.nextCursor
                $0.loaded = true
                $0.isLoading = false
            }
        } catch {
            guard history(scope).query == trimmed else { return }
            let status = PlannerSyncRules.status(of: error)
            if status == 401 || status == 403 {
                // Como la web: sin acceso al canal, la lista se vacía.
                setHistory(scope) {
                    $0.rows = []
                    $0.nextCursor = nil
                    $0.loaded = false
                    $0.isLoading = false
                    $0.error = Self.historyReadError(error)
                }
                return
            }
            if status == 0, !trimmed.isEmpty, scope == .active, history(scope).rows.isEmpty {
                // Sin conexión: se busca entre las reuniones ya cargadas.
                let rows = Self.localMatches(meetings.value ?? [], query: trimmed)
                setHistory(scope) {
                    $0.rows = rows
                    $0.nextCursor = nil
                    $0.loaded = true
                    $0.isLoading = false
                    $0.error = "Sin conexión: buscamos solo entre las reuniones ya cargadas."
                }
                return
            }
            setHistory(scope) {
                $0.isLoading = false
                $0.error = Self.historyReadError(error)
            }
        }
    }

    /// Búsqueda local como la del servidor: cada palabra debe estar en el
    /// título, sin distinguir mayúsculas ni tildes.
    static func localMatches(_ rows: [Meeting], query: String) -> [Meeting] {
        func fold(_ text: String) -> String {
            text.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "es_CL")).lowercased()
        }
        let words = fold(query).split(whereSeparator: \.isWhitespace).map(String.init)
        guard !words.isEmpty else { return rows }
        return rows.filter { row in
            let title = fold(row.title ?? "")
            return words.allSatisfy { title.contains($0) }
        }
    }

    /// «Cargar más reuniones».
    func loadMore(_ scope: Scope) async {
        guard let api, let cursor = history(scope).nextCursor, !history(scope).isLoadingMore else { return }
        let query = history(scope).query
        setHistory(scope) { $0.isLoadingMore = true; $0.error = nil }
        do {
            let page = try await api.meetingsPage(archived: scope == .archived, query: query, cursor: cursor, limit: Self.pageSize)
            guard history(scope).query == query else { return }
            setHistory(scope) { list in
                let known = Set(list.rows.map(\.id))
                list.rows += self.materialized(page.sessions).filter { !known.contains($0.id) }
                list.nextCursor = page.nextCursor
                list.isLoadingMore = false
            }
        } catch {
            setHistory(scope) {
                $0.isLoadingMore = false
                $0.error = Self.historyReadError(error)
                // Un cursor vencido obliga a empezar de nuevo.
                if error.asBardoError.code == "invalid_cursor" { $0.nextCursor = nil }
            }
        }
    }

    /// Texto de error del historial (use-planner-history.js, historyReadError).
    static func historyReadError(_ error: Error) -> String {
        switch PlannerSyncRules.status(of: error) {
        case 401: "Tu sesión venció. Vuelve a entrar a Bardo."
        case 403: "Ya no tienes acceso a las reuniones de este canal."
        case 404: "Esta reunión ya no existe en este canal."
        case 400 where error.asBardoError.code == "invalid_cursor": "Vuelve a abrir la lista para actualizar el historial."
        default: "No se pudieron cargar las reuniones. Revisa la conexión e inténtalo de nuevo."
        }
    }

    /// La fila con los cambios locales sin enviar encima.
    private func materialized(_ rows: [Meeting]) -> [Meeting] {
        guard let sync else { return rows }
        return rows.map { sync.materialize($0) }
    }

    /// Reuniones creadas aquí que el servidor aún no tiene (sin conexión).
    private func withLocalDrafts(_ rows: [Meeting]) -> [Meeting] {
        guard let sync else { return rows }
        let known = Set(rows.map(\.id))
        let drafts = sync.pendingMeetingIDs.filter { !known.contains($0) }.compactMap { sync.draftMeeting($0) }
        return drafts + rows
    }

    /// Lo que ya trajo la lista, mientras llega el detalle.
    func summary(id: String) -> Meeting? {
        sessions[id]?.meeting
            ?? active.rows.first { $0.id == id }
            ?? archived.rows.first { $0.id == id }
            ?? meetings.value?.first { $0.id == id }
            ?? sync?.draftMeeting(id)
    }

    // MARK: Reuniones abiertas

    /// El modelo de una reunión abierta (uno por id mientras el canal esté abierto).
    func session(for id: String) -> MeetingSession {
        if let existing = sessions[id] { return existing }
        let created = MeetingSession(id: id, store: self)
        sessions[id] = created
        return created
    }

    func meeting(id: String) async throws -> Meeting {
        guard let api else { throw BardoError.sessionEnded }
        return try await api.meeting(id: id, fresh: true)
    }

    func meetingLive(id: String) async throws -> MeetingLiveState? {
        guard let api else { throw BardoError.sessionEnded }
        return try await api.meetingLive(id: id)
    }

    /// Una reunión cambió en el dispositivo: la lista la refleja al tiro.
    func upsertRow(_ meeting: Meeting) {
        let scope: Scope = meeting.isArchived ? .archived : .active
        for other in Scope.allCases where other != scope {
            setHistory(other) { $0.rows.removeAll { $0.id == meeting.id } }
        }
        setHistory(scope) { list in
            if let index = list.rows.firstIndex(where: { $0.id == meeting.id }) {
                list.rows[index] = meeting
            } else if list.query.isEmpty {
                list.rows.insert(meeting, at: 0)
            }
        }
        if var rows = meetings.value {
            if meeting.isArchived {
                rows.removeAll { $0.id == meeting.id }
            } else if let index = rows.firstIndex(where: { $0.id == meeting.id }) {
                rows[index] = meeting
            } else {
                rows.insert(meeting, at: 0)
            }
            meetings = .loaded(rows)
        } else if !meeting.isArchived {
            meetings = .loaded([meeting])
        }
    }

    private func removeRow(_ id: String) {
        for scope in Scope.allCases { setHistory(scope) { $0.rows.removeAll { $0.id == id } } }
        if var rows = meetings.value {
            rows.removeAll { $0.id == id }
            meetings = .loaded(rows)
        }
    }

    // MARK: Guardado

    private func didSave(_ saved: Meeting) {
        sessions[saved.id]?.didSave(saved)
        if let row = summary(id: saved.id) {
            var updated = row
            updated.updatedAt = saved.updatedAt
            for key in ["createdAt", "createdBy", "updatedBy", "guildId", "channelId", "hostId", "timeZone", "scheduledAt", "date", "startTime"] {
                if let value = saved.raw[key] { updated.raw[key] = value }
            }
            upsertRow(sync?.materialize(updated) ?? updated)
        } else {
            upsertRow(saved)
        }
    }

    /// Otra persona guardó antes: se muestra su versión y los cambios locales
    /// quedan en una reunión nueva «… (copia en conflicto)».
    private func didConflict(id: String, local: [String: PlannerJSON], server: Meeting?) {
        if let server {
            sessions[id]?.adoptRemote(server)
            upsertRow(server)
        }
        Task {
            guard let sync else { return }
            let title = "\(SessionRunner.orNull(local["title"]?.stringValue) ?? "Reunión") (copia en conflicto)"
            do {
                let copy = try await sync.createConflictCopy(local)
                upsertRow(copy)
                show("Otra persona editó esta reunión al mismo tiempo. Ahora ves la versión más reciente; tus cambios quedaron en «\(title)».", style: .warning, seconds: 8)
            } catch {
                // La copia queda pendiente en el dispositivo y se reintenta.
                var draft = Meeting(raw: PlannerSyncRules.conflictCopy(of: local, newID: PlannerIDs.conflictCopy()))
                draft.raw.removeValue(forKey: "host")
                sync.schedule(draft, immediate: true)
                upsertRow(draft)
                show("Otra persona editó esta reunión al mismo tiempo. Ahora ves la versión más reciente. No se pudo crear una copia con tus cambios, pero quedaron guardados en este dispositivo.", style: .warning, seconds: 8)
            }
        }
    }

    // MARK: Crear

    /// Reunión nueva como la web (createCleanPlannerSession): la próxima media
    /// hora en la zona del espacio, 60 min reservados, quien la crea facilita y
    /// un bloque «Apertura y objetivos». Se guarda de inmediato.
    @discardableResult
    func createMeeting(host: String, timeZone: TimeZone, now: Date = .now) -> Meeting {
        let meeting = Self.cleanMeeting(host: host, timeZone: timeZone, now: now)
        upsertRow(meeting)
        sessions[meeting.id] = MeetingSession(id: meeting.id, store: self, initial: meeting)
        sync?.schedule(meeting, immediate: true)
        show("Reunión creada", style: .success)
        return meeting
    }

    static func nextHalfHourInstant(_ now: Date, zone: TimeZone) -> Double {
        let ms = PlannerClock.ms(now)
        let minutes = Int(MeetingTime.civil(ms, zone).startTime.suffix(2)) ?? 0
        let floored = (ms / 60_000).rounded(.down) * 60_000
        return floored + Double(30 - minutes % 30) * 60_000
    }

    static func cleanMeeting(host: String, timeZone: TimeZone, now: Date = .now, id: String = PlannerIDs.meeting()) -> Meeting {
        let instant = nextHalfHourInstant(now, zone: timeZone)
        let slot = MeetingTime.civil(instant, timeZone)
        let zoneID = MeetingTime.canonicalZone(timeZone.identifier) ?? timeZone.identifier
        let block = MeetingBlock(raw: [
            "id": .string("b-default-1"),
            "type": .string("block"),
            "title": .string("Apertura y objetivos"),
            "durationMinutes": .number(15),
            "manualDuration": .number(15),
            "leader": .string(""),
            "participants": .string(""),
            "phases": .object(["context": .number(3), "review": .number(10), "closing": .number(2)]),
            "subpoints": .array([]),
            "decisions": .array([]),
        ])
        var meeting = Meeting(raw: [
            "id": .string(id),
            "title": .string("Nueva reunión"),
            "hostName": .string(host),
            "date": .string(slot.date),
            "startTime": .string(slot.startTime),
            "timeZone": .string(zoneID),
            "scheduledAt": .string(PlannerClock.iso(instant)),
            "targetDuration": .number(60),
            "description": .string(""),
            "mentions": .string(""),
            "status": .string("scheduled"),
        ])
        meeting.blocks = [block]
        return TimeEngine.computePlannerTimes(meeting)
    }

    // MARK: Archivar, restaurar, eliminar

    func archive(_ meeting: Meeting) async {
        guard let api else { return }
        sync?.flush(meeting.id)
        await sync?.whenIdle()
        var archivedRow = meeting
        archivedRow.status = "archived"
        upsertRow(archivedRow)
        sessions[meeting.id]?.markStatus("archived")
        do {
            try await api.archiveMeeting(id: meeting.id)
            show("Reunión archivada. Puedes restaurarla desde «Archivadas».", style: .success, systemImage: "archivebox.fill")
        } catch let error where PlannerSyncRules.status(of: error) == 404 {
            removeRow(meeting.id)
            sync?.forget(meeting.id)
            show("Reunión quitada de la lista.", style: .success)
        } catch {
            upsertRow(meeting)
            sessions[meeting.id]?.markStatus(meeting.status ?? "scheduled")
            show("No se pudo archivar la reunión. \(PlannerSyncRules.describe(error, retrying: false))")
        }
    }

    func restore(_ meeting: Meeting) async {
        guard let api else { return }
        var restored = meeting
        restored.status = "scheduled"
        upsertRow(restored)
        sessions[meeting.id]?.markStatus("scheduled")
        do {
            try await api.restoreMeeting(id: meeting.id)
            show("Reunión restaurada", style: .success, systemImage: "arrow.uturn.backward.circle.fill")
        } catch {
            upsertRow(meeting)
            sessions[meeting.id]?.markStatus(meeting.status ?? "archived")
            show("No se pudo restaurar la reunión. \(PlannerSyncRules.describe(error, retrying: false))")
        }
    }

    func deletePermanently(_ meeting: Meeting) async {
        guard let api else { return }
        removeRow(meeting.id)
        do {
            try await api.deleteMeetingPermanently(id: meeting.id)
            finishDeletion(meeting.id)
        } catch let error where PlannerSyncRules.status(of: error) == 404 {
            finishDeletion(meeting.id)
        } catch {
            upsertRow(meeting)
            show("No se pudo eliminar la reunión. \(PlannerSyncRules.describe(error, retrying: false))")
        }
    }

    private func finishDeletion(_ id: String) {
        sync?.forget(id)
        sessions[id] = nil
        show("Reunión eliminada", style: .success, systemImage: "trash.circle.fill")
    }

    // MARK: Avisos

    /// Muestra un aviso. Los errores de guardado repetidos se muestran como mucho cada 15 s.
    /// Sin `seconds`, el tiempo depende del largo del texto; sin `style`, lo
    /// que empieza con «No se pudo…» se muestra como error.
    func show(_ message: String, style: Toast.Style? = nil, systemImage: String? = nil, actionTitle: String? = nil,
              seconds: Double? = nil, throttleKey: String? = nil, tag: String? = nil, action: (@MainActor () -> Void)? = nil) {
        guard !message.isEmpty else { return }
        if let throttleKey {
            if let last = lastToastAt[throttleKey], Date().timeIntervalSince(last) < 15 { return }
            lastToastAt[throttleKey] = Date()
        }
        if let actionTitle, let action {
            toasts.show(message, style: style, systemImage: systemImage, actionTitle: actionTitle,
                        duration: seconds, tag: tag, action: action)
        } else {
            toasts.show(message, style: style, systemImage: systemImage, duration: seconds, tag: tag)
        }
    }
}

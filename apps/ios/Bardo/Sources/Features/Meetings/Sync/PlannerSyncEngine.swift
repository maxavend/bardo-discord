import Foundation
import Observation

/// Estado de guardado de una reunión, como el evento `bardo-sync-status` de la web.
enum PlannerSyncState: Equatable {
    case idle
    case saving
    case saved
    /// Sin conexión: se reintenta solo.
    case offline(String)
    /// Falló: `retrying` dice si se reintenta solo.
    case error(String, retrying: Bool)
    case conflict(String)

    var message: String? {
        switch self {
        case .offline(let message), .error(let message, _), .conflict(let message): message
        default: nil
        }
    }

    var isProblem: Bool {
        switch self {
        case .offline, .error, .conflict: true
        default: false
        }
    }
}

/// Cambios de la agenda y estados en vivo que aún no llegan al servidor. Se
/// guardan en el dispositivo (por canal) y sobreviven a cerrar la app.
struct PlannerPendingFile: Codable, Equatable {
    struct Edit: Codable, Equatable {
        var payload: [String: PlannerJSON]
        var baseUpdatedAt: String?
        var queuedAt: Double
        /// Versión local de la edición: distingue una edición nueva de la enviada.
        var revision: Int
    }

    var agenda: [String: Edit] = [:]
    var live: [String: MeetingLiveState] = [:]
    /// Estados en vivo cargados del disco: se comparan con el servidor antes de enviarlos.
    var resumedLive: Set<String> = []
}

/// Dónde se guardan los pendientes. En pruebas, en memoria.
@MainActor
protocol PlannerPendingStorage: AnyObject {
    func load() -> PlannerPendingFile
    func save(_ file: PlannerPendingFile)
}

/// Archivo JSON en Application Support/BardoPlanner, uno por canal.
@MainActor
final class PlannerPendingDisk: PlannerPendingStorage {
    private let url: URL?

    init(scope: String) {
        let safe = scope.map { $0.isLetter || $0.isNumber || $0 == "-" ? $0 : "_" }
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        url = base?.appendingPathComponent("BardoPlanner", isDirectory: true).appendingPathComponent("pending-\(String(safe)).json")
    }

    func load() -> PlannerPendingFile {
        guard let url, let data = try? Data(contentsOf: url),
              let file = try? JSONDecoder().decode(PlannerPendingFile.self, from: data) else { return PlannerPendingFile() }
        return file
    }

    func save(_ file: PlannerPendingFile) {
        guard let url else { return }
        do {
            if file.agenda.isEmpty && file.live.isEmpty {
                try? FileManager.default.removeItem(at: url)
                return
            }
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            let data = try JSONEncoder().encode(file)
            try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        } catch {
            // Sin disco disponible los cambios siguen en memoria y se envían igual.
        }
    }
}

@MainActor
final class PlannerPendingMemory: PlannerPendingStorage {
    var file = PlannerPendingFile()
    init(_ file: PlannerPendingFile = PlannerPendingFile()) { self.file = file }
    func load() -> PlannerPendingFile { file }
    func save(_ file: PlannerPendingFile) { self.file = file }
}

/// Port del motor de planner-sync.js: guarda la agenda con espera de 1 s y
/// `baseUpdatedAt`, crea la reunión si el servidor no la conoce (404 → POST),
/// resuelve conflictos (409) comparando el contenido, reintenta con espera
/// creciente (respetando Retry-After) y nunca pierde un cambio: lo que no se
/// pudo enviar queda en el dispositivo hasta que vuelve la conexión.
/// Todas las escrituras pasan por una sola cola, en orden.
@MainActor
@Observable
final class PlannerSyncEngine {
    /// Estado de guardado por reunión.
    private(set) var states: [String: PlannerSyncState] = [:]

    @ObservationIgnored private let api: any PlannerAPI
    @ObservationIgnored private let storage: any PlannerPendingStorage
    @ObservationIgnored private let debounce: Duration
    @ObservationIgnored private var pending = PlannerPendingFile()
    @ObservationIgnored private var baseVersions: [String: String] = [:]
    @ObservationIgnored private var lastPayload: [String: [String: PlannerJSON]] = [:]
    @ObservationIgnored private var lastConfirmed: [String: Meeting] = [:]
    @ObservationIgnored private var debounceTasks: [String: Task<Void, Never>] = [:]
    @ObservationIgnored private var retryTasks: [String: Task<Void, Never>] = [:]
    @ObservationIgnored private var attempts: [String: Int] = [:]
    @ObservationIgnored private var chain: Task<Void, Never>?
    @ObservationIgnored private var revision = 0
    @ObservationIgnored private var suspended = false

    /// La reunión quedó guardada (con lo que se envió).
    @ObservationIgnored var onSaved: (Meeting, [String: PlannerJSON]) -> Void = { _, _ in }
    /// Otra persona guardó antes: la versión del servidor y la local.
    @ObservationIgnored var onConflict: (_ id: String, _ local: [String: PlannerJSON], _ server: Meeting?) -> Void = { _, _, _ in }
    /// El servidor rechazó el estado en vivo sin reintento (403 sin permiso, 400…).
    @ObservationIgnored var onLiveRejected: (_ id: String, _ status: Int, _ error: BardoError) -> Void = { _, _, _ in }

    init(api: any PlannerAPI, storage: (any PlannerPendingStorage)? = nil, debounce: Duration = PlannerSyncRules.saveDebounce) {
        self.api = api
        self.storage = storage ?? PlannerPendingDisk(scope: api.plannerStorageScope)
        self.debounce = debounce
        pending = self.storage.load()
        for (id, edit) in pending.agenda {
            if let base = edit.baseUpdatedAt { baseVersions[id] = base }
            lastPayload[id] = edit.payload
            revision = max(revision, edit.revision)
        }
        for id in pending.live.keys { pending.resumedLive.insert(id) }
        for id in Set(pending.agenda.keys).union(pending.live.keys) { states[id] = .saving }
    }

    // MARK: Consultas

    func state(for id: String) -> PlannerSyncState { states[id] ?? .idle }

    func hasPendingEdits(_ id: String) -> Bool { pending.agenda[id] != nil || debounceTasks[id] != nil }

    func pendingLive(_ id: String) -> MeetingLiveState? { pending.live[id] }

    var pendingMeetingIDs: [String] { Array(pending.agenda.keys) }

    /// La copia que se debe mostrar al abrir: la del servidor con los cambios
    /// locales sin enviar encima (materializeForOpen).
    func materialize(_ row: Meeting) -> Meeting {
        var base = row
        if let saved = lastConfirmed[row.id], (PlannerClock.parse(saved.updatedAt) ?? 0) > (PlannerClock.parse(row.updatedAt) ?? 0) {
            for (key, value) in saved.raw { base.raw[key] = value }
        }
        guard let edit = pending.agenda[row.id] else { return base }
        for (key, value) in edit.payload { base.raw[key] = value }
        base.raw.removeValue(forKey: "host")
        if let host = edit.payload["hostName"] { base.raw["hostName"] = host }
        if let updated = edit.baseUpdatedAt ?? base.updatedAt { base.raw["updatedAt"] = .string(updated) }
        return base
    }

    /// Una reunión nueva que todavía no llega al servidor.
    func draftMeeting(_ id: String) -> Meeting? {
        guard let edit = pending.agenda[id], edit.baseUpdatedAt == nil else { return nil }
        var meeting = Meeting(raw: edit.payload)
        meeting.raw.removeValue(forKey: "host")
        return meeting
    }

    /// Última versión confirmada por el servidor en esta sesión (readForOpen:
    /// una reunión recién creada puede dar 404 si la lectura salió antes del alta).
    func confirmedMeeting(_ id: String) -> Meeting? { lastConfirmed[id] }

    func setBaseVersion(_ id: String, _ updatedAt: String?) {
        guard let updatedAt, !id.isEmpty else { return }
        baseVersions[id] = updatedAt
    }

    // MARK: Agenda

    /// Programa el guardado de la agenda (con espera de 1 s, o ya).
    func schedule(_ meeting: Meeting, immediate: Bool = false) {
        let payload = PlannerSyncRules.payload(meeting)
        let id = meeting.id
        guard !id.isEmpty else { return }
        if baseVersions[id] == nil, let updated = meeting.updatedAt { baseVersions[id] = updated }
        revision += 1
        pending.agenda[id] = .init(payload: payload, baseUpdatedAt: baseVersions[id], queuedAt: PlannerClock.nowMs, revision: revision)
        lastPayload[id] = payload
        persist()
        states[id] = .saving
        debounceTasks[id]?.cancel()
        if immediate {
            debounceTasks[id] = nil
            flush(id)
            return
        }
        let delay = debounce
        debounceTasks[id] = Task { [weak self] in
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled, let self else { return }
            self.debounceTasks[id] = nil
            self.flush(id)
        }
    }

    /// Envía ya lo pendiente de esa reunión.
    func flush(_ id: String) {
        debounceTasks[id]?.cancel()
        debounceTasks[id] = nil
        enqueue { [weak self] in await self?.runPlanner(id) }
    }

    /// Envía todo lo pendiente (al volver la conexión o al abrir el canal).
    func resumePending() {
        for id in pending.agenda.keys { flush(id) }
        for id in pending.live.keys { enqueue { [weak self] in await self?.runLive(id) } }
    }

    /// Espera a que la cola termine (al pasar a segundo plano).
    func flushAll() async {
        for id in Array(debounceTasks.keys) { flush(id) }
        await chain?.value
    }

    /// Espera la cola actual (para pruebas y para acciones que dependen del guardado).
    func whenIdle() async {
        await chain?.value
    }

    private func enqueue(_ work: @escaping @MainActor () async -> Void) {
        let previous = chain
        chain = Task { @MainActor in
            await previous?.value
            await work()
        }
    }

    private func persist() {
        storage.save(pending)
    }

    private func runPlanner(_ id: String) async {
        guard let entry = pending.agenda[id], !suspended else { return }
        let sent = entry.payload
        let base = baseVersions[id] ?? entry.baseUpdatedAt
        states[id] = .saving
        do {
            var saved: Meeting
            do {
                saved = try await api.updateMeeting(id: id, payload: sent, baseUpdatedAt: base)
            } catch {
                guard PlannerSyncRules.status(of: error) == 404, !suspended else { throw error }
                saved = try await api.createMeeting(sent)
            }
            attempts["planner:\(id)"] = nil
            if saved.id == id { lastConfirmed[id] = saved }
            if let updated = saved.updatedAt { baseVersions[id] = updated }
            if let current = pending.agenda[id] {
                if current.revision == entry.revision {
                    pending.agenda[id] = nil
                } else if let updated = saved.updatedAt {
                    pending.agenda[id]?.baseUpdatedAt = updated
                }
            }
            persist()
            states[id] = pending.agenda[id] == nil ? .saved : .saving
            onSaved(saved, sent)
        } catch {
            let status = PlannerSyncRules.status(of: error)
            if status == 409, error.asBardoError.code == "conflict" || error.asBardoError.currentMeeting != nil {
                let server = error.asBardoError.currentMeeting
                if let server, server.id == id { lastConfirmed[id] = server }
                if let updated = server?.updatedAt { baseVersions[id] = updated }
                let local = pending.agenda[id]?.payload ?? sent
                pending.agenda[id] = nil
                persist()
                if let server, PlannerSyncRules.equivalent(local, PlannerSyncRules.payload(server)) {
                    states[id] = .saved
                    onSaved(server, local)
                    return
                }
                states[id] = .conflict("Otra persona editó esta reunión al mismo tiempo.")
                onConflict(id, local, server)
                return
            }
            if PlannerSyncRules.isRetryableStatus(status) {
                states[id] = status == 0
                    ? .offline(PlannerSyncRules.describe(error))
                    : .error(PlannerSyncRules.describe(error), retrying: true)
                scheduleRetry("planner:\(id)", error) { [weak self] in self?.flush(id) }
                return
            }
            // No se reintenta solo (413, 403…): queda pendiente con el motivo.
            states[id] = .error(PlannerSyncRules.describe(error), retrying: false)
        }
    }

    private func scheduleRetry(_ key: String, _ error: Error, _ work: @escaping @MainActor () -> Void) {
        let attempt = attempts[key] ?? 0
        attempts[key] = attempt + 1
        let delay = PlannerSyncRules.backoffDelayMs(attempt: attempt, retryAfterMs: PlannerSyncRules.retryAfterMs(of: error))
        retryTasks[key]?.cancel()
        retryTasks[key] = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(Int(delay)))
            guard !Task.isCancelled, let self, !self.suspended else { return }
            self.retryTasks[key] = nil
            work()
        }
    }

    /// Reintenta ya, sin esperar la espera creciente (al volver la conexión).
    func retryNow() {
        for task in retryTasks.values { task.cancel() }
        retryTasks.removeAll()
        attempts.removeAll()
        resumePending()
    }

    // MARK: Estado en vivo

    /// Envía el estado en vivo completo (después de la agenda pendiente).
    func pushLive(_ id: String, _ state: MeetingLiveState) {
        guard !id.isEmpty else { return }
        pending.live[id] = state
        pending.resumedLive.remove(id)
        persist()
        states[id] = .saving
        enqueue { [weak self] in await self?.runLive(id) }
    }

    private func runLive(_ id: String) async {
        guard let state = pending.live[id], !suspended else { return }
        if pending.agenda[id] != nil { await runPlanner(id) }
        do {
            if pending.resumedLive.contains(id) {
                var remote: MeetingLiveState?
                do {
                    remote = try await api.meetingLive(id: id)
                } catch let error where PlannerSyncRules.status(of: error) == 404 {
                    remote = nil
                }
                guard pending.live[id] == state else { return }
                let remoteTime = PlannerClock.parse(remote?.updatedAt) ?? 0
                let localTime = PlannerClock.parse(state.updatedAt) ?? 0
                if remote != nil, remoteTime >= localTime {
                    pending.resumedLive.remove(id)
                    pending.live[id] = nil
                    persist()
                    return
                }
            }
            guard !suspended else { return }
            do {
                _ = try await api.saveMeetingLive(id: id, state: state)
            } catch {
                guard PlannerSyncRules.status(of: error) == 404, let snapshot = lastPayload[id], !suspended else { throw error }
                _ = try await api.createMeeting(snapshot)
                _ = try await api.saveMeetingLive(id: id, state: state)
            }
            attempts["live:\(id)"] = nil
            if pending.live[id] == state {
                pending.resumedLive.remove(id)
                pending.live[id] = nil
            }
            persist()
            if pending.agenda[id] == nil && pending.live[id] == nil { states[id] = .saved }
        } catch {
            let status = PlannerSyncRules.status(of: error)
            if PlannerSyncRules.isRetryableStatus(status) {
                states[id] = status == 0 ? .offline(PlannerSyncRules.describe(error)) : .error(PlannerSyncRules.describe(error), retrying: true)
                scheduleRetry("live:\(id)", error) { [weak self] in
                    self?.enqueue { [weak self] in await self?.runLive(id) }
                }
                return
            }
            states[id] = .error(PlannerSyncRules.describe(error), retrying: false)
            onLiveRejected(id, status, error.asBardoError)
        }
    }

    // MARK: Conflictos

    /// Guarda los cambios locales como una reunión nueva «… (copia en conflicto)».
    func createConflictCopy(_ local: [String: PlannerJSON]) async throws -> Meeting {
        let id = PlannerIDs.conflictCopy()
        let copy = PlannerSyncRules.conflictCopy(of: local, newID: id)
        lastPayload[id] = copy
        return try await api.createMeeting(copy)
    }

    /// Olvida lo pendiente de una reunión que ya no existe (eliminada).
    func forget(_ id: String) {
        debounceTasks[id]?.cancel()
        debounceTasks[id] = nil
        pending.agenda[id] = nil
        pending.live[id] = nil
        pending.resumedLive.remove(id)
        states[id] = nil
        persist()
    }

    /// Deja de escribir (al cerrar el canal); lo pendiente queda en el dispositivo.
    func suspend() {
        suspended = true
        for task in debounceTasks.values { task.cancel() }
        for task in retryTasks.values { task.cancel() }
        debounceTasks.removeAll()
        retryTasks.removeAll()
    }
}

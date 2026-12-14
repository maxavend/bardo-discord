import Foundation

/// Port de las reglas puras de planner-sync.js y de la conciliación del estado
/// en vivo de planner-store.js. El motor que las usa está en
/// `Features/Meetings/Sync/PlannerSyncEngine.swift`.
enum PlannerSyncRules {
    static let saveDebounce: Duration = .milliseconds(1000)
    static let maxBackoffMs: Double = 30_000
    /// La web consulta la reunión abierta cada 4 s mientras se ve.
    static let remotePoll: Duration = .seconds(4)

    // MARK: Reintentos

    static func isRetryableStatus(_ status: Int) -> Bool {
        [0, 429, 500, 502, 503, 504].contains(status)
    }

    /// Espera antes del reintento `attempt` (0, 1, 2…): 1 s, 2 s, 4 s… hasta
    /// 30 s, o lo que pida el servidor si es más.
    static func backoffDelayMs(attempt: Int, retryAfterMs: Double? = nil) -> Double {
        let exponential = min(maxBackoffMs, 1000 * pow(2, Double(max(0, attempt))))
        let hinted = (retryAfterMs ?? 0) > 0 ? min(maxBackoffMs, retryAfterMs!) : 0
        return max(exponential, hinted)
    }

    /// Estado HTTP de un error como la web: 0 sin conexión.
    static func status(of error: Error) -> Int {
        switch error.asBardoError {
        case .offline: 0
        case .server(let status, _, _, _): status
        case .sessionEnded: 401
        case .cancelled, .unexpected: -1
        }
    }

    static func retryAfterMs(of error: Error) -> Double? {
        error.asBardoError.retryAfter.map { $0 * 1000 }
    }

    /// describeSyncError: motivo y siguiente paso en una frase.
    /// `retrying`: el guardado se reintenta solo; las acciones puntuales
    /// (archivar, restaurar, eliminar) piden volver a intentarlo.
    static func describe(_ error: Error, retrying: Bool = true) -> String {
        let status = status(of: error)
        if status == 0 {
            return retrying ? "Sin conexión. Lo intentaremos de nuevo en un momento." : "Revisa tu conexión e inténtalo de nuevo."
        }
        if status == 413 { return "La reunión tiene demasiado contenido para guardarse. Acorta la agenda o sus descripciones." }
        if status == 401 || status == 403 { return "No tienes permiso para hacer cambios en este canal." }
        if isRetryableStatus(status) {
            return retrying
                ? "El servicio está ocupado. Lo intentaremos de nuevo en un momento."
                : "El servicio está ocupado. Inténtalo de nuevo en unos minutos."
        }
        if let message = error.asBardoError.message, !message.isEmpty { return message }
        return retrying ? "No se pudo guardar." : "Inténtalo de nuevo."
    }

    // MARK: Carga útil de la agenda

    /// toPlannerPayload: lo que se envía a POST/PATCH. Nunca lleva `status`.
    static func payload(_ meeting: Meeting) -> [String: PlannerJSON] {
        let host = meeting.raw["host"]?.stringValue ?? meeting.raw["hostName"]?.stringValue ?? ""
        var payload: [String: PlannerJSON] = [
            "id": .string(meeting.id),
            "title": .string(meeting.title ?? ""),
            "host": .string(host),
            "hostName": .string(host),
            "date": .string(meeting.date ?? ""),
            "startTime": .string(meeting.startTime ?? ""),
            "targetDuration": meeting.raw["targetDuration"].flatMap { $0.isNull ? nil : $0 } ?? .null,
            "description": .string(meeting.description ?? ""),
            "mentions": .string(meeting.mentions ?? ""),
            "blocks": .array(meeting.raw["blocks"]?.arrayValue ?? []),
        ]
        if let zone = meeting.timeZone {
            payload["timeZone"] = .string(zone)
            payload["scheduledAt"] = meeting.scheduledAt.map(PlannerJSON.string) ?? .null
        }
        return payload
    }

    private static func cleanDuration(_ value: PlannerJSON?, fallback: Double = 60) -> Double {
        guard let number = value?.doubleValue, number.isFinite, number > 0 else { return fallback }
        return min(PlannerClock.jsRound(number), 24 * 60)
    }

    private static func prefix(_ value: String, _ count: Int) -> String {
        // `slice` de JavaScript cuenta unidades UTF-16.
        let units = Array(value.utf16.prefix(count))
        return String(decoding: units, as: UTF16.self)
    }

    /// normalizeComparablePayload: los mismos valores por defecto y recortes
    /// que aplica el servidor, para comparar una copia local con la guardada.
    static func comparable(_ payload: [String: PlannerJSON]) -> [String: PlannerJSON] {
        func text(_ key: String) -> String { payload[key]?.stringValue ?? "" }
        let title = prefix(text("title"), 200).trimmingCharacters(in: .whitespacesAndNewlines)
        let start = prefix(text("startTime"), 16)
        return [
            "title": .string(title.isEmpty ? "Nueva sesión" : title),
            "host": .string(prefix(text("host"), 200)),
            "date": .string(prefix(text("date"), 32)),
            "startTime": .string(start.isEmpty ? "10:00" : start),
            "timeZone": payload["timeZone"]?.stringValue.flatMap { $0.isEmpty ? nil : PlannerJSON.string($0) } ?? .null,
            "scheduledAt": payload["scheduledAt"]?.stringValue.flatMap { $0.isEmpty ? nil : PlannerJSON.string($0) } ?? .null,
            "targetDuration": .number(cleanDuration(payload["targetDuration"])),
            "description": .string(prefix(text("description"), 2000)),
            "mentions": .string(prefix(text("mentions"), 4000)),
            "blocks": payload["blocks"] ?? .array([]),
        ]
    }

    /// plannerPayloadsEquivalent: el mismo contenido visible. El servidor
    /// completa una fecha vacía con «hoy»: un lado vacío coincide con cualquiera.
    static func equivalent(_ a: [String: PlannerJSON], _ b: [String: PlannerJSON]) -> Bool {
        var left = comparable(a)
        var right = comparable(b)
        if left["date"] == .string("") || right["date"] == .string("") {
            left["date"] = .string("")
            right["date"] = .string("")
        }
        return left == right
    }

    static func equivalent(_ local: Meeting, _ server: Meeting) -> Bool {
        equivalent(payload(local), payload(server))
    }

    // MARK: Copia en conflicto

    /// La copia de los cambios locales cuando otra persona guardó antes.
    static func conflictCopy(of payload: [String: PlannerJSON], newID: String) -> [String: PlannerJSON] {
        var copy = payload
        copy["id"] = .string(newID)
        let title = SessionRunner.orNull(payload["title"]?.stringValue) ?? "Reunión"
        copy["title"] = .string("\(title) (copia en conflicto)")
        return copy
    }

    // MARK: Estado en vivo

    /// isMeaningfulLiveState: algo que valga la pena guardar.
    static func isMeaningful(_ state: MeetingLiveState?) -> Bool {
        guard let state else { return false }
        if let status = state.status, !status.isEmpty, status != SessionRunner.Status.idle { return true }
        return (state.sessionStartedAt ?? 0) != 0
            || !(state.recordings ?? []).isEmpty
            || !(state.decisions ?? []).isEmpty
            || !state.completedBlockIds.isEmpty
            || !state.skippedBlockIds.isEmpty
    }

    /// El estado en vivo pertenece a otra reunión (los antiguos sin dueño valen).
    static func isLiveStateForOtherPlanner(_ state: MeetingLiveState?, _ meeting: Meeting?) -> Bool {
        guard let owner = SessionRunner.orNull(state?.plannerSessionId), let id = SessionRunner.orNull(meeting?.id) else { return false }
        return owner != id
    }

    static func emptyLiveState(for meeting: Meeting?) -> MeetingLiveState {
        var state = SessionRunner.defaultSession
        state.plannerSessionId = SessionRunner.orNull(meeting?.id)
        return state
    }

    /// stampLiveState: marca la hora de la última modificación.
    static func stamp(_ state: MeetingLiveState, now: Double = PlannerClock.nowMs) -> MeetingLiveState {
        var next = state
        next.updatedAt = PlannerClock.iso(now)
        return next
    }

    private static let activeStatuses: Set<String> = [SessionRunner.Status.running, SessionRunner.Status.paused]
    private static let protectedWhenActive: Set<String> = [
        "liveActiveBlockId", "sessionStartedAt", "activeBlockStartedAt", "sessionId", "plannerSessionId",
    ]

    private static func timeOf(_ iso: String?) -> Double { PlannerClock.parse(iso) ?? 0 }

    /// Grabaciones: las del servidor y, además, las capturadas en este
    /// dispositivo que el servidor todavía no conoce.
    private static func mergeRecordings(_ local: [MeetingRecording], _ remote: [MeetingRecording]) -> [MeetingRecording] {
        var merged = remote
        let remoteIDs = Set(remote.map(\.id))
        for recording in local where !remoteIDs.contains(recording.id) {
            if SessionRunner.orNull(recording.binaryStorage) != nil || SessionRunner.orNull(recording.string("blobUrl")) != nil {
                merged.append(recording)
            }
        }
        return merged
    }

    struct Reconciled {
        enum Source: String { case local, remote }
        var state: MeetingLiveState
        var source: Source
    }

    /// reconcileLiveState: adopta la copia del servidor solo si es más nueva
    /// (o la local está vacía). Un campo que falta no borra el local y un null
    /// no borra lo estructural de una reunión en curso.
    static func reconcile(_ meeting: Meeting, local localState: MeetingLiveState?, remote remoteState: MeetingLiveState?, keepLocalSessionID: Bool = false) -> Reconciled {
        let local = localState.flatMap { isLiveStateForOtherPlanner($0, meeting) ? nil : $0 } ?? emptyLiveState(for: meeting)
        guard let remoteState else { return Reconciled(state: local, source: .local) }
        let remote = SessionRunner.normalizeLegacyShape(remoteState)
        if isLiveStateForOtherPlanner(remote, meeting) { return Reconciled(state: local, source: .local) }

        let localHasContent = isMeaningful(local)
        if localHasContent && timeOf(remote.updatedAt) <= timeOf(local.updatedAt) { return Reconciled(state: local, source: .local) }
        if !isMeaningful(remote) && localHasContent { return Reconciled(state: local, source: .local) }

        var merged = local
        let remoteActive = activeStatuses.contains(remote.status ?? "")
        for (key, value) in remote.raw {
            if value == .null, remoteActive, protectedWhenActive.contains(key), let current = local.raw[key], current != .null { continue }
            merged.raw[key] = value
        }
        if keepLocalSessionID, let sessionID = local.sessionId { merged.sessionId = sessionID }
        let recordings = mergeRecordings(local.recordings ?? [], remote.raw["recordings"]?.arrayValue != nil ? (remote.recordings ?? []) : (local.recordings ?? []))
        merged.recordings = recordings
        if SessionRunner.orNull(merged.plannerSessionId) == nil { merged.plannerSessionId = SessionRunner.orNull(meeting.id) }
        if SessionRunner.orNull(merged.updatedAt) == nil { merged.updatedAt = SessionRunner.orNull(remote.updatedAt) ?? SessionRunner.orNull(local.updatedAt) }

        var migrated = SessionRunner.migrate(meeting, merged)
        if SessionRunner.orNull(migrated.plannerSessionId) == nil { migrated.plannerSessionId = SessionRunner.orNull(meeting.id) }
        migrated.recordings = recordings
        return Reconciled(state: migrated, source: .remote)
    }

    /// La agenda del servidor se adopta solo si es más nueva y no hay cambios
    /// locales sin enviar (PlannerModule.jsx, sondeo remoto).
    static func shouldAdoptRemote(local: Meeting?, remote: Meeting, hasPendingEdits: Bool) -> Bool {
        guard !hasPendingEdits else { return false }
        guard let local else { return true }
        return timeOf(remote.updatedAt) > timeOf(local.updatedAt)
    }
}

import Foundation

/// Port de activity-app/src/planner/session-runner.js: la máquina de estados de
/// una reunión en vivo (Reunión → bloque activo → tema activo). Funciones puras
/// sobre valores: reciben la agenda (`Meeting`, idealmente ya calculada con
/// `TimeEngine.computePlannerTimes`), el estado en vivo y la hora (`now`, en
/// milisegundos epoch) y devuelven el estado siguiente. Nunca tocan la red.
nonisolated enum SessionRunner {
    enum Status {
        static let idle = "idle"
        static let running = "running"
        static let paused = "paused"
        static let completed = "completed"
        static let interrupted = "interrupted"
    }

    enum PointStatus {
        static let pending = "pending"
        static let active = "active"
        static let done = "done"
        static let skipped = "skipped"
        static let all: Set<String> = [pending, active, done, skipped]
    }

    /// DEFAULT_LIVE_SESSION: todas las claves que escribe la web.
    static var defaultSession: MeetingLiveState {
        MeetingLiveState(raw: [
            "sessionId": .null,
            "plannerSessionId": .null,
            "updatedAt": .null,
            "status": .string(Status.idle),
            "scheduledStartAt": .null,
            "sessionStartedAt": .null,
            "sessionEndedAt": .null,
            "liveActiveBlockId": .null,
            "liveActivePointId": .null,
            "activeBlockStartedAt": .null,
            "activePointStartedAt": .null,
            "pausedAt": .null,
            "accumulatedPausedMs": .number(0),
            "activeBlockAccumulatedPausedMs": .number(0),
            "activePointAccumulatedPausedMs": .number(0),
            "completedBlockIds": .array([]),
            "skippedBlockIds": .array([]),
            "pointStatuses": .object([:]),
            "blockExtensions": .object([:]),
            "recordingPromptsDismissed": .object([:]),
            "recordings": .array([]),
            "decisions": .array([]),
            "tasks": .array([]),
        ])
    }

    static func unique(_ values: [String]) -> [String] {
        var seen = Set<String>()
        return values.filter { !$0.isEmpty && seen.insert($0).inserted }
    }

    static func blocks(_ planner: Meeting) -> [MeetingBlock] { planner.blocks ?? [] }

    /// `value || null` de JavaScript para textos.
    static func orNull(_ value: String?) -> String? {
        guard let value, !value.isEmpty else { return nil }
        return value
    }

    static func points(_ block: MeetingBlock?) -> [MeetingPoint] { block?.subpoints ?? [] }

    // MARK: Lecturas

    /// pending | active | done | skipped de un tema.
    static func pointStatus(_ state: MeetingLiveState, _ pointID: String?) -> String? {
        guard let pointID, !pointID.isEmpty else { return nil }
        let stored = state.pointStatuses?[pointID]
        if stored == PointStatus.done || stored == PointStatus.skipped { return stored }
        if state.liveActivePointId == pointID && state.status != Status.completed { return PointStatus.active }
        return PointStatus.pending
    }

    static func seedPointStatuses(_ planner: Meeting) -> [String: String] {
        var statuses: [String: String] = [:]
        for block in blocks(planner) {
            for point in points(block) {
                statuses[point.id] = (point.status == PointStatus.done || point.status == PointStatus.skipped) ? point.status! : PointStatus.pending
            }
        }
        return statuses
    }

    static func firstPendingPointID(_ block: MeetingBlock?, _ statuses: [String: String]) -> String? {
        points(block).first { point in
            let status = statuses[point.id]
            return status != PointStatus.done && status != PointStatus.skipped
        }?.id
    }

    static func activeBlock(_ planner: Meeting, _ state: MeetingLiveState) -> MeetingBlock? {
        guard let id = state.liveActiveBlockId else { return nil }
        return blocks(planner).first { $0.id == id }
    }

    static func activePoint(_ planner: Meeting, _ state: MeetingLiveState) -> MeetingPoint? {
        guard let block = activeBlock(planner, state), let pointID = state.liveActivePointId else { return nil }
        return points(block).first { $0.id == pointID }
    }

    struct PointCounts: Hashable {
        var total: Int
        var done: Int
        var skipped: Int
        var pending: Int
    }

    static func pointCounts(_ planner: Meeting, _ state: MeetingLiveState) -> PointCounts {
        let all = blocks(planner).flatMap(points)
        var done = 0, skipped = 0
        for point in all {
            let status = pointStatus(state, point.id)
            if status == PointStatus.done { done += 1 }
            if status == PointStatus.skipped { skipped += 1 }
        }
        let activeIsPending = state.liveActivePointId.map { pointStatus(state, $0) == PointStatus.active } ?? false
        return PointCounts(total: all.count, done: done, skipped: skipped,
                           pending: max(0, all.count - done - skipped - (activeIsPending ? 1 : 0)))
    }

    // MARK: Migración y normalización

    /// Lleva la forma antigua de columnas (activeBlockId, totalPausedMs…) a la
    /// del cliente. Los campos ya presentes en la forma nueva ganan.
    static func normalizeLegacyShape(_ state: MeetingLiveState) -> MeetingLiveState {
        var raw = state.raw
        func alias(_ legacy: String, _ client: String) {
            let current = raw[client]
            if (current == nil || current == .null), let value = raw[legacy], value != .null {
                raw[client] = value
            }
        }
        alias("activeBlockId", "liveActiveBlockId")
        alias("activePointId", "liveActivePointId")
        alias("blockStartedAt", "activeBlockStartedAt")
        alias("sessionPausedAt", "pausedAt")
        alias("totalPausedMs", "accumulatedPausedMs")
        if raw["recordings"]?.arrayValue == nil, let legacy = raw["recordingsMeta"], legacy.arrayValue != nil {
            raw["recordings"] = legacy
        }
        for key in ["activeBlockId", "activePointId", "blockStartedAt", "sessionPausedAt", "totalPausedMs", "recordingsMeta", "blockElapsedBeforePauseMs"] {
            raw.removeValue(forKey: key)
        }
        return MeetingLiveState(raw: raw)
    }

    private static func inferActiveBlock(_ planner: Meeting, _ state: MeetingLiveState) -> String? {
        let list = blocks(planner)
        if let id = state.liveActiveBlockId, list.contains(where: { $0.id == id }) { return id }
        let completed = Set(state.completedBlockIds)
        let skipped = Set(state.skippedBlockIds)
        return list.first { !completed.contains($0.id) && !skipped.contains($0.id) }?.id
    }

    /// migrateLiveSessionState: completa un estado guardado con los valores por
    /// defecto y vuelve a anclar el bloque y el tema activos si la agenda cambió.
    static func migrate(_ planner: Meeting, _ persisted: MeetingLiveState?) -> MeetingLiveState {
        guard let persisted else { return defaultSession }
        let source = normalizeLegacyShape(persisted)
        var merged = defaultSession
        for (key, value) in source.raw { merged.raw[key] = value }
        merged.completedBlockIds = unique(source.completedBlockIds)
        merged.skippedBlockIds = unique(source.skippedBlockIds)
        merged.raw["recordings"] = source.raw["recordings"]?.arrayValue.map(PlannerJSON.array) ?? .array([])
        merged.raw["decisions"] = source.raw["decisions"]?.arrayValue.map(PlannerJSON.array) ?? .array([])
        merged.raw["tasks"] = source.raw["tasks"]?.arrayValue.map(PlannerJSON.array) ?? .array([])
        merged.raw["blockExtensions"] = source.raw["blockExtensions"]?.objectValue.map(PlannerJSON.object) ?? .object([:])
        merged.raw["recordingPromptsDismissed"] = source.raw["recordingPromptsDismissed"]?.objectValue.map(PlannerJSON.object) ?? .object([:])
        var statuses = seedPointStatuses(planner)
        for (id, status) in source.pointStatuses ?? [:] { statuses[id] = status }
        merged.pointStatuses = statuses

        if merged.status == Status.idle || merged.status == Status.completed {
            if merged.status == Status.completed { merged.liveActiveBlockId = nil }
            merged.liveActivePointId = nil
            return merged
        }

        let activeID = inferActiveBlock(planner, merged)
        let block = activeID.flatMap { id in blocks(planner).first { $0.id == id } }
        let persistedPoint = source.liveActivePointId
        let stillValid = block.map { block in
            points(block).contains { $0.id == persistedPoint } &&
                statuses[persistedPoint ?? ""] != PointStatus.done &&
                statuses[persistedPoint ?? ""] != PointStatus.skipped
        } ?? false
        merged.liveActiveBlockId = activeID
        merged.liveActivePointId = stillValid ? persistedPoint : firstPendingPointID(block, statuses)
        merged.activePointStartedAt = source.activePointStartedAt ?? source.activeBlockStartedAt
        merged.activePointAccumulatedPausedMs = source.double("activePointAccumulatedPausedMs") ?? 0
        return merged
    }

    /// Estado nuevo al iniciar la reunión: primer bloque y primer tema pendiente.
    static func createLiveSession(_ planner: Meeting, now: Double) -> MeetingLiveState {
        let first = blocks(planner).first
        let statuses = seedPointStatuses(planner)
        let sessionID = "session-\(Int64(now))"
        var state = defaultSession
        state.sessionId = sessionID
        state.plannerSessionId = planner.id.isEmpty ? nil : planner.id
        state.status = Status.running
        state.scheduledStartAt = orNull(planner.startTime).map(PlannerJSON.string) ?? .null
        state.sessionStartedAt = now
        state.sessionEndedAt = nil
        state.liveActiveBlockId = first?.id
        state.liveActivePointId = firstPendingPointID(first, statuses)
        state.activeBlockStartedAt = first == nil ? nil : now
        state.activePointStartedAt = first == nil ? nil : now
        state.pointStatuses = statuses
        state.decisions = blocks(planner).flatMap { block in
            (block.decisions ?? []).map { decision in
                var next = decision
                next.sessionId = sessionID
                next.blockId = block.id
                next.pointId = orNull(decision.pointId)
                next.timestamp = (decision.timestamp ?? 0) != 0 ? decision.timestamp : now
                return next
            }
        }
        return state
    }

    // MARK: Relojes

    static func elapsedSessionMs(_ state: MeetingLiveState, now: Double) -> Double {
        guard let started = state.sessionStartedAt, started != 0 else { return 0 }
        let paused = state.accumulatedPausedMs
        if (state.status == Status.completed || state.status == Status.interrupted), let ended = state.sessionEndedAt, ended != 0 {
            return max(0, ended - started - paused)
        }
        if state.status == Status.paused, let pausedAt = state.pausedAt, pausedAt != 0 {
            return max(0, pausedAt - started - paused)
        }
        return max(0, now - started - paused)
    }

    static func elapsedActiveBlockMs(_ state: MeetingLiveState, now: Double) -> Double {
        guard let started = state.activeBlockStartedAt, started != 0, state.liveActiveBlockId != nil else { return 0 }
        if state.status == Status.completed || state.status == Status.interrupted { return 0 }
        if state.status == Status.paused, let pausedAt = state.pausedAt, pausedAt != 0 {
            return max(0, pausedAt - started - state.activeBlockAccumulatedPausedMs)
        }
        return max(0, now - started - state.activeBlockAccumulatedPausedMs)
    }

    static func elapsedActivePointMs(_ state: MeetingLiveState, now: Double) -> Double {
        guard let started = state.activePointStartedAt, started != 0, state.liveActivePointId != nil else { return 0 }
        if state.status == Status.completed || state.status == Status.interrupted { return 0 }
        if state.status == Status.paused, let pausedAt = state.pausedAt, pausedAt != 0 {
            return max(0, pausedAt - started - state.activePointAccumulatedPausedMs)
        }
        return max(0, now - started - state.activePointAccumulatedPausedMs)
    }

    /// Tiempo planificado del bloque, con sus extensiones (15 min si no tiene duración).
    static func blockPlannedMs(_ block: MeetingBlock?, _ state: MeetingLiveState?) -> Double {
        guard let block else { return 0 }
        let stored = block.double("durationMinutes") ?? 0
        let base = stored.isFinite && stored != 0 ? stored : 15
        let extensionMinutes = state?.blockExtensions[block.id]?.extensionMinutes ?? 0
        return (base + extensionMinutes) * 60 * 1000
    }

    static func remainingActiveBlockMs(_ block: MeetingBlock?, _ state: MeetingLiveState, now: Double) -> Double {
        guard let block else { return 0 }
        return blockPlannedMs(block, state) - elapsedActiveBlockMs(state, now: now)
    }

    // MARK: Pausa y tiempo

    static func pause(_ state: MeetingLiveState, now: Double) -> MeetingLiveState {
        guard state.status == Status.running else { return state }
        var next = state
        next.status = Status.paused
        next.pausedAt = now
        return next
    }

    static func resume(_ state: MeetingLiveState, now: Double) -> MeetingLiveState {
        guard state.status == Status.paused, let pausedAt = state.pausedAt, pausedAt != 0 else { return state }
        let pause = max(0, now - pausedAt)
        var next = state
        next.status = Status.running
        next.pausedAt = nil
        next.accumulatedPausedMs = state.accumulatedPausedMs + pause
        next.activeBlockAccumulatedPausedMs = state.activeBlockAccumulatedPausedMs + pause
        next.activePointAccumulatedPausedMs = state.activePointAccumulatedPausedMs + pause
        return next
    }

    /// «+5 min»: suma minutos al bloque y le quita el «sin límite».
    static func extendBlock(_ state: MeetingLiveState, blockID: String?, minutes: Double = 5) -> MeetingLiveState {
        guard let blockID, !blockID.isEmpty else { return state }
        var next = state
        var extensions = state.blockExtensions
        let previous = extensions[blockID] ?? BlockExtension(extensionMinutes: 0, isUnlimited: false)
        extensions[blockID] = BlockExtension(extensionMinutes: previous.extensionMinutes + minutes, isUnlimited: false)
        next.blockExtensions = extensions
        return next
    }

    /// «Sin límite» para el bloque.
    static func setUnlimited(_ state: MeetingLiveState, blockID: String?) -> MeetingLiveState {
        guard let blockID, !blockID.isEmpty else { return state }
        var next = state
        var extensions = state.blockExtensions
        var previous = extensions[blockID] ?? BlockExtension(extensionMinutes: 0, isUnlimited: false)
        previous.isUnlimited = true
        extensions[blockID] = previous
        next.blockExtensions = extensions
        return next
    }

    /// Marca un tema («active» se guarda como «pending»).
    static func setPointStatus(_ state: MeetingLiveState, pointID: String?, status: String) -> MeetingLiveState {
        guard let pointID, !pointID.isEmpty, PointStatus.all.contains(status) else { return state }
        var next = state
        var statuses = state.pointStatuses ?? [:]
        statuses[pointID] = status == PointStatus.active ? PointStatus.pending : status
        next.pointStatuses = statuses
        return next
    }

    /// Siguiente tema pendiente después del actual; si no queda ninguno, los
    /// anteriores que sigan pendientes (nunca se salta un tema en silencio).
    static func nextUnhandledPoint(_ block: MeetingBlock?, currentPointID: String?, statuses: [String: String]) -> MeetingPoint? {
        let list = points(block)
        let currentIndex = list.firstIndex { $0.id == currentPointID }
        let start = currentIndex.map { $0 + 1 } ?? 0
        func isPending(_ point: MeetingPoint) -> Bool {
            let status = statuses[point.id]
            return point.id != currentPointID && status != PointStatus.done && status != PointStatus.skipped
        }
        return list[min(start, list.count)...].first(where: isPending) ?? list[..<min(start, list.count)].first(where: isPending)
    }

    private static func currentPauseDuration(_ state: MeetingLiveState, now: Double) -> Double {
        guard state.status == Status.paused, let pausedAt = state.pausedAt, pausedAt != 0 else { return 0 }
        return max(0, now - pausedAt)
    }

    private static func move(_ state: MeetingLiveState, to block: MeetingBlock?, now: Double, statuses: [String: String]) -> MeetingLiveState {
        guard let block else { return state }
        let movingWhilePaused = state.status == Status.paused
        let pauseBeforeMove = currentPauseDuration(state, now: now)
        var next = state
        next.liveActiveBlockId = block.id
        next.liveActivePointId = firstPendingPointID(block, statuses)
        next.activeBlockStartedAt = now
        next.activePointStartedAt = now
        next.activeBlockAccumulatedPausedMs = 0
        next.activePointAccumulatedPausedMs = 0
        next.accumulatedPausedMs = state.accumulatedPausedMs + pauseBeforeMove
        if movingWhilePaused { next.pausedAt = now }
        next.pointStatuses = statuses
        return next
    }

    private static func allPointsHandled(_ block: MeetingBlock, _ statuses: [String: String]) -> Bool {
        let list = points(block)
        return list.isEmpty || list.allSatisfy { statuses[$0.id] == PointStatus.done || statuses[$0.id] == PointStatus.skipped }
    }

    /// Una reunión en curso siempre tiene bloque activo: si el puntero se
    /// perdió, vuelve al primer bloque ni completado ni saltado. nil si no queda.
    static func reanchorActiveBlock(_ planner: Meeting, _ state: MeetingLiveState, now: Double) -> MeetingLiveState? {
        let completed = Set(state.completedBlockIds)
        let skipped = Set(state.skippedBlockIds)
        guard let fallback = blocks(planner).first(where: { !completed.contains($0.id) && !skipped.contains($0.id) }) else { return nil }
        return move(state, to: fallback, now: now, statuses: state.pointStatuses ?? [:])
    }

    private static func isClosed(_ state: MeetingLiveState) -> Bool {
        state.status == Status.completed || state.status == Status.interrupted
    }

    /// Acción principal: marca el tema como tratado y pasa al siguiente tema,
    /// al siguiente bloque o termina la reunión en el último.
    static func advance(_ planner: Meeting, _ state: MeetingLiveState, now: Double) -> MeetingLiveState {
        guard !isClosed(state) else { return state }
        let list = blocks(planner)
        guard let index = list.firstIndex(where: { $0.id == state.liveActiveBlockId }) else {
            return reanchorActiveBlock(planner, state, now: now) ?? complete(state, now: now)
        }
        let block = list[index]
        var statuses = state.pointStatuses ?? [:]
        if let current = state.liveActivePointId {
            statuses[current] = PointStatus.done
            if let nextPoint = nextUnhandledPoint(block, currentPointID: current, statuses: statuses) {
                var next = state
                next.liveActivePointId = nextPoint.id
                next.activePointStartedAt = now
                next.activePointAccumulatedPausedMs = 0
                next.pointStatuses = statuses
                return next
            }
        } else if let first = firstPendingPointID(block, statuses) {
            var next = state
            next.liveActivePointId = first
            next.activePointStartedAt = now
            next.activePointAccumulatedPausedMs = 0
            next.pointStatuses = statuses
            return next
        }
        var base = state
        if allPointsHandled(block, statuses) { base.completedBlockIds = unique(state.completedBlockIds + [block.id]) }
        base.pointStatuses = statuses
        base.liveActivePointId = nil
        base.activePointStartedAt = nil
        guard index + 1 < list.count else { return complete(base, now: now) }
        return move(base, to: list[index + 1], now: now, statuses: statuses)
    }

    /// «Saltar tema»: lo marca saltado y sigue igual que `advance`.
    static func skipPoint(_ planner: Meeting, _ state: MeetingLiveState, now: Double) -> MeetingLiveState {
        guard let current = state.liveActivePointId else { return skipBlock(planner, state, now: now) }
        let list = blocks(planner)
        guard let index = list.firstIndex(where: { $0.id == state.liveActiveBlockId }) else {
            return reanchorActiveBlock(planner, state, now: now) ?? state
        }
        let block = list[index]
        var statuses = state.pointStatuses ?? [:]
        statuses[current] = PointStatus.skipped
        if let nextPoint = nextUnhandledPoint(block, currentPointID: current, statuses: statuses) {
            var next = state
            next.liveActivePointId = nextPoint.id
            next.activePointStartedAt = now
            next.activePointAccumulatedPausedMs = 0
            next.pointStatuses = statuses
            return next
        }
        var base = state
        base.pointStatuses = statuses
        if allPointsHandled(block, statuses) { base.completedBlockIds = unique(state.completedBlockIds + [block.id]) }
        base.liveActivePointId = nil
        base.activePointStartedAt = nil
        guard index + 1 < list.count else { return complete(base, now: now) }
        return move(base, to: list[index + 1], now: now, statuses: statuses)
    }

    /// Da el bloque por completado y pasa al siguiente.
    static func advanceToNextBlock(_ planner: Meeting, _ state: MeetingLiveState, now: Double) -> MeetingLiveState {
        guard !isClosed(state) else { return state }
        let list = blocks(planner)
        guard let index = list.firstIndex(where: { $0.id == state.liveActiveBlockId }) else {
            return reanchorActiveBlock(planner, state, now: now) ?? complete(state, now: now)
        }
        var base = state
        base.completedBlockIds = unique(state.completedBlockIds + [list[index].id])
        base.liveActivePointId = nil
        guard index + 1 < list.count else { return complete(base, now: now) }
        return move(base, to: list[index + 1], now: now, statuses: base.pointStatuses ?? [:])
    }

    /// «Saltar bloque».
    static func skipBlock(_ planner: Meeting, _ state: MeetingLiveState, now: Double) -> MeetingLiveState {
        guard !isClosed(state) else { return state }
        let list = blocks(planner)
        guard let index = list.firstIndex(where: { $0.id == state.liveActiveBlockId }) else {
            return reanchorActiveBlock(planner, state, now: now) ?? complete(state, now: now)
        }
        var base = state
        if let current = state.liveActiveBlockId { base.skippedBlockIds = unique(state.skippedBlockIds + [current]) }
        base.liveActivePointId = nil
        guard index + 1 < list.count else { return complete(base, now: now) }
        return move(base, to: list[index + 1], now: now, statuses: base.pointStatuses ?? [:])
    }

    static func complete(_ state: MeetingLiveState, now: Double) -> MeetingLiveState {
        let pause = currentPauseDuration(state, now: now)
        var next = state
        next.status = Status.completed
        next.sessionEndedAt = now
        next.liveActiveBlockId = nil
        next.liveActivePointId = nil
        next.activeBlockStartedAt = nil
        next.pausedAt = nil
        next.accumulatedPausedMs = state.accumulatedPausedMs + pause
        return next
    }

    /// Cómo se llegó a confirmar «Terminar reunión».
    enum FinishMode: String {
        /// Botón principal en el último tema o bloque (lo marca tratado).
        case advance
        /// «Saltar tema» en el último tema (lo marca saltado).
        case skipPoint = "skip-point"
        /// «Saltar bloque» en el último bloque.
        case skipBlock = "skip-block"
        /// «Terminar reunión» desde el menú (no cambia nada más).
        case finish
    }

    /// Termina la reunión después de la confirmación; siempre queda completada.
    static func finish(_ mode: FinishMode, _ planner: Meeting, _ state: MeetingLiveState, now: Double) -> MeetingLiveState {
        var next = state
        switch mode {
        case .advance: next = advance(planner, state, now: now)
        case .skipPoint: next = skipPoint(planner, state, now: now)
        case .skipBlock: next = skipBlock(planner, state, now: now)
        case .finish: break
        }
        return next.status == Status.completed ? next : complete(next, now: now)
    }

    /// La reunión se cortó (por ejemplo, se cerró la app a medias).
    static func interrupt(_ state: MeetingLiveState, now: Double) -> MeetingLiveState {
        let pause = currentPauseDuration(state, now: now)
        var next = state
        next.status = Status.interrupted
        next.sessionEndedAt = now
        next.pausedAt = nil
        next.accumulatedPausedMs = state.accumulatedPausedMs + pause
        next.activeBlockAccumulatedPausedMs = state.activeBlockAccumulatedPausedMs + pause
        return next
    }

    /// Retoma una reunión interrumpida: el tiempo cortado cuenta como pausa.
    static func resumeInterrupted(_ state: MeetingLiveState, now: Double) -> MeetingLiveState {
        guard state.status == Status.interrupted else { return state }
        let gap = state.sessionEndedAt.map { max(0, now - $0) } ?? 0
        var next = state
        next.status = Status.running
        next.sessionEndedAt = nil
        next.accumulatedPausedMs = state.accumulatedPausedMs + gap
        next.activeBlockAccumulatedPausedMs = state.activeBlockAccumulatedPausedMs + gap
        next.activePointAccumulatedPausedMs = state.activePointAccumulatedPausedMs + gap
        return next
    }

    /// Reabre una reunión terminada o interrumpida. El tiempo cerrada cuenta
    /// como pausa; sigue en el primer bloque pendiente o, si no queda, en el último.
    static func reopen(_ planner: Meeting, _ state: MeetingLiveState, now: Double) -> MeetingLiveState {
        guard isClosed(state) else { return state }
        let list = blocks(planner)
        guard !list.isEmpty else { return state }
        let closed = state.sessionEndedAt.map { max(0, now - $0) } ?? 0
        var base = state
        base.status = Status.running
        base.sessionEndedAt = nil
        base.pausedAt = nil
        base.accumulatedPausedMs = state.accumulatedPausedMs + closed
        if state.status == Status.interrupted, list.contains(where: { $0.id == state.liveActiveBlockId }) {
            base.activeBlockAccumulatedPausedMs = state.activeBlockAccumulatedPausedMs + closed
            base.activePointAccumulatedPausedMs = state.activePointAccumulatedPausedMs + closed
            return base
        }
        let completed = Set(base.completedBlockIds)
        let skipped = Set(base.skippedBlockIds)
        let target = list.first { !completed.contains($0.id) && !skipped.contains($0.id) } ?? list[list.count - 1]
        return move(base, to: target, now: now, statuses: base.pointStatuses ?? [:])
    }

    // MARK: Contenido

    static func addRecording(_ state: MeetingLiveState, _ recording: MeetingRecording) -> MeetingLiveState {
        var next = state
        next.recordings = (state.recordings ?? []) + [recording]
        return next
    }

    /// Guarda una grabación terminada (reemplaza la del mismo id).
    static func saveFinalizedRecording(_ state: MeetingLiveState, _ recording: MeetingRecording) -> MeetingLiveState {
        var next = state
        var list = state.recordings ?? []
        if let index = list.firstIndex(where: { $0.id == recording.id }) {
            list[index] = recording
        } else {
            list.append(recording)
        }
        next.recordings = list
        return next
    }

    static func renameRecording(_ state: MeetingLiveState, id: String, name: String) -> MeetingLiveState {
        guard !id.isEmpty, !name.isEmpty else { return state }
        var next = state
        next.recordings = (state.recordings ?? []).map { recording in
            guard recording.id == id else { return recording }
            var renamed = recording
            renamed.name = name
            return renamed
        }
        return next
    }

    static func deleteRecording(_ state: MeetingLiveState, id: String) -> MeetingLiveState {
        guard !id.isEmpty else { return state }
        var next = state
        next.recordings = (state.recordings ?? []).filter { $0.id != id }
        return next
    }

    static func addDecision(_ state: MeetingLiveState, _ decision: MeetingDecision) -> MeetingLiveState {
        var next = state
        next.decisions = (state.decisions ?? []) + [decision]
        return next
    }

    static func addTask(_ state: MeetingLiveState, _ task: PlannerJSON) -> MeetingLiveState {
        var next = state
        next.tasks = state.tasks + [task]
        return next
    }

    /// Término estimado «HH:MM»: lo planificado más las extensiones.
    static func estimatedEndTime(_ planner: Meeting, _ state: MeetingLiveState) -> String {
        let planned = Double(TimeEngine.totalCalculatedDuration(planner))
        let extensions = state.blockExtensions.values.reduce(0.0) { $0 + $1.extensionMinutes }
        return TimeEngine.meetingClockAfter(planner, minutes: planned + extensions)
    }

    /// «point:<id>» o «block:<id>» del tema o bloque en curso.
    static func recordingContextKey(_ state: MeetingLiveState) -> String? {
        if let point = state.liveActivePointId { return "point:\(point)" }
        if let block = state.liveActiveBlockId { return "block:\(block)" }
        return nil
    }

    static func dismissRecordingPrompt(_ state: MeetingLiveState) -> MeetingLiveState {
        guard let key = recordingContextKey(state) else { return state }
        var next = state
        var dismissed = state.recordingPromptsDismissed
        dismissed[key] = true
        next.recordingPromptsDismissed = dismissed
        return next
    }

    static func dismissBlockRecordingPrompt(_ state: MeetingLiveState, blockID: String) -> MeetingLiveState {
        guard !blockID.isEmpty else { return state }
        let key = state.liveActivePointId.map { "point:\($0)" } ?? "block:\(blockID)"
        var next = state
        var dismissed = state.recordingPromptsDismissed
        dismissed[key] = true
        next.recordingPromptsDismissed = dismissed
        return next
    }
}

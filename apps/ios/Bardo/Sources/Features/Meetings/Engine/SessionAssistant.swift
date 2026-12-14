import Foundation

/// Port de activity-app/src/planner/session-assistant-engine.js: el reloj del
/// bloque, el aviso de 5 minutos, la acción principal y el resumen final.
/// Todo se calcula por bloque; el tema activo nunca cambia el reloj.
nonisolated enum SessionAssistant {
    enum Event: String {
        case sessionUpcoming = "SESSION_UPCOMING"
        case sessionStarted = "SESSION_STARTED"
        case blockStarted = "BLOCK_STARTED"
        case block5MinRemaining = "BLOCK_5_MIN_REMAINING"
        case blockTimeExpired = "BLOCK_TIME_EXPIRED"
        case blockExtended = "BLOCK_EXTENDED"
        case blockUnlimited = "BLOCK_UNLIMITED"
        case blockCompleted = "BLOCK_COMPLETED"
        case blockSkipped = "BLOCK_SKIPPED"
        case pointStarted = "POINT_STARTED"
        case pointCompleted = "POINT_COMPLETED"
        case pointSkipped = "POINT_SKIPPED"
        case sessionPaused = "SESSION_PAUSED"
        case sessionInterrupted = "SESSION_INTERRUPTED"
        case sessionResumed = "SESSION_RESUMED"
        case sessionCompleted = "SESSION_COMPLETED"
    }

    /// formatMsToClock: «04:12», «01:02:30», «-00:05» o «+02:30».
    static func formatMsToClock(_ ms: Double, showPositiveSign: Bool = false) -> String {
        guard ms.isFinite else { return "00:00" }
        let negative = ms < 0
        let seconds = Int((abs(ms) / 1000).rounded(.down))
        let hours = seconds / 3600, minutes = (seconds % 3600) / 60, rest = seconds % 60
        let prefix = negative ? "-" : (showPositiveSign ? "+" : "")
        if hours > 0 { return String(format: "%@%02d:%02d:%02d", prefix, hours, minutes, rest) }
        return String(format: "%@%02d:%02d", prefix, minutes, rest)
    }

    /// formatMinutesToClock: 75 → «01:15».
    static func formatMinutesToClock(_ minutes: Int) -> String {
        String(format: "%02d:%02d", minutes / 60, minutes % 60)
    }

    /// Minutos que faltan para el inicio (negativo si ya debía empezar).
    static func minutesUntilMeeting(_ meeting: Meeting, now: Double) -> Int? {
        guard plannerNonEmpty(meeting.date) != nil, plannerNonEmpty(meeting.startTime) != nil,
              let start = MeetingTime.startMillis(meeting) else { return nil }
        return Int((start / 60_000).rounded(.down)) - Int((now / 60_000).rounded(.down))
    }

    /// Entre 60 min después y 30 min antes del inicio.
    static func isSessionUpcoming(_ meeting: Meeting, now: Double) -> Bool {
        guard let minutes = minutesUntilMeeting(meeting, now: now) else { return false }
        return minutes >= -60 && minutes <= 30
    }

    struct Evaluation {
        var event: Event?
        var activeBlock: MeetingBlock?
        var activePoint: MeetingPoint?
        var elapsedBlockMs: Double = 0
        var remainingBlockMs: Double = 0
        var is5MinWarning = false
        var isExpired = false
        var isUnlimited = false
        var overtimeMs: Double = 0
        var extensionMinutes: Double = 0
    }

    /// evaluateSessionAssistant.
    static func evaluate(_ planner: Meeting, _ state: MeetingLiveState?, now: Double) -> Evaluation {
        typealias Status = SessionRunner.Status
        guard let state, state.status != Status.idle else {
            return Evaluation(event: isSessionUpcoming(planner, now: now) ? .sessionUpcoming : nil)
        }
        if state.status == Status.completed { return Evaluation(event: .sessionCompleted) }
        if state.status == Status.interrupted { return Evaluation(event: .sessionInterrupted) }
        guard let block = SessionRunner.activeBlock(planner, state) else { return Evaluation(event: nil) }
        let point = SessionRunner.activePoint(planner, state)
        let elapsed = SessionRunner.elapsedActiveBlockMs(state, now: now)
        let remaining = SessionRunner.remainingActiveBlockMs(block, state, now: now)
        let extensionInfo = state.blockExtensions[block.id]
        let unlimited = extensionInfo?.isUnlimited ?? false
        let extensionMinutes = extensionInfo?.extensionMinutes ?? 0
        let warning = !unlimited && remaining > 0 && remaining <= 5 * 60 * 1000
        let expired = !unlimited && remaining <= 0
        let overtime = remaining < 0 ? abs(remaining) : 0
        var result = Evaluation(event: nil, activeBlock: block, activePoint: point, elapsedBlockMs: elapsed,
                                remainingBlockMs: remaining, is5MinWarning: warning, isExpired: expired,
                                isUnlimited: unlimited, overtimeMs: overtime, extensionMinutes: extensionMinutes)
        if state.status == Status.paused {
            result.event = .sessionPaused
            result.is5MinWarning = false
            return result
        }
        var event: Event = point != nil ? .pointStarted : .blockStarted
        if unlimited { event = .blockUnlimited }
        else if expired { event = .blockTimeExpired }
        else if extensionMinutes > 0 { event = .blockExtended }
        else if warning { event = .block5MinRemaining }
        result.event = event
        return result
    }

    struct PrimaryAction {
        enum Key: String { case next, finish, resume, pause }
        enum Target: String { case point, block, session }
        var key: Key
        var label: String
        var target: Target?
        var nextBlock: MeetingBlock?
        var nextPoint: MeetingPoint?
    }

    /// La única acción principal en vivo, igual a lo que hará `advance`:
    /// «Siguiente tema», «Siguiente bloque» / «Terminar descanso» o «Terminar
    /// reunión» (hay que confirmarla). Sin bloque activo nunca hay callejón sin salida.
    static func primaryAction(_ planner: Meeting, _ state: MeetingLiveState) -> PrimaryAction {
        let list = SessionRunner.blocks(planner)
        guard let block = SessionRunner.activeBlock(planner, state) else {
            let completed = Set(state.completedBlockIds)
            let skipped = Set(state.skippedBlockIds)
            if let pending = list.first(where: { !completed.contains($0.id) && !skipped.contains($0.id) }) {
                return PrimaryAction(key: .next, label: "Ir al bloque pendiente", target: .block, nextBlock: pending)
            }
            return PrimaryAction(key: .finish, label: "Terminar reunión", target: .session)
        }
        let point = SessionRunner.activePoint(planner, state)
        var statuses = state.pointStatuses ?? [:]
        if let point { statuses[point.id] = SessionRunner.PointStatus.done }
        if let next = SessionRunner.nextUnhandledPoint(block, currentPointID: point?.id, statuses: statuses) {
            return PrimaryAction(key: .next, label: "Siguiente tema", target: .point, nextPoint: next)
        }
        if let index = list.firstIndex(where: { $0.id == block.id }), index + 1 < list.count {
            let label = TimeEngine.isBreakBlock(block) ? "Terminar descanso" : "Siguiente bloque"
            return PrimaryAction(key: .next, label: label, target: .block, nextBlock: list[index + 1])
        }
        return PrimaryAction(key: .finish, label: "Terminar reunión", target: .session)
    }

    struct BlockClock: Hashable {
        enum Mode: String { case elapsed, unlimited, remaining, overtime }
        var mode: Mode
        var ms: Double
        var label: String
        var isWarning: Bool
        var isPaused: Bool
    }

    /// Reloj del bloque en el dock: «Quedan 4:12», «+2:30», «Sin límite · 12:30»
    /// o, sin bloque, el tiempo de la reunión. Quieto en pausa.
    static func blockClock(_ planner: Meeting, _ state: MeetingLiveState, now: Double) -> BlockClock {
        let paused = state.status == SessionRunner.Status.paused
        guard let block = SessionRunner.activeBlock(planner, state) else {
            let elapsed = SessionRunner.elapsedSessionMs(state, now: now)
            return BlockClock(mode: .elapsed, ms: elapsed, label: formatMsToClock(elapsed), isWarning: false, isPaused: paused)
        }
        if state.blockExtensions[block.id]?.isUnlimited == true {
            let elapsed = SessionRunner.elapsedActiveBlockMs(state, now: now)
            return BlockClock(mode: .unlimited, ms: elapsed, label: "Sin límite · \(formatMsToClock(elapsed))", isWarning: false, isPaused: paused)
        }
        let remaining = SessionRunner.remainingActiveBlockMs(block, state, now: now)
        if remaining >= 0 {
            return BlockClock(mode: .remaining, ms: remaining, label: "Quedan \(formatMsToClock(remaining))",
                              isWarning: remaining <= 60 * 1000, isPaused: paused)
        }
        return BlockClock(mode: .overtime, ms: -remaining, label: "+\(formatMsToClock(-remaining))", isWarning: true, isPaused: paused)
    }

    /// Instante en que termina el bloque activo (con extensiones), para
    /// `Text(timerInterval:)`, notificaciones y la actividad en vivo. nil en
    /// pausa, sin límite o sin bloque.
    static func blockEndDate(_ planner: Meeting, _ state: MeetingLiveState, now: Double) -> Date? {
        guard state.status == SessionRunner.Status.running,
              let block = SessionRunner.activeBlock(planner, state),
              state.blockExtensions[block.id]?.isUnlimited != true else { return nil }
        let remaining = SessionRunner.remainingActiveBlockMs(block, state, now: now)
        return PlannerClock.date(now + remaining)
    }

    /// Aviso único por bloque: «⏱ Quedan 5 min en «Bloque».».
    static func fiveMinuteWarningText(_ block: MeetingBlock) -> String {
        "⏱ Quedan 5 min en «\(block.title ?? "")»."
    }

    // MARK: Contexto del dock

    struct ContextDetails {
        var evaluation: Evaluation
        var activeBlockIndex: Int
        var activePointIndex: Int
        var totalBlocksCount: Int
        var totalPointsInBlock: Int
        var blockProgressLabel: String
        var pointProgressLabel: String?
        var isLastBlock: Bool
        var isPaused: Bool
        var isExtended: Bool
        /// running | paused | expired | warning | extended | unlimited
        var stateVariant: String
        var stateTitle: String
        var blockTitle: String
        var activeBlockDescription: String
        var activePointDescription: String
        var contextualHelperText: String
        var estimatedEndTime: String
        var estimatedEndDisplay: String
        var sessionElapsedMs: Double
        var sessionPlannedMinutes: Int
        var sessionProgressPercent: Int
        var blockProgressPercent: Int
        var pointCounts: SessionRunner.PointCounts
        var primaryAction: PrimaryAction
        var secondaryAction: PrimaryAction
        var nextAction: PrimaryAction
        var showInitialRecordingPrompt: Bool
        var hasRecording: Bool
        var canSkipPoint: Bool
    }

    /// getAssistantContextDetails: todo lo que muestra el dock en vivo.
    static func contextDetails(_ planner: Meeting, _ state: MeetingLiveState, now: Double) -> ContextDetails {
        let evaluation = evaluate(planner, state, now: now)
        let list = SessionRunner.blocks(planner)
        let block = evaluation.activeBlock
        let point = evaluation.activePoint
        let blockIndex = block.flatMap { block in list.firstIndex { $0.id == block.id } } ?? -1
        let points = block?.subpoints ?? []
        let pointIndex = point.flatMap { point in points.firstIndex { $0.id == point.id } } ?? -1
        let next = primaryAction(planner, state)
        let counts = SessionRunner.pointCounts(planner, state)
        let paused = state.status == SessionRunner.Status.paused
        let extensionMinutes = evaluation.extensionMinutes
        let extended = extensionMinutes > 0 && !evaluation.isUnlimited && !evaluation.isExpired

        let estimated = SessionRunner.estimatedEndTime(planner, state)
        let totalExtensions = state.blockExtensions.values.reduce(0.0) { $0 + $1.extensionMinutes }
        let endDisplay = totalExtensions > 0
            ? "Fin estimado \(estimated) · +\(Int(totalExtensions)) min"
            : "Fin estimado \(estimated)"
        let elapsed = SessionRunner.elapsedSessionMs(state, now: now)
        let plannedMinutes = TimeEngine.totalCalculatedDuration(planner)
        let totalPlannedMs = max(Double(plannedMinutes) * 60 * 1000, 1)
        let sessionPercent = min(Int(PlannerClock.jsRound(elapsed / totalPlannedMs * 100)), 100)
        let blockPlanned = max(SessionRunner.blockPlannedMs(block, state), 1)
        let blockPercent = min(Int(PlannerClock.jsRound(evaluation.elapsedBlockMs / blockPlanned * 100)), 100)

        let contextKey = SessionRunner.recordingContextKey(state)
        let recordings = state.recordings ?? []
        let hasRecording = recordings.contains { recording in
            if let point { return recording.pointId == point.id }
            return SessionRunner.orNull(recording.pointId) == nil && recording.blockId == block?.id
        }
        let promptDismissed = contextKey.map { state.recordingPromptsDismissed[$0] == true } ?? false
        let anyDismissed = !state.recordingPromptsDismissed.isEmpty
        let showPrompt = block != nil && !TimeEngine.isBreakBlock(block) && recordings.isEmpty && !anyDismissed && !promptDismissed && !paused

        var variant = "running"
        var helper = "\(block?.durationMinutes ?? 0) min planificados para el bloque"
        var primary = next
        var secondary = PrimaryAction(key: .pause, label: "Pausar")
        if paused {
            variant = "paused"
            helper = "La reunión está en pausa: el tiempo está detenido."
            primary = PrimaryAction(key: .resume, label: "Reanudar")
            secondary = next
        } else if evaluation.isExpired {
            variant = "expired"
            helper = point.map { "Se acabó el tiempo del bloque. El tema «\($0.title ?? "")» sigue activo." }
                ?? "Se acabó el tiempo del bloque. Puedes sumarle minutos o seguir."
        } else if evaluation.is5MinWarning {
            variant = "warning"
            helper = "Quedan menos de 5 minutos en este bloque."
        } else if extended {
            variant = "extended"
            helper = "Se sumaron \(Int(extensionMinutes)) min al bloque"
        } else if evaluation.isUnlimited {
            variant = "unlimited"
            helper = "Este bloque continúa sin límite de tiempo."
        }

        return ContextDetails(
            evaluation: evaluation,
            activeBlockIndex: blockIndex,
            activePointIndex: pointIndex,
            totalBlocksCount: list.count,
            totalPointsInBlock: points.count,
            blockProgressLabel: blockIndex >= 0 ? "Bloque \(blockIndex + 1) de \(list.count)" : "Reunión en curso",
            pointProgressLabel: pointIndex >= 0 ? "Tema \(pointIndex + 1) de \(points.count)" : nil,
            isLastBlock: blockIndex >= 0 && blockIndex == list.count - 1,
            isPaused: paused,
            isExtended: extended,
            stateVariant: variant,
            stateTitle: SessionRunner.orNull(point?.title) ?? SessionRunner.orNull(block?.title) ?? "Reunión en curso",
            blockTitle: block?.title ?? "",
            activeBlockDescription: block?.introDesc ?? "",
            activePointDescription: SessionRunner.orNull(point?.description) ?? "",
            contextualHelperText: helper,
            estimatedEndTime: estimated,
            estimatedEndDisplay: endDisplay,
            sessionElapsedMs: elapsed,
            sessionPlannedMinutes: plannedMinutes,
            sessionProgressPercent: sessionPercent,
            blockProgressPercent: blockPercent,
            pointCounts: counts,
            primaryAction: primary,
            secondaryAction: secondary,
            nextAction: next,
            showInitialRecordingPrompt: showPrompt,
            hasRecording: hasRecording,
            canSkipPoint: point != nil
        )
    }

    // MARK: Resumen

    struct RecordingGroup {
        struct PointGroup {
            var point: MeetingPoint
            var recordings: [MeetingRecording]
        }
        var blockID: String
        var blockTitle: String
        var pointGroups: [PointGroup]
        var blockFallbackRecordings: [MeetingRecording]
    }

    struct Recap {
        var title: String
        var date: String
        var host: String
        var status: String
        var isInterrupted: Bool
        var isCompleted: Bool
        var statusLabel: String
        var recapDescription: String
        var actualDurationMinutes: Int
        var plannedDurationMinutes: Int
        var leftOpen: Bool
        var sessionStartedAt: Double?
        var timeEffectiveLabel: String
        var timeEffectiveSubtext: String
        var completedCount: Int
        var skippedCount: Int
        var totalBlocksCount: Int
        var blocksProgressSubtext: String
        var totalPointsCount: Int
        var completedPointsCount: Int
        var skippedPointsCount: Int
        var pointsProgressSubtext: String
        var extensionsCount: Int
        var recordings: [MeetingRecording]
        var groupedRecordings: [RecordingGroup]
        var totalRecordedMinutes: Int
        var totalRecordedDurationMs: Double
        var decisions: [MeetingDecision]
        var tasks: [PlannerJSON]
    }

    /// computeSessionRecap: lo que muestra el resumen al terminar.
    static func recap(_ planner: Meeting, _ state: MeetingLiveState, now: Double = PlannerClock.nowMs) -> Recap {
        let list = SessionRunner.blocks(planner)
        let schedulePlanned = TimeEngine.plannedSchedule(planner).plannedMinutes
        let planned = schedulePlanned > 0 ? schedulePlanned : TimeEngine.totalCalculatedDuration(planner)
        let actualMs = SessionRunner.elapsedSessionMs(state, now: state.sessionEndedAt ?? now)
        let actual = Int(PlannerClock.jsRound(actualMs / 60_000))
        let interrupted = state.status == SessionRunner.Status.interrupted
        let counts = SessionRunner.pointCounts(planner, state)
        let extensions = state.blockExtensions.values.filter { $0.extensionMinutes > 0 || $0.isUnlimited }.count
        let recordings = state.recordings ?? []
        let recordedMs = recordings.reduce(0.0) { $0 + ($1.durationMs ?? 0) }

        var groups: [RecordingGroup] = list.compactMap { block in
            let blockRecordings = recordings.filter { $0.blockId == block.id }
            let pointGroups = (block.subpoints ?? []).map { point in
                RecordingGroup.PointGroup(point: point, recordings: blockRecordings.filter { $0.pointId == point.id })
            }.filter { !$0.recordings.isEmpty }
            let fallback = blockRecordings.filter { SessionRunner.orNull($0.pointId) == nil }
            guard !pointGroups.isEmpty || !fallback.isEmpty else { return nil }
            return RecordingGroup(blockID: block.id, blockTitle: block.title ?? "", pointGroups: pointGroups, blockFallbackRecordings: fallback)
        }
        // Los cambios en la agenda no esconden audios cuyo tema o bloque ya no existe.
        let shown = Set(groups.flatMap { $0.blockFallbackRecordings.map(\.id) + $0.pointGroups.flatMap { $0.recordings.map(\.id) } })
        let unassigned = recordings.filter { !shown.contains($0.id) }
        if !unassigned.isEmpty {
            groups.append(RecordingGroup(blockID: "legacy-unassigned-audio", blockTitle: "Audios de temas anteriores",
                                         pointGroups: [], blockFallbackRecordings: unassigned))
        }
        let completedCount = state.completedBlockIds.count
        return Recap(
            title: SessionRunner.orNull(planner.title) ?? "Reunión",
            date: planner.date ?? "",
            host: planner.hostName ?? "",
            status: state.status ?? SessionRunner.Status.completed,
            isInterrupted: interrupted,
            isCompleted: state.status == SessionRunner.Status.completed,
            statusLabel: interrupted ? "Interrumpida" : "Terminada",
            recapDescription: interrupted ? "El avance quedó guardado en el bloque y el tema donde se detuvo." : "",
            actualDurationMinutes: actual,
            plannedDurationMinutes: planned,
            leftOpen: TimeEngine.wasMeetingLeftOpen(actualMinutes: Double(actual), plannedMinutes: Double(planned)),
            sessionStartedAt: state.sessionStartedAt,
            timeEffectiveLabel: interrupted ? "Tiempo transcurrido" : "Duración real",
            timeEffectiveSubtext: "de \(planned) min planificados",
            completedCount: completedCount,
            skippedCount: state.skippedBlockIds.count,
            totalBlocksCount: list.count,
            blocksProgressSubtext: "\(completedCount) de \(list.count) bloques completados",
            totalPointsCount: counts.total,
            completedPointsCount: counts.done,
            skippedPointsCount: counts.skipped,
            pointsProgressSubtext: "\(counts.done) de \(counts.total) temas tratados",
            extensionsCount: extensions,
            recordings: recordings,
            groupedRecordings: groups,
            totalRecordedMinutes: Int(PlannerClock.jsRound(recordedMs / 60_000)),
            totalRecordedDurationMs: recordedMs,
            decisions: state.decisions ?? [],
            tasks: state.tasks
        )
    }
}

/// Port de session-transition-guard.js: una transición en vivo a la vez. Un
/// segundo toque mientras otra está en curso se ignora (no se encola), así un
/// doble toque nunca avanza dos temas.
@MainActor
final class SessionTransitionGuard {
    private(set) var isActive = false

    /// Ejecuta `operation` si no hay otra en curso; si la hay, devuelve nil sin ejecutarla.
    @discardableResult
    func run<T>(_ operation: () async throws -> T) async rethrows -> T? {
        guard !isActive else { return nil }
        isActive = true
        defer { isActive = false }
        return try await operation()
    }
}

import Foundation

/// Reglas puras de la reunión en vivo que no están en los motores portados:
/// el texto de «¿Terminar la reunión?», la reunión que quedó abierta, el
/// contenido de la actividad en vivo y los avisos programados del bloque.
nonisolated enum MeetingLiveRules {
    // MARK: Terminar

    /// Temas sin tratar que quedarán al terminar con ese modo (el tema activo
    /// queda pendiente solo al terminar desde el menú o al saltar el bloque).
    static func pendingTopicsAtFinish(_ planner: Meeting, _ state: MeetingLiveState, mode: SessionRunner.FinishMode) -> Int {
        let counts = SessionRunner.pointCounts(planner, state)
        let activeCounts = (mode == .finish || mode == .skipBlock) && state.liveActivePointId != nil ? 1 : 0
        return max(0, counts.pending + activeCounts)
    }

    static func elapsedMinutes(_ state: MeetingLiveState, now: Double) -> Int {
        Int(PlannerClock.jsRound(SessionRunner.elapsedSessionMs(state, now: now) / 60_000))
    }

    /// La reunión lleva abierta mucho más de lo planificado (wasMeetingLeftOpen).
    static func isLeftOpen(_ planner: Meeting, _ state: MeetingLiveState, now: Double) -> Bool {
        TimeEngine.wasMeetingLeftOpen(actualMinutes: Double(elapsedMinutes(state, now: now)),
                                      plannedMinutes: Double(TimeEngine.plannedSchedule(planner).plannedMinutes))
    }

    /// FinishMeetingDialog: «Se guardarán 42 min de reunión y 2 grabaciones y 3 acuerdos…».
    static func finishMessage(_ planner: Meeting, _ state: MeetingLiveState, mode: SessionRunner.FinishMode,
                              now: Double, activeRecordingName: String?) -> String {
        let minutes = elapsedMinutes(state, now: now)
        let leftOpen = isLeftOpen(planner, state, now: now)
        let spoken = TimeEngine.formatSpokenDuration(Double(minutes))
        let recordings = (state.recordings ?? []).count
        let decisions = (state.decisions ?? []).count
        let pending = pendingTopicsAtFinish(planner, state, mode: mode)
        var text = leftOpen
            ? "La reunión quedó abierta \(spoken), así que el resumen no mostrará ese tiempo. Se guardarán"
            : "Se guardarán \(spoken) de reunión y"
        if recordings > 0 { text += " \(recordings) \(recordings == 1 ? "grabación" : "grabaciones") y" }
        text += " \(decisions) \(decisions == 1 ? "acuerdo" : "acuerdos")."
        if let activeRecordingName {
            text += " La grabación en curso de «\(plannerNonEmpty(activeRecordingName) ?? "este tema")» se detendrá y se guardará."
        }
        if pending > 0 { text += " Quedan \(pending) \(pending == 1 ? "tema" : "temas") sin tratar." }
        text += " Podrás reabrirla desde el resumen."
        return text
    }

    /// «Esta reunión sigue abierta desde el 13 sept. Si ya terminó, ciérrala…».
    static func leftOpenNotice(_ state: MeetingLiveState) -> String {
        var since = ""
        if let started = state.startedDate {
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "es_CL")
            formatter.dateFormat = "d MMM"
            since = " desde el \(formatter.string(from: started).replacingOccurrences(of: ".", with: ""))"
        }
        return "Esta reunión sigue abierta\(since). Si ya terminó, ciérrala para guardar su resumen."
    }

    // MARK: Actividad en vivo

    /// Lo que muestra la pantalla bloqueada y la Dynamic Island.
    static func activityState(_ planner: Meeting, _ state: MeetingLiveState, now: Double,
                              recordingStartedAt: Date? = nil, recordingPaused: Bool = false) -> MeetingActivityAttributes.ContentState {
        let block = SessionRunner.activeBlock(planner, state)
        let point = SessionRunner.activePoint(planner, state)
        let paused = state.status == SessionRunner.Status.paused
        let unlimited = block.map { state.blockExtensions[$0.id]?.isUnlimited == true } ?? false
        let remaining = block.map { SessionRunner.remainingActiveBlockMs($0, state, now: now) } ?? 0
        let elapsedBlock = SessionRunner.elapsedActiveBlockMs(state, now: now)
        let phase: String
        switch state.status {
        case SessionRunner.Status.paused: phase = "paused"
        case SessionRunner.Status.completed, SessionRunner.Status.interrupted: phase = "completed"
        default: phase = "running"
        }
        var content = MeetingActivityAttributes.ContentState(
            blockTitle: block.flatMap { TimeEngine.isBreakBlock($0) ? nil : SessionRunner.orNull($0.title) },
            pointTitle: SessionRunner.orNull(point?.title),
            phase: phase,
            endDate: nil,
            remainingWhenPaused: nil,
            isBreak: block.map(TimeEngine.isBreakBlock) ?? false
        )
        if block != nil, !unlimited {
            content.endDate = PlannerClock.date(now + remaining)
            if paused { content.remainingWhenPaused = remaining / 1000 }
        }
        if block != nil {
            content.blockStartDate = PlannerClock.date(now - elapsedBlock)
            if paused { content.elapsedWhenPaused = elapsedBlock / 1000 }
        }
        content.isUnlimited = unlimited
        if let recordingStartedAt {
            content.recordingSince = recordingStartedAt
            content.isRecordingPaused = recordingPaused
        }
        let counts = SessionRunner.pointCounts(planner, state)
        content.progress = counts.total > 0 ? Double(counts.done + counts.skipped) / Double(counts.total) : nil
        return content
    }

    // MARK: Avisos del bloque

    struct Alert: Hashable {
        enum Kind: String { case fiveMinutes = "five", timeUp = "end" }
        var kind: Kind
        var date: Date
        var title: String
        var body: String
    }

    /// Avisos para cuando la app no está a la vista: 5 min antes del fin del
    /// bloque y al terminar su tiempo. Ninguno en pausa, sin límite o ya pasado.
    static func alerts(_ planner: Meeting, _ state: MeetingLiveState, now: Double) -> [Alert] {
        guard let end = SessionAssistant.blockEndDate(planner, state, now: now),
              let block = SessionRunner.activeBlock(planner, state) else { return [] }
        let title = block.displayTitle
        let meeting = SessionRunner.orNull(planner.title) ?? "Reunión"
        var result: [Alert] = []
        let warning = end.addingTimeInterval(-5 * 60)
        if warning.timeIntervalSince1970 * 1000 > now {
            result.append(Alert(kind: .fiveMinutes, date: warning, title: meeting,
                                body: SessionAssistant.fiveMinuteWarningText(block)))
        }
        if end.timeIntervalSince1970 * 1000 > now {
            result.append(Alert(kind: .timeUp, date: end, title: meeting,
                                body: "Se acabó el tiempo de «\(title)». Puedes sumarle minutos o seguir."))
        }
        return result
    }
}

import SwiftUI

/// Riel del bloque en curso en la agenda (PlannerAgendaView de la web): la
/// forma que muta arriba y el progreso ondulado debajo, con el avance del
/// tiempo del bloque. Aviso en los últimos 5 minutos o en pausa; peligro
/// cuando se pasó del tiempo.
struct MeetingBlockLiveRail: View {
    let block: MeetingBlock
    let live: MeetingLiveState

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let progress = MeetingBlockLiveProgress(block, live, now: PlannerClock.ms(context.date))
            VStack(spacing: 6) {
                MorphShape(size: 18, tone: progress.tone, isPaused: progress.isPaused)
                WavyProgress(value: progress.fraction, orientation: .vertical,
                             tone: progress.tone, isPaused: progress.isPaused)
                    .frame(maxHeight: .infinity)
            }
            .frame(width: WavyProgress.thickness)
        }
    }
}

/// Avance del bloque activo y su tono (blockColor de la web).
nonisolated struct MeetingBlockLiveProgress: Equatable {
    var fraction: Double
    var tone: ExpressiveTone
    var isPaused: Bool

    init(_ block: MeetingBlock, _ live: MeetingLiveState, now: Double) {
        let elapsed = SessionRunner.elapsedActiveBlockMs(live, now: now)
        let planned = SessionRunner.blockPlannedMs(block, live)
        let unlimited = live.blockExtensions[block.id]?.isUnlimited == true
        isPaused = live.status == SessionRunner.Status.paused
        fraction = planned > 0 ? min(1, elapsed / planned) : 0
        // Sin límite no hay «tiempo cumplido»: sigue en el acento, como el reloj del dock.
        let overtime = !unlimited && elapsed > planned
        let lastFiveMinutes = !unlimited && !overtime && planned - elapsed <= 5 * 60 * 1000
        tone = isPaused ? .warning : overtime ? .danger : lastFiveMinutes ? .warning : .accent
    }
}

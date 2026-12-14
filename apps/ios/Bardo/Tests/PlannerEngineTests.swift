import Foundation
import Testing
@testable import Bardo

/// Valores esperados calculados con los módulos de la web (src/meeting-time.js,
/// activity-app/src/planner/*.js) en Node, para que el port diga lo mismo.
@MainActor
@Suite("Reuniones: horario y zonas")
struct PlannerMeetingTimeTests {
    @Test func horaNormalSeResuelveEnLaZona() throws {
        let resolved = try MeetingTime.resolve(date: "2026-10-08", startTime: "10:00", timeZone: "America/Santiago").get()
        #expect(resolved.timeZone == "America/Santiago")
        #expect(resolved.scheduledAt == "2026-10-08T13:00:00.000Z")
        #expect(resolved.instants == ["2026-10-08T13:00:00.000Z"])
    }

    @Test func horaRepetidaAlAtrasarElReloj() throws {
        let resolved = try MeetingTime.resolve(date: "2026-04-04", startTime: "23:30", timeZone: "America/Santiago").get()
        #expect(resolved.instants == ["2026-04-05T02:30:00.000Z", "2026-04-05T03:30:00.000Z"])
        #expect(resolved.scheduledAt == "2026-04-05T02:30:00.000Z")
        #expect(resolved.isRepeated)
        let second = try MeetingTime.resolve(date: "2026-04-04", startTime: "23:30", timeZone: "America/Santiago",
                                             preferred: "2026-04-05T03:30:00.000Z").get()
        #expect(second.scheduledAt == "2026-04-05T03:30:00.000Z")
    }

    @Test func horaQueNoExisteAlAdelantarElReloj() {
        let result = MeetingTime.resolve(date: "2026-09-06", startTime: "00:30", timeZone: "America/Santiago")
        guard case .failure(let error) = result else {
            Issue.record("Debía fallar")
            return
        }
        #expect(error.message == "Las 00:30 no existen el 2026-09-06 en America/Santiago por el cambio de hora. Elige otro horario.")
    }

    @Test func zonasCanonicas() {
        #expect(MeetingTime.canonicalZone("america/santiago") == "America/Santiago")
        #expect(MeetingTime.canonicalZone("Etc/UTC") == "UTC")
        #expect(MeetingTime.canonicalZone("US/Eastern") == "America/New_York")
        #expect(MeetingTime.canonicalZone("America/Argentina/Buenos_Aires") == "America/Buenos_Aires")
        #expect(MeetingTime.canonicalZone("Asia/Kolkata") == "Asia/Calcutta")
        #expect(MeetingTime.canonicalZone("Mars/Base") == nil)
        #expect(MeetingTime.canonicalZone("+03:00") == nil)
    }

    @Test func etiquetaConEspacioYQuienMira() {
        let meeting = Meeting(id: "m", title: "Semanal", date: "2026-10-08", startTime: "10:00", timeZone: "America/Santiago",
                              scheduledAt: "2026-10-08T13:00:00.000Z", targetDuration: 60, status: "scheduled")
        let label = MeetingTime.timeLabel(meeting, viewerZone: "Europe/Madrid", spaceZone: "America/Lima", endTime: "11:00")
        #expect(label == "10:00–11:00 Santiago · Espacio: 08:00 Lima · 15:00 Madrid")
        #expect(MeetingTime.discordTimestamp(meeting) == "<t:1791464400:f>")
    }

    @Test func etiquetaDeZonaDistingueLaHoraRepetida() {
        let first = MeetingTime.zoneLabel(date: "2026-04-04", startTime: "23:30", timeZone: "America/Santiago", scheduledAt: "2026-04-05T02:30:00.000Z")
        let second = MeetingTime.zoneLabel(date: "2026-04-04", startTime: "23:30", timeZone: "America/Santiago", scheduledAt: "2026-04-05T03:30:00.000Z")
        #expect(first == "Santiago GMT-3")
        #expect(second == "Santiago GMT-4")
        #expect(MeetingTime.zoneLabel(date: "2026-10-08", startTime: "10:00", timeZone: nil, scheduledAt: nil) == "zona sin confirmar")
    }

    @Test func descripcionDeZona() {
        let ms = PlannerClock.parse("2026-10-08T13:00:00.000Z")!
        #expect(MeetingTime.describe("America/Santiago", at: ms) == "Santiago · GMT-3")
        #expect(MeetingTime.describe("UTC", at: ms) == "UTC · GMT+0")
        #expect(MeetingTime.describe("Asia/Kolkata", at: ms) == "Kolkata · GMT+5:30")
    }

    @Test func reunionNuevaEmpiezaEnLaProximaMediaHora() {
        let zone = TimeZone(identifier: "America/Santiago")!
        let now = Date(timeIntervalSince1970: PlannerClock.parse("2026-10-08T13:07:12.000Z")! / 1000)
        let meeting = MeetingsStore.cleanMeeting(host: "Camila Rojas", timeZone: zone, now: now, id: "sess-test")
        #expect(meeting.date == "2026-10-08")
        #expect(meeting.startTime == "10:30")
        #expect(meeting.scheduledAt == "2026-10-08T13:30:00.000Z")
        #expect(meeting.timeZone == "America/Santiago")
        #expect(meeting.title == "Nueva reunión")
        #expect(meeting.hostName == "Camila Rojas")
        #expect(meeting.targetDuration == 60)
        #expect(meeting.blocks?.first?.title == "Apertura y objetivos")
        #expect(meeting.blocks?.first?.durationMinutes == 15)
    }
}

@MainActor
@Suite("Reuniones: motor de tiempos")
struct PlannerTimeEngineTests {
    @Test func duracionesEscritas() {
        let inputs = ["90", "1h 30", "1:15", "2h", "45m", "abc", "", " 1.5h", "0"]
        let expected: [Int?] = [90, 90, 1, 120, 45, nil, nil, 90, 0]
        #expect(inputs.map { TimeEngine.parseSmartDuration($0) } == expected)
    }

    @Test func formatosDeDuracion() {
        #expect([0, 45, 60, 90, 135].map { TimeEngine.formatSmartDuration(Double($0)) }
                == ["0 min", "45 min", "1 hora (60 min)", "1h 30m (90 min)", "2h 15m (135 min)"])
        #expect([45, 60, 90].map { TimeEngine.formatShortDuration(Double($0)) } == ["45m", "1h", "1h 30m"])
        #expect([0, 30, 60, 90, 125].map { PlannerCopy.formatMeetingDuration(Double($0)) }
                == ["0 min", "30 min", "1 h", "1 h 30 min", "2 h 5 min"])
        #expect([0, 1, 45, 60, 61, 125].map { TimeEngine.formatSpokenDuration(Double($0)) }
                == ["0 min", "1 min", "45 min", "1 h", "1 h 1 min", "2 h 5 min"])
    }

    @Test func relojes() {
        #expect(TimeEngine.clockToMinutes("09:30") == 570)
        #expect(TimeEngine.clockToMinutes("") == 1065)
        #expect(TimeEngine.minutesToClock(1530) == "01:30")
        #expect(TimeEngine.minutesToClock(-30) == "23:30")
    }

    @Test func duracionPersonalizada() {
        let inputs = ["30", "0", "481", "12.5", "abc", " 480 "]
        let expected: [Int?] = [30, nil, nil, nil, nil, 480]
        #expect(inputs.map(TimeEngine.parseCustomDurationMinutes) == expected)
    }

    private var lateMeeting: Meeting {
        Meeting(id: "m", title: "Tarde", date: "2026-10-08", startTime: "23:00", timeZone: "America/Santiago",
                scheduledAt: nil, targetDuration: 60, status: "scheduled",
                blocks: [MeetingBlock(id: "b1", title: "Uno", durationMinutes: 30), MeetingBlock(id: "b2", title: "Dos", durationMinutes: 45)])
    }

    @Test func horarioPlanificadoCruzaLaMedianoche() {
        let schedule = TimeEngine.plannedSchedule(lateMeeting)
        #expect(schedule.blocksMinutes == 75)
        #expect(schedule.targetMinutes == 60)
        #expect(schedule.plannedMinutes == 75)
        #expect(schedule.freeMinutes == 0)
        #expect(schedule.overMinutes == 15)
        #expect(schedule.plannedEnd == "00:15")
    }

    @Test func terminoDefineLoReservado() {
        #expect(TimeEngine.durationUntil(startTime: "23:00", endTime: "00:30", meeting: lateMeeting) == 90)
        #expect(TimeEngine.durationUntil(startTime: "10:00", endTime: "09:00", meeting: lateMeeting) == nil)
        #expect(TimeEngine.durationUntil(startTime: "10:00", endTime: "10:00", meeting: lateMeeting) == nil)
        #expect(TimeEngine.durationUntil(startTime: "10:00", endTime: "11:15", meeting: lateMeeting) == 75)
    }

    @Test func textosDeCopy() {
        #expect([-5, 0, 1, 10, 59, 61].map(PlannerCopy.upcomingStartLabel)
                == ["debía empezar hace 5 min", "empieza ahora", "empieza ahora", "empieza en 10 min", "empieza en 59 min", "empieza en 61 min"])
        #expect(PlannerCopy.facilitatorsText("Ana, Pedro") == "Facilitan Ana, Pedro")
        #expect(PlannerCopy.facilitatorsText("Ana") == "Facilita Ana")
        #expect(PlannerCopy.facilitatorsText("") == "")
        #expect(["running", "paused", "completed", "interrupted", "idle", nil].map(PlannerCopy.liveStatusLabel)
                == ["En curso", "En pausa", "Terminada", "Interrumpida", "Programada", "Programada"])
    }
}

@MainActor
@Suite("Reuniones: reunión en curso")
struct PlannerSessionTests {
    private let planner = Meeting(
        id: "m", title: "Semanal", date: "2026-10-08", startTime: "10:00", timeZone: "America/Santiago",
        scheduledAt: "2026-10-08T13:00:00.000Z", targetDuration: 60, status: "scheduled",
        blocks: [
            MeetingBlock(id: "b1", title: "Uno", durationMinutes: 10, subpoints: [MeetingPoint(id: "p1", title: "T1"), MeetingPoint(id: "p2", title: "T2")]),
            MeetingBlock(id: "b2", title: "Dos", durationMinutes: 20, subpoints: [MeetingPoint(id: "p3", title: "T3")]),
        ]
    )
    private let now = PlannerClock.parse("2026-10-08T12:50:00.000Z")!

    private func running(blockStartedAgo ms: Double, extensions: [String: PlannerJSON] = [:]) -> MeetingLiveState {
        MeetingLiveState(raw: [
            "status": .string("running"),
            "liveActiveBlockId": .string("b1"),
            "activeBlockStartedAt": .number(now - ms),
            "sessionStartedAt": .number(now - 600_000),
            "accumulatedPausedMs": .number(0),
            "activeBlockAccumulatedPausedMs": .number(0),
            "blockExtensions": .object(extensions),
        ])
    }

    @Test func relojesDelAsistente() {
        #expect(SessionAssistant.formatMsToClock(65_000) == "01:05")
        #expect(SessionAssistant.formatMsToClock(-65_000) == "-01:05")
        #expect(SessionAssistant.formatMsToClock(65_000, showPositiveSign: true) == "+01:05")
        #expect(SessionAssistant.formatMsToClock(3_725_000) == "01:02:05")
        #expect(SessionAssistant.formatMinutesToClock(75) == "01:15")
    }

    @Test func avisoDeInicio() {
        #expect(SessionAssistant.minutesUntilMeeting(planner, now: now) == 10)
        #expect(SessionAssistant.isSessionUpcoming(planner, now: now))
        #expect(!SessionAssistant.isSessionUpcoming(planner, now: PlannerClock.parse("2026-10-08T12:20:00.000Z")!))
        #expect(SessionAssistant.evaluate(planner, nil, now: now).event == .sessionUpcoming)
    }

    @Test func relojDelBloque() {
        let remaining = SessionAssistant.blockClock(planner, running(blockStartedAgo: 9 * 60_000 + 30_000), now: now)
        #expect(remaining.mode == .remaining)
        #expect(remaining.label == "Quedan 00:30")
        #expect(remaining.isWarning)

        let overtime = SessionAssistant.blockClock(planner, running(blockStartedAgo: 12 * 60_000), now: now)
        #expect(overtime.mode == .overtime)
        #expect(overtime.label == "+02:00")

        let unlimited = SessionAssistant.blockClock(
            planner,
            running(blockStartedAgo: 9 * 60_000 + 30_000, extensions: ["b1": .object(["extensionMinutes": .number(0), "isUnlimited": .bool(true)])]),
            now: now)
        #expect(unlimited.mode == .unlimited)
        #expect(unlimited.label == "Sin límite · 09:30")
    }

    @Test func avisoDeCincoMinutos() {
        let evaluation = SessionAssistant.evaluate(planner, running(blockStartedAgo: 5 * 60_000 + 5_000), now: now)
        #expect(evaluation.event == .block5MinRemaining)
        #expect(evaluation.is5MinWarning)
        #expect(SessionAssistant.fiveMinuteWarningText(planner.blocks![0]) == "⏱ Quedan 5 min en «Uno».")
    }

    @Test func avanzarRecorreTemasYBloques() {
        var state = SessionRunner.createLiveSession(planner, now: now)
        #expect(state.status == SessionRunner.Status.running)
        #expect(state.liveActiveBlockId == "b1")
        #expect(state.liveActivePointId == "p1")
        state = SessionRunner.advance(planner, state, now: now + 1_000)
        #expect(state.liveActivePointId == "p2")
        #expect(state.pointStatuses?["p1"] == SessionRunner.PointStatus.done)
        state = SessionRunner.advance(planner, state, now: now + 2_000)
        #expect(state.liveActiveBlockId == "b2")
        #expect(state.completedBlockIds.contains("b1"))
        state = SessionRunner.pause(state, now: now + 3_000)
        #expect(state.status == SessionRunner.Status.paused)
        state = SessionRunner.resume(state, now: now + 8_000)
        #expect(state.status == SessionRunner.Status.running)
        #expect(state.accumulatedPausedMs == 5_000)
        state = SessionRunner.complete(state, now: now + 10_000)
        #expect(state.status == SessionRunner.Status.completed)
    }

    @Test func extenderSumaCincoMinutos() {
        let state = SessionRunner.extendBlock(running(blockStartedAgo: 0), blockID: "b1")
        #expect(state.blockExtensions["b1"]?.extensionMinutes == 5)
        #expect(SessionRunner.blockPlannedMs(planner.blocks?[0], state) == 15 * 60_000)
    }

    @Test func guardiaDeTransicionIgnoraElDobleToque() async {
        let guardian = SessionTransitionGuard()
        let counter = RunCounter()
        let first = Task { @MainActor in
            await guardian.run {
                counter.value += 1
                try? await Task.sleep(for: .milliseconds(30))
                return 1
            }
        }
        try? await Task.sleep(for: .milliseconds(5))
        let second = await guardian.run { counter.value += 1; return 2 }
        let firstValue = await first.value
        #expect(firstValue == 1)
        #expect(second == nil)
        #expect(counter.value == 1)
    }
}

@MainActor
final class RunCounter {
    var value = 0
}

@MainActor
@Suite("Reuniones: agenda, documentos y deshacer")
struct PlannerAgendaTests {
    private var meeting: Meeting {
        Meeting(id: "m", title: "Semanal", date: "2026-10-08", startTime: "10:00", timeZone: "America/Santiago",
                scheduledAt: "2026-10-08T13:00:00.000Z", targetDuration: 60, status: "scheduled",
                blocks: [
                    MeetingBlock(id: "b1", title: "Uno", durationMinutes: 10, subpoints: [MeetingPoint(id: "p1", title: "T1"), MeetingPoint(id: "p2", title: "T2")]),
                    MeetingBlock(id: "b2", title: "Dos", durationMinutes: 20),
                ])
    }

    @Test func eliminarYDeshacerUnBloqueLoDevuelveASuLugar() {
        let result = AgendaEdits.removeBlock(meeting, blockID: "b1")
        #expect(result.meeting.blocks?.map(\.id) == ["b2"])
        #expect(result.removed?.undoMessage == "Bloque eliminado")
        let restored = AgendaEdits.restore(result.meeting, result.removed)
        #expect(restored.blocks?.map(\.id) == ["b1", "b2"])
    }

    @Test func eliminarYDeshacerUnTema() {
        let result = AgendaEdits.removeTopic(meeting, blockID: "b1", pointID: "p1")
        #expect(result.meeting.blocks?[0].subpoints?.map(\.id) == ["p2"])
        #expect(result.removed?.undoMessage == "Tema eliminado")
        let restored = AgendaEdits.restore(result.meeting, result.removed)
        #expect(restored.blocks?[0].subpoints?.map(\.id) == ["p1", "p2"])
    }

    @Test func moverBloquesYTemas() {
        #expect(AgendaEdits.moveBlock(meeting, blockID: "b2", by: -1).blocks?.map(\.id) == ["b2", "b1"])
        #expect(AgendaEdits.moveBlock(meeting, blockID: "b1", by: -1).blocks?.map(\.id) == ["b1", "b2"])
        #expect(AgendaEdits.moveTopic(meeting, blockID: "b1", pointID: "p1", by: 1).blocks?[0].subpoints?.map(\.id) == ["p2", "p1"])
    }

    @Test func bloqueYDescansoNuevos() {
        let block = AgendaEdits.createBlock(id: "b-x", topicID: "p-x")
        #expect(block.title == "Nuevo bloque")
        #expect(block.durationMinutes == 30)
        #expect(block.subpoints?.map(\.id) == ["p-x"])
        let pause = AgendaEdits.createBreak(id: "b-y")
        #expect(pause.isPause)
        #expect(pause.durationMinutes == 10)
    }

    @Test func idsComoLaWeb() {
        #expect(PlannerIDs.block().hasPrefix("b-"))
        #expect(PlannerIDs.meeting().hasPrefix("sess-"))
        let topicID = PlannerIDs.addedTopic()
        #expect(topicID.dropFirst(2).allSatisfy { $0.isNumber })
        let copy = PlannerIDs.conflictCopy()
        #expect(copy.wholeMatch(of: /sess-[0-9a-z]+-[0-9a-f]{8}/) != nil)
    }

    @Test func fechaLargaYDocumentoDeAgenda() {
        #expect(PlannerMarkdown.formatMeetingDateLong("2026-10-08") == "jueves, 8 de octubre")
        #expect(PlannerMarkdown.agendaDocumentID(meeting) == "agenda-m")
        #expect(PlannerMarkdown.agendaDescription(meeting) == "Agenda de la reunión del jueves, 8 de octubre")
        let agenda = PlannerMarkdown.agenda(meeting)
        #expect(agenda.contains("Uno"))
        #expect(agenda.contains("T1"))
        #expect(PlannerMarkdown.announcement(meeting).contains("Semanal"))
    }

    @Test func huellaDelContenido() {
        #expect(PlannerMarkdown.contentHash("# Hola\n\n  mundo  ") == "c-952caad9")
        #expect(PlannerMarkdown.contentHash("") == "0-811c9dc5")
        #expect(PlannerMarkdown.contentHash("Reunión ñandú 🎉") == "g-8f054454")
    }

    @Test func planDeGuardadoDelDocumento() {
        #expect(PlannerMarkdown.planSave(existingMarkdown: nil, generated: "a", lastGeneratedHash: nil) == .create)
        #expect(PlannerMarkdown.planSave(existingMarkdown: "x", generated: "a", lastGeneratedHash: PlannerMarkdown.contentHash("x")) == .update)
        #expect(PlannerMarkdown.planSave(existingMarkdown: "a ", generated: "a", lastGeneratedHash: nil) == .update)
        #expect(PlannerMarkdown.planSave(existingMarkdown: "x", generated: "a", lastGeneratedHash: "zz") == .confirm)
    }

    @Test func personas() {
        #expect(PlannerPeople.split("@Ana, Pedro ,, ") == ["Ana", "Pedro"])
        #expect(PlannerPeople.mentions("@Ana @Diseño & SD, @Pedro") == ["@Ana", "@Diseño & SD", "@Pedro"])
        #expect(PlannerPeople.joinMentions(["Ana", "@Pedro"]) == "@Ana @Pedro")
    }
}

@MainActor
@Suite("Reuniones: modelo y contrato")
struct PlannerModelTests {
    @Test func conservaLosCamposDesconocidos() throws {
        let json = #"{"id":"m1","title":"Semanal","futureField":{"a":[1,true,null]},"blocks":[{"id":"b1","title":"Uno","durationMinutes":15,"extra":"x"}]}"#
        var meeting = try JSONDecoder().decode(Meeting.self, from: Data(json.utf8))
        meeting.title = "Otra"
        let encoded = try JSONEncoder().encode(meeting)
        let object = try JSONSerialization.jsonObject(with: encoded) as? [String: Any]
        #expect(object?["title"] as? String == "Otra")
        #expect(object?["futureField"] != nil)
        let blocks = object?["blocks"] as? [[String: Any]]
        #expect(blocks?.first?["extra"] as? String == "x")
    }

    @Test func paginaSeDecodificaAunqueUnaFilaVengaRota() throws {
        let json = #"{"sessions":[{"id":"a","title":"A"},42,{"id":"b"}],"nextCursor":"c1"}"#
        let page = try JSONDecoder().decode(MeetingsPage.self, from: Data(json.utf8))
        #expect(page.sessions.map(\.id) == ["a", "b"])
        #expect(page.nextCursor == "c1")
    }

    @Test func cargaNoEnviaElEstadoYUsaHostComoNombre() {
        var meeting = Meeting(id: "m", title: "Semanal", date: "2026-10-08", startTime: "10:00", timeZone: "America/Santiago",
                              scheduledAt: "2026-10-08T13:00:00.000Z", targetDuration: 60, status: "in_progress", hostName: "Ana")
        meeting.raw["updatedAt"] = .string("2026-10-01T00:00:00.000Z")
        let payload = PlannerSyncRules.payload(meeting)
        #expect(payload["status"] == nil)
        #expect(payload["host"]?.stringValue == "Ana")
        #expect(payload["timeZone"]?.stringValue == "America/Santiago")
        #expect(payload["scheduledAt"]?.stringValue == "2026-10-08T13:00:00.000Z")
    }

    @Test func copiaEnConflicto() {
        let payload: [String: PlannerJSON] = ["id": .string("m"), "title": .string("Semanal"), "host": .string("Ana")]
        let copy = PlannerSyncRules.conflictCopy(of: payload, newID: "sess-x-12345678")
        #expect(copy["id"]?.stringValue == "sess-x-12345678")
        #expect(copy["title"]?.stringValue == "Semanal (copia en conflicto)")
    }

    @Test func esperaCrecienteRespetaRetryAfter() {
        #expect(PlannerSyncRules.isRetryableStatus(0))
        #expect(PlannerSyncRules.isRetryableStatus(429))
        #expect(PlannerSyncRules.isRetryableStatus(503))
        #expect(!PlannerSyncRules.isRetryableStatus(413))
        #expect(!PlannerSyncRules.isRetryableStatus(403))
        #expect(PlannerSyncRules.backoffDelayMs(attempt: 20) <= PlannerSyncRules.maxBackoffMs)
        #expect(PlannerSyncRules.backoffDelayMs(attempt: 0, retryAfterMs: 7_000) >= 7_000)
    }

    @Test func reconciliarPrefiereElEstadoMasNuevo() {
        let meeting = Meeting(id: "m", title: "Semanal", date: nil, startTime: nil, timeZone: nil, scheduledAt: nil, targetDuration: 60, status: nil)
        let local = MeetingLiveState(raw: ["status": .string("running"), "plannerSessionId": .string("m"), "updatedAt": .string("2026-10-08T13:00:00.000Z")])
        let remote = MeetingLiveState(raw: ["status": .string("paused"), "plannerSessionId": .string("m"), "updatedAt": .string("2026-10-08T13:05:00.000Z")])
        let result = PlannerSyncRules.reconcile(meeting, local: local, remote: remote)
        #expect(result.state.status == "paused")
        #expect(result.source == .remote)
        let older = PlannerSyncRules.reconcile(meeting, local: remote, remote: local)
        #expect(older.state.status == "paused")
        #expect(older.source == .local)
    }
}

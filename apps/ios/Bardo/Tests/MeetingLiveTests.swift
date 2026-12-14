import Foundation
import Testing
@testable import Bardo

/// Reunión y estado en vivo de prueba, los mismos que se pasaron por
/// planner-store.js y session-assistant-engine.js de la web para obtener los
/// textos esperados.
@MainActor
enum MeetingLiveFixture {
    static func decode<T: Decodable>(_ json: String) -> T {
        try! JSONDecoder().decode(T.self, from: Data(json.utf8))
    }

    static let meeting: Meeting = decode("""
    {"id":"m1","title":"Retro","date":"2026-10-08","startTime":"10:00","timeZone":"America/Santiago",
     "hostName":"Ana, Bruno","targetDuration":60,
     "blocks":[
      {"id":"b1","title":"Inicio","durationMinutes":20,"leader":"Ana","introDesc":"Contexto breve",
       "subpoints":[{"id":"p1","title":"Métricas","presenter":"Cami"},{"id":"p2","title":"Riesgos"}],
       "decisions":[{"id":"d1","content":"Publicar el informe","owner":"@Cami","blockId":"b1","pointId":"p1"}]},
      {"id":"b2","isBreak":true,"type":"break","title":"","durationMinutes":10},
      {"id":"b3","title":"Cierre","durationMinutes":25,"subpoints":[{"id":"p3","title":"Próximos pasos"}]}
     ]}
    """)

    /// Terminada: 52 min con 2 de pausa, un tema tratado y otro saltado.
    static let minutesLive: MeetingLiveState = decode("""
    {"status":"completed","sessionStartedAt":1791464400000,"sessionEndedAt":1791467520000,"accumulatedPausedMs":120000,
     "pointStatuses":{"p1":"done","p2":"skipped"},
     "decisions":[{"id":"d2","content":"Mover la daily","owner":"Bruno","blockId":"b3","pointId":null},
                  {"content":"Sin id","blockId":"b3"}]}
    """)

    static let recapLive: MeetingLiveState = decode("""
    {"status":"completed","sessionStartedAt":1791464400000,"sessionEndedAt":1791467520000,"accumulatedPausedMs":120000,
     "completedBlockIds":["b1","b2"],"skippedBlockIds":["b3"],"pointStatuses":{"p1":"done","p2":"skipped"},
     "recordings":[{"id":"r1","durationMs":125000,"blockId":"b1","pointId":"p1"},{"id":"r2","durationMs":61000,"blockId":"zz"}],
     "decisions":[{"id":"d1","content":"Publicar el informe","owner":"@Cami","blockId":"b1","pointId":"p1"},
                  {"id":"d2","content":"Mover la daily","owner":"Bruno","blockId":"b3","pointId":null}]}
    """)
}

@MainActor
@Suite("Reunión en vivo: acta en Markdown")
struct MeetingLiveMinutesTests {
    @Test func actaConEstadoEnVivoIgualQueLaWeb() {
        let expected = "# Acta: Retro\n\n> **Fecha:** jueves, 8 de octubre | **Facilitan:** Ana, Bruno | **Duración:** 50 min (de 1 h planificados) | **Acuerdos:** 3\n\n---\n\n## 📋 Resumen de acuerdos\n\n- ✅ **Publicar el informe**\n  *📌 Surgió en: Inicio → Métricas | 👤 **Responsable:** @Cami*\n\n- ✅ **Mover la daily**\n  *📌 Surgió en: Cierre | 👤 **Responsable:** @Bruno*\n\n- ✅ **Sin id**\n  *📌 Surgió en: Cierre*\n\n---\n\n## ⏱️ Agenda por bloques\n\n### 1. Inicio (20 min)\n* **Facilita:** Ana\n* **Contexto:** Contexto breve\n\n**Acuerdos de este bloque:**\n- ✅ Publicar el informe (@Cami)\n\n**Temas:**\n- [x] Métricas · *Cami* *(Tratado)*\n- [-] Riesgos *(Saltado)*\n\n---\n\n### 2. Descanso (10 min)\n\n---\n\n### 3. Cierre (25 min)\n\n**Acuerdos de este bloque:**\n- ✅ Mover la daily (@Bruno)\n- ✅ Sin id\n\n**Temas:**\n- [ ] Próximos pasos\n\n---\n\n"
        let actual = PlannerMarkdown.minutes(MeetingLiveFixture.meeting, live: MeetingLiveFixture.minutesLive, now: 1791467520000)
        #expect(actual == expected)
    }

    @Test func actaSinEstadoEnVivoIgualQueLaWeb() {
        let expected = "# Acta: Retro\n\n> **Fecha:** jueves, 8 de octubre | **Facilitan:** Ana, Bruno | **Duración planificada:** 1 h | **Acuerdos:** 1\n\n---\n\n## 📋 Resumen de acuerdos\n\n- ✅ **Publicar el informe**\n  *📌 Surgió en: Inicio → Métricas | 👤 **Responsable:** @Cami*\n\n---\n\n## ⏱️ Agenda por bloques\n\n### 1. Inicio (20 min)\n* **Facilita:** Ana\n* **Contexto:** Contexto breve\n\n**Acuerdos de este bloque:**\n- ✅ Publicar el informe (@Cami)\n\n**Temas:**\n- [ ] Métricas · *Cami*\n- [ ] Riesgos\n\n---\n\n### 2. Descanso (10 min)\n\n---\n\n### 3. Cierre (25 min)\n\n**Temas:**\n- [ ] Próximos pasos\n\n---\n\n"
        #expect(PlannerMarkdown.minutes(MeetingLiveFixture.meeting, live: nil, now: 1791467520000) == expected)
    }

    @Test func idTituloYDescripcionDelActa() {
        let meeting = MeetingLiveFixture.meeting
        #expect(MeetingRecapText.minutesDocumentID(meeting) == "minutes-m1")
        #expect(MeetingRecapText.minutesTitle(meeting) == "Acta: Retro")
        #expect(MeetingRecapText.minutesDescription(meeting, today: "2026-12-14") == "Acta y acuerdos de la reunión del jueves, 8 de octubre")
    }
}

@MainActor
@Suite("Reunión en vivo: resumen")
struct MeetingLiveRecapTests {
    @Test func resumenParaDiscordIgualQueLaWeb() {
        let recap = SessionAssistant.recap(MeetingLiveFixture.meeting, MeetingLiveFixture.recapLive, now: 1791467520000)
        let expected = "📋 **Resumen · Retro**\n⏱ **Duración:** 50 min de 1 h planificados\n📚 **Bloques:** 2 de 3 completados · 1 saltados\n✅ **Temas tratados:** 1 de 3 · 1 saltados\n🎙 **Grabaciones:** 2 (3 min de audio)\n📝 **Acuerdos:** 2\n\n**Acuerdos:**\n- Publicar el informe (@Cami)\n- Mover la daily (@Bruno)\n"
        #expect(MeetingRecapText.discordSummary(recap) == expected)
    }

    @Test func fechaCortaComoIntlEsCL() {
        #expect(MeetingRecapText.recapDate("2026-10-08") == "Jue, 8 oct")
        #expect(MeetingRecapText.recapDate("2026-05-02") == "Sáb, 2 may")
        #expect(MeetingRecapText.recapDate(nil) == "")
        #expect(MeetingRecapText.recapDate("mañana") == "")
    }

    @Test func cifrasDelResumen() {
        let recap = SessionAssistant.recap(MeetingLiveFixture.meeting, MeetingLiveFixture.recapLive, now: 1791467520000)
        let stats = MeetingRecapText.stats(recap)
        #expect(stats.map(\.kind) == [.time, .blocks, .topics, .recordings, .agreements])
        #expect(stats[1].value == "2 de 3")
        #expect(stats[1].hint == "1 saltados")
        #expect(stats[3].hint == "3 min de audio")
        #expect(stats[4].hint == "registrados")
        let meta = MeetingRecapText.metaLine(MeetingLiveFixture.meeting, recap: recap, timeLabel: "10:00–11:00")
        #expect(meta.hasPrefix("Jue, 8 oct · 10:00–11:00 · Duró 50 min"))
    }

    @Test func acuerdosPendientesDeRevisar() {
        var live = MeetingLiveFixture.recapLive
        #expect(MeetingRecapText.pendingAgreementsCount(MeetingLiveFixture.meeting, live: live) == 2)
        live = AgreementTriage.mark(live, ["d2": "dm"]) ?? live
        let meeting = AgreementTriage.mark(MeetingLiveFixture.meeting, ["d1": "task"])
        #expect(MeetingRecapText.pendingAgreementsCount(meeting, live: live) == 0)
    }
}

@MainActor
@Suite("Reunión en vivo: revisar acuerdos")
struct MeetingLiveTriageTests {
    private let members = [
        DiscordMember(id: "123456789012345678", username: "cami.r", globalName: "Cami", tag: "@Cami"),
        DiscordMember(id: "223456789012345678", username: "bruno", globalName: "Bruno Díaz", tag: "@Bruno Díaz"),
        DiscordMember(id: "custom-1", username: nil, globalName: "Invitada", tag: nil),
        DiscordMember(id: "u-diego", username: "diego", globalName: "Diego", tag: "@Diego"),
    ]

    @Test func responsablePorNombreOIdComoResolveOwner() {
        #expect(AgreementTriage.resolveOwner("@Cami", ownerId: nil, members: members, production: true)?.id == "123456789012345678")
        #expect(AgreementTriage.resolveOwner("bruno", ownerId: nil, members: members, production: true)?.name == "Bruno Díaz")
        #expect(AgreementTriage.resolveOwner("Invitada", ownerId: nil, members: members, production: true) == nil)
        #expect(AgreementTriage.resolveOwner("", ownerId: "123456789012345678", members: members, production: true) == nil)
        #expect(AgreementTriage.resolveOwner("Pau", ownerId: "999999999999", members: members, production: true)
                == AgreementTriage.Assignee(id: "999999999999", name: "Pau"))
        // En producción solo valen ids de Discord; en la demo, los de la lista.
        #expect(AgreementTriage.resolveOwner("Diego", ownerId: nil, members: members, production: true) == nil)
        #expect(AgreementTriage.resolveOwner("Diego", ownerId: nil, members: members, production: false)?.id == "u-diego")
    }

    @Test func filasPorDefectoYOrigenEstable() {
        var meeting = MeetingLiveFixture.meeting
        meeting = AgreementTriage.mark(meeting, ["d1": "discarded"])
        let agreements = PlannerMarkdown.agreements(meeting, live: MeetingLiveFixture.minutesLive)
        let rows = AgreementTriage.rows(agreements, sessionID: "m1", members: members, production: true)
        #expect(rows.map(\.sourceRef) == ["planner:m1:d1", "planner:m1:d2", "planner:m1:1c3h1d9"])
        // Lo ya decidido queda sin acción; lo pendiente propone «Tarea».
        #expect(rows.map(\.action) == [nil, .task, .task])
        #expect(rows[1].assignee?.id == "223456789012345678")
        let existing: Set<String> = ["planner:m1:d2"]
        let applied = AgreementTriage.applyExisting(rows, existing: existing)
        #expect(applied[1].action == nil)
        #expect(AgreementTriage.plan(applied, existing: existing).tasks.count == 1)
    }

    @Test func textoDelBotonYLimites() {
        let agreements = PlannerMarkdown.agreements(MeetingLiveFixture.meeting, live: MeetingLiveFixture.minutesLive)
        var rows = AgreementTriage.rows(agreements, sessionID: "m1", members: members, production: true)
        #expect(AgreementTriage.plan(rows, existing: []).submitLabel == "Crear 3 tareas")
        rows[0].action = .dm
        rows[2].action = .discard
        let plan = AgreementTriage.plan(rows, existing: [])
        #expect(plan.submitLabel == "Crear 1 tarea · enviar 1 MD · descartar 1")
        #expect(plan.canSubmit(hasTargetColumn: true))
        #expect(!plan.canSubmit(hasTargetColumn: false))
        rows = rows.map { var row = $0; row.action = nil; return row }
        #expect(AgreementTriage.plan(rows, existing: []).submitLabel == "Elige una acción")

        // Un MD sin responsable no se puede enviar.
        rows[2].action = .dm
        #expect(AgreementTriage.plan(rows, existing: []).missingDMOwner)

        let many = (0..<26).map { index in
            AgreementTriage.Row(
                agreement: PlannerMarkdown.Agreement(key: "k\(index)", storedID: "d\(index)", content: "A\(index)", owner: nil, ownerId: nil,
                                                     triage: nil, blockID: "b1", blockTitle: "Inicio", pointTitle: nil),
                sourceRef: "planner:m1:d\(index)", action: .dm,
                assignee: AgreementTriage.Assignee(id: "\(100000 + index % 11)", name: "P\(index)"))
        }
        #expect(AgreementTriage.plan(many, existing: []).dmLimitMessage == "Selecciona hasta 25 acuerdos para enviar por MD a la vez.")
        #expect(AgreementTriage.plan(Array(many.prefix(20)), existing: []).dmLimitMessage == "Selecciona hasta 10 responsables para enviar por MD a la vez.")
    }

    @Test func tarjetaDeUnAcuerdo() {
        let agreements = PlannerMarkdown.agreements(MeetingLiveFixture.meeting, live: MeetingLiveFixture.minutesLive)
        let rows = AgreementTriage.rows(agreements, sessionID: "m1", members: [], production: true)
        let draft = AgreementTriage.cardDraft(rows[0], meetingTitle: "Retro", dueDate: "2026-10-15")
        #expect(draft.title == "Publicar el informe")
        #expect(draft.description == "Acuerdo de la reunión «Retro» (Inicio → Métricas).\nResponsable sugerido: Cami")
        #expect(draft.sourceRef == "planner:m1:d1")
        #expect(draft.dueDate == "2026-10-15")
        #expect(draft.assigneeId == nil)
    }

    @Test func resultadosDeLosMD() {
        let agreements = PlannerMarkdown.agreements(MeetingLiveFixture.meeting, live: MeetingLiveFixture.minutesLive)
        var rows = AgreementTriage.rows(agreements, sessionID: "m1", members: members, production: true)
        rows[0].action = .dm
        rows[1].action = .dm
        let dms = Array(rows.prefix(2))
        #expect(AgreementTriage.dmItems(dms) == [
            AgreementDMItem(agreementId: "d1", assigneeId: "123456789012345678"),
            AgreementDMItem(agreementId: "d2", assigneeId: "223456789012345678"),
        ])
        var outcome = AgreementTriage.Outcome()
        AgreementTriage.applyDMResults(dms, results: [
            AgreementDMItemResult(assigneeId: "123456789012345678", agreementId: "d1", ok: false, code: "already_sent"),
            AgreementDMItemResult(assigneeId: "223456789012345678", agreementId: "d2", ok: false, code: "dm_closed"),
        ], into: &outcome)
        #expect(outcome.previouslySent == 1)
        #expect(outcome.triage == ["d1": "dm"])
        #expect(outcome.failures == ["«Mover la daily» · Bruno Díaz tiene los MD cerrados."])
        #expect(outcome.summaryLines == ["1 acuerdo ya tenía entrega confirmada."])
        #expect(AgreementTriage.Outcome().summaryLines == ["No hubo cambios."])
        let many = AgreementTriage.Outcome(created: 3, sent: 2, discarded: 1)
        #expect(many.summaryLines == ["Se crearon 3 tareas.", "Se enviaron 2 acuerdos por MD.", "Se descartó 1 acuerdo."])
    }

    @Test func marcarDecisionEnAgendaYEnVivo() {
        let meeting = AgreementTriage.mark(MeetingLiveFixture.meeting, ["d1": "task"])
        #expect(meeting.blocks?[0].decisions?[0].triage == "task")
        #expect(meeting.blocks?[0].decisions?[0].triageLabel == "En Tareas")
        #expect(AgreementTriage.mark(MeetingLiveFixture.minutesLive, ["zz": "dm"]) == nil)
        let live = AgreementTriage.mark(MeetingLiveFixture.minutesLive, ["d2": "discarded"])
        #expect(live?.decisions?.first?.triage == "discarded")
        // Lo desconocido del estado viaja intacto.
        #expect(live?.raw["accumulatedPausedMs"] == MeetingLiveFixture.minutesLive.raw["accumulatedPausedMs"])
    }
}

@MainActor
@Suite("Reunión en vivo: grabaciones")
struct MeetingLiveRecordingTests {
    private let context = MeetingRecordingBook.Context(sessionId: "session-1", plannerSessionId: "m1", blockId: "b1",
                                                       blockTitle: "Inicio", pointId: "p1", pointTitle: "Métricas")

    @Test func tramosEntrePausas() {
        var book = MeetingRecordingBook(recordingID: "rec-1", context: context, startedAt: 1_000)
        #expect(!book.isPaused)
        book.pause(at: 11_000)
        book.pause(at: 12_000)
        #expect(book.isPaused)
        book.resume(at: 20_000)
        #expect(book.elapsedMs(at: 25_000) == 15_000)
        book.pause(at: 26_000)
        #expect(book.segments.map(\.id) == ["seg-1", "seg-2"])
        #expect(book.segments.map(\.durationMs) == [10_000, 6_000])
        #expect(book.elapsedMs(at: 99_000) == 16_000)
    }

    @Test func cambioDeTemaSigueEnElMismoEstado() {
        var book = MeetingRecordingBook(recordingID: "rec-1", context: context, startedAt: 0)
        var next = context
        next.pointId = "p2"
        next.pointTitle = "Riesgos"
        let following = book.rollOver(at: 30_000, to: next, nextID: "rec-2")
        #expect(book.segments.count == 1)
        #expect(following.recordingID == "rec-2")
        #expect(!following.isPaused)
        #expect(following.continuedFromRollover)
        #expect(following.defaultName == "Riesgos")

        var paused = MeetingRecordingBook(recordingID: "rec-3", context: context, startedAt: 0, paused: true)
        let afterPause = paused.rollOver(at: 5_000, to: next, nextID: "rec-4")
        #expect(afterPause.isPaused)
        #expect(paused.segments.isEmpty)
    }

    @Test func entidadConLaFormaDeLaWeb() {
        var book = MeetingRecordingBook(recordingID: "rec-1", context: context, startedAt: 1_000)
        book.pause(at: 61_000)
        let recording = book.entity(endedAt: 61_000, durationMs: 59_900.4, fileSize: 4_096)
        #expect(recording.id == "rec-1")
        #expect(recording.name == "Métricas")
        #expect(recording.displayName == "Métricas")
        #expect(recording.durationMs == 59_900)
        #expect(recording.blockId == "b1")
        #expect(recording.pointId == "p1")
        #expect(recording.sessionId == "session-1")
        #expect(recording.sourcesLabel == "Micrófono")
        #expect(recording.mimeType == "audio/mp4")
        #expect(recording.segmentsCount == 1)
        #expect(recording.status == "saved")
        #expect(recording.isFromIOS)
        #expect(recording.persistenceError == MeetingRecording.iosPersistenceNote)
        #expect(recording.raw["storageKey"] == .string("sessions/session-1/blocks/b1/recordings/rec-1"))
        #expect(recording.raw["sources"] == .array([.string("microphone")]))

        let failed = book.entity(endedAt: 61_000, durationMs: 1_000, fileSize: 0, name: "Mi audio", failed: "No se guardó")
        #expect(failed.name == "Mi audio")
        #expect(failed.status == "error")
        #expect(failed.raw["binaryStorage"] == .null)
        #expect(failed.persistenceError == "No se guardó")
    }

    @Test func idComoLaWeb() {
        #expect(MeetingRecordingBook.makeID(now: 1_791_464_400_123, suffix: "a1b2c3d4") == "rec-1791464400123-a1b2c3d4")
    }

    @Test func contextoDelTemaActivoYGuardadoEnVivo() throws {
        let meeting = TimeEngine.computePlannerTimes(MeetingLiveFixture.meeting)
        let state = SessionRunner.createLiveSession(meeting, now: 1_000)
        let context = try #require(MeetingRecordingBook.context(meeting, state))
        #expect(context.blockId == "b1")
        #expect(context.pointId == "p1")
        #expect(context.plannerSessionId == "m1")
        let book = MeetingRecordingBook(recordingID: "rec-9", context: context, startedAt: 1_000)
        let saved = SessionRunner.saveFinalizedRecording(state, book.entity(endedAt: 5_000, durationMs: 4_000, fileSize: 10))
        #expect(saved.recordings?.map(\.id) == ["rec-9"])
        // Codifica y decodifica sin perder nada (el servidor guarda el JSON tal cual).
        let data = try JSONEncoder().encode(saved)
        let back = try JSONDecoder().decode(MeetingLiveState.self, from: data)
        #expect(back == saved)
    }
}

@MainActor
@Suite("Reunión en vivo: terminar, avisos y actividad")
struct MeetingLiveRulesTests {
    private var meeting: Meeting { TimeEngine.computePlannerTimes(MeetingLiveFixture.meeting) }

    @Test func textoDeTerminarLaReunion() {
        let start = 1_791_464_400_000.0
        var state = SessionRunner.createLiveSession(meeting, now: start)
        let now = start + 42 * 60_000
        #expect(MeetingLiveRules.finishMessage(meeting, state, mode: .finish, now: now, activeRecordingName: nil)
                == "Se guardarán 42 min de reunión y 1 acuerdo. Quedan 3 temas sin tratar. Podrás reabrirla desde el resumen.")
        state.recordings = [MeetingRecording(id: "r1", durationMs: 1_000)]
        #expect(MeetingLiveRules.finishMessage(meeting, state, mode: .advance, now: now, activeRecordingName: "Métricas")
                == "Se guardarán 42 min de reunión y 1 grabación y 1 acuerdo. La grabación en curso de «Métricas» se detendrá y se guardará. Quedan 2 temas sin tratar. Podrás reabrirla desde el resumen.")
        let leftOpen = start + 13 * 60 * 60_000
        #expect(MeetingLiveRules.isLeftOpen(meeting, state, now: leftOpen))
        #expect(MeetingLiveRules.finishMessage(meeting, state, mode: .finish, now: leftOpen, activeRecordingName: nil)
            .hasPrefix("La reunión quedó abierta 13 h, así que el resumen no mostrará ese tiempo. Se guardarán 1 grabación y 1 acuerdo."))
    }

    @Test func avisosDelBloque() {
        let start = 1_791_464_400_000.0
        let state = SessionRunner.createLiveSession(meeting, now: start)
        let alerts = MeetingLiveRules.alerts(meeting, state, now: start)
        #expect(alerts.map(\.kind) == [.fiveMinutes, .timeUp])
        #expect(alerts[0].date == PlannerClock.date(start + 15 * 60_000))
        #expect(alerts[0].body == "⏱ Quedan 5 min en «Inicio».")
        #expect(alerts[1].date == PlannerClock.date(start + 20 * 60_000))
        // Con 3 min por delante solo queda el aviso del fin.
        #expect(MeetingLiveRules.alerts(meeting, state, now: start + 17 * 60_000).map(\.kind) == [.timeUp])
        // En pausa o sin límite no hay avisos.
        #expect(MeetingLiveRules.alerts(meeting, SessionRunner.pause(state, now: start + 60_000), now: start + 60_000).isEmpty)
        #expect(MeetingLiveRules.alerts(meeting, SessionRunner.setUnlimited(state, blockID: "b1"), now: start).isEmpty)
    }

    @Test func contenidoDeLaActividadEnVivo() {
        let start = 1_791_464_400_000.0
        let state = SessionRunner.createLiveSession(meeting, now: start)
        let running = MeetingLiveRules.activityState(meeting, state, now: start + 60_000)
        #expect(running.blockTitle == "Inicio")
        #expect(running.pointTitle == "Métricas")
        #expect(running.phase == "running")
        #expect(running.endDate == PlannerClock.date(start + 20 * 60_000))
        #expect(running.progress == 0)
        let paused = MeetingLiveRules.activityState(meeting, SessionRunner.pause(state, now: start + 60_000), now: start + 90_000)
        #expect(paused.isPaused)
        #expect(paused.remainingWhenPaused == TimeInterval(1_140))
        let unlimited = MeetingLiveRules.activityState(meeting, SessionRunner.setUnlimited(state, blockID: "b1"), now: start + 60_000)
        #expect(unlimited.isUnlimited)
        #expect(unlimited.endDate == nil)
        #expect(unlimited.blockStartDate == PlannerClock.date(start))
    }
}

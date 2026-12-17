import Foundation
import Testing
@testable import Bardo

/// Servidor de reuniones en memoria con el mismo contrato que src/planner-api.js.
@MainActor
final class MockPlannerAPI: PlannerAPI {
    var plannerStorageScope = "test/\(UUID().uuidString)"
    var server: [String: Meeting] = [:]
    var live: [String: MeetingLiveState] = [:]
    var calls: [String] = []
    /// Errores que devuelve la próxima escritura de la agenda, en orden.
    var writeFailures: [BardoError] = []
    var archiveFailure: BardoError?
    /// Error que devuelve la próxima lectura del historial.
    var pageFailure: BardoError?
    private var clock = 1_000

    private func stamp() -> String {
        clock += 1
        return PlannerClock.iso(PlannerClock.parse("2026-10-08T13:00:00.000Z")! + Double(clock))
    }

    static func notFound() -> BardoError {
        .server(status: 404, code: "not_found", message: "Esta reunión ya no existe en este canal.")
    }

    func meetingsPage(archived: Bool, query: String, cursor: String?, limit: Int) async throws -> MeetingsPage {
        calls.append("page")
        if let pageFailure { throw pageFailure }
        let rows = server.values.filter { $0.isArchived == archived }.sorted { $0.id < $1.id }
        return MeetingsPage(sessions: rows)
    }

    func meeting(id: String, fresh: Bool) async throws -> Meeting {
        calls.append("get \(id)")
        guard let meeting = server[id] else { throw Self.notFound() }
        return meeting
    }

    func meetingLive(id: String) async throws -> MeetingLiveState? { live[id] }

    func createMeeting(_ payload: [String: PlannerJSON]) async throws -> Meeting {
        calls.append("post")
        if !writeFailures.isEmpty { throw writeFailures.removeFirst() }
        var meeting = Meeting(raw: payload)
        meeting.raw.removeValue(forKey: "host")
        meeting.raw["hostName"] = payload["host"] ?? .string("")
        meeting.raw["status"] = .string("scheduled")
        meeting.raw["updatedAt"] = .string(stamp())
        server[meeting.id] = meeting
        return meeting
    }

    func updateMeeting(id: String, payload: [String: PlannerJSON], baseUpdatedAt: String?) async throws -> Meeting {
        calls.append("patch \(id)")
        if !writeFailures.isEmpty { throw writeFailures.removeFirst() }
        guard var current = server[id] else { throw Self.notFound() }
        if let baseUpdatedAt, baseUpdatedAt != current.updatedAt {
            let body: [String: PlannerJSON] = ["error": .string("conflict"), "message": .string("Conflicto"), "session": .object(current.raw)]
            throw BardoError.server(status: 409, code: "conflict", message: "Conflicto",
                                    detail: ServerErrorDetail(payload: try? JSONEncoder().encode(body)))
        }
        for (key, value) in payload where key != "host" { current.raw[key] = value }
        if let host = payload["host"] { current.raw["hostName"] = host }
        current.raw["updatedAt"] = .string(stamp())
        server[id] = current
        return current
    }

    func archiveMeeting(id: String) async throws {
        calls.append("archive \(id)")
        if let archiveFailure { throw archiveFailure }
        server[id]?.status = "archived"
    }

    func restoreMeeting(id: String) async throws { server[id]?.status = "scheduled" }

    func deleteMeetingPermanently(id: String) async throws {
        guard server[id]?.isArchived == true else {
            throw BardoError.server(status: 409, code: "not_archived", message: "Archiva la reunión antes de eliminarla definitivamente.")
        }
        server[id] = nil
    }

    /// Error que devuelve la próxima escritura del estado en vivo.
    var liveFailure: BardoError?
    var dmRequests: [[AgreementDMItem]] = []

    func saveMeetingLive(id: String, state: MeetingLiveState) async throws -> MeetingLiveState? {
        calls.append("live \(id)")
        if let liveFailure {
            self.liveFailure = nil
            throw liveFailure
        }
        live[id] = state
        return state
    }

    func sendAgreementDMs(meetingID: String, items: [AgreementDMItem]) async throws -> [AgreementDMItemResult] {
        dmRequests.append(items)
        return items.map { AgreementDMItemResult(assigneeId: $0.assigneeId, agreementId: $0.agreementId, ok: true) }
    }

    func agendaDocument(id: String) async throws -> BardoDocument? { nil }
    func createAgendaDocument(id: String, title: String, description: String, markdown: String) async throws -> BardoDocument {
        throw BardoError.unexpected
    }
    func updateAgendaDocument(id: String, title: String, description: String, markdown: String, baseUpdatedAt: String?) async throws -> BardoDocument {
        throw BardoError.unexpected
    }
    func postAgendaCard(documentID: String, meetingID: String) async throws {}
}

@MainActor
@Suite("Reuniones: guardado")
struct PlannerSyncEngineTests {
    private func meeting(_ id: String = "m1", title: String = "Semanal") -> Meeting {
        Meeting(id: id, title: title, date: "2026-10-08", startTime: "10:00", timeZone: "America/Santiago",
                scheduledAt: "2026-10-08T13:00:00.000Z", targetDuration: 60, status: "scheduled",
                blocks: [MeetingBlock(id: "b1", title: "Uno", durationMinutes: 15)])
    }

    @Test func reunionNuevaSeCreaCuandoElPatchDa404() async {
        let api = MockPlannerAPI()
        let engine = PlannerSyncEngine(api: api, storage: PlannerPendingMemory(), debounce: .milliseconds(5))
        engine.schedule(meeting(), immediate: true)
        await engine.whenIdle()
        #expect(api.calls == ["patch m1", "post"])
        #expect(api.server["m1"]?.title == "Semanal")
        #expect(engine.state(for: "m1") == .saved)
        #expect(!engine.hasPendingEdits("m1"))
    }

    @Test func cambiosSeguidosSeJuntanEnUnGuardado() async throws {
        let api = MockPlannerAPI()
        api.server["m1"] = meeting()
        api.server["m1"]?.raw["updatedAt"] = .string("2026-10-08T12:00:00.000Z")
        let engine = PlannerSyncEngine(api: api, storage: PlannerPendingMemory(), debounce: .milliseconds(30))
        var local = api.server["m1"]!
        local.title = "A"
        engine.schedule(local)
        local.title = "AB"
        engine.schedule(local)
        #expect(engine.hasPendingEdits("m1"))
        try await Task.sleep(for: .milliseconds(120))
        await engine.whenIdle()
        #expect(api.calls == ["patch m1"])
        #expect(api.server["m1"]?.title == "AB")
    }

    @Test func conflictoEquivalenteSeDaPorGuardado() async {
        let api = MockPlannerAPI()
        var current = meeting()
        current.raw["updatedAt"] = .string("2026-10-08T12:30:00.000Z")
        api.server["m1"] = current
        let engine = PlannerSyncEngine(api: api, storage: PlannerPendingMemory(), debounce: .milliseconds(5))
        var conflicts = 0
        engine.onConflict = { _, _, _ in conflicts += 1 }
        var stale = meeting()
        stale.raw["updatedAt"] = .string("2026-10-08T12:00:00.000Z")
        engine.schedule(stale, immediate: true)
        await engine.whenIdle()
        #expect(conflicts == 0)
        #expect(engine.state(for: "m1") == .saved)
    }

    @Test func conflictoRealEntregaAmbasVersiones() async {
        let api = MockPlannerAPI()
        var current = meeting(title: "Versión del servidor")
        current.raw["updatedAt"] = .string("2026-10-08T12:30:00.000Z")
        api.server["m1"] = current
        let engine = PlannerSyncEngine(api: api, storage: PlannerPendingMemory(), debounce: .milliseconds(5))
        var received: (local: [String: PlannerJSON], server: Meeting?)?
        engine.onConflict = { _, local, server in received = (local, server) }
        var stale = meeting(title: "Mis cambios")
        stale.raw["updatedAt"] = .string("2026-10-08T12:00:00.000Z")
        engine.schedule(stale, immediate: true)
        await engine.whenIdle()
        #expect(received?.local["title"]?.stringValue == "Mis cambios")
        #expect(received?.server?.title == "Versión del servidor")
        #expect(!engine.hasPendingEdits("m1"))
        if case .conflict = engine.state(for: "m1") {} else { Issue.record("Debía quedar en conflicto") }

        let copy = try? await engine.createConflictCopy(received!.local)
        #expect(copy?.title == "Mis cambios (copia en conflicto)")
        #expect(copy?.id != "m1")
    }

    @Test func sinConexionQuedaPendienteYSeVeEnLaLista() async {
        let api = MockPlannerAPI()
        api.writeFailures = [.offline]
        let storage = PlannerPendingMemory()
        let engine = PlannerSyncEngine(api: api, storage: storage, debounce: .milliseconds(5))
        engine.schedule(meeting(title: "Sin red"), immediate: true)
        await engine.whenIdle()
        if case .offline = engine.state(for: "m1") {} else { Issue.record("Debía quedar sin conexión") }
        #expect(engine.hasPendingEdits("m1"))
        #expect(engine.draftMeeting("m1")?.title == "Sin red")
        #expect(storage.file.agenda["m1"] != nil)
        engine.suspend()
    }

    @Test func errorQueNoSeReintentaQuedaConMotivo() async {
        let api = MockPlannerAPI()
        api.server["m1"] = meeting()
        api.writeFailures = [.server(status: 413, code: "too_large",
                                     message: "La reunión es demasiado grande para guardarla. Acorta la agenda o el acta e inténtalo de nuevo.")]
        let engine = PlannerSyncEngine(api: api, storage: PlannerPendingMemory(), debounce: .milliseconds(5))
        engine.schedule(meeting(), immediate: true)
        await engine.whenIdle()
        guard case .error(let message, let retrying) = engine.state(for: "m1") else {
            Issue.record("Debía quedar con error")
            return
        }
        #expect(!retrying)
        #expect(message == "La reunión tiene demasiado contenido para guardarse. Acorta la agenda o sus descripciones.")
        #expect(engine.hasPendingEdits("m1"))
    }

    @Test func pendientesSobrevivenAlReiniciar() async {
        let api = MockPlannerAPI()
        api.writeFailures = [.offline]
        let storage = PlannerPendingMemory()
        let first = PlannerSyncEngine(api: api, storage: storage, debounce: .milliseconds(5))
        first.schedule(meeting(title: "Guardada en el dispositivo"), immediate: true)
        await first.whenIdle()
        first.suspend()

        let second = PlannerSyncEngine(api: api, storage: storage, debounce: .milliseconds(5))
        #expect(second.hasPendingEdits("m1"))
        second.resumePending()
        await second.whenIdle()
        #expect(api.server["m1"]?.title == "Guardada en el dispositivo")
        #expect(!second.hasPendingEdits("m1"))
    }

    @Test func estadoEnVivoSeEnviaDespuesDeLaAgenda() async {
        let api = MockPlannerAPI()
        let engine = PlannerSyncEngine(api: api, storage: PlannerPendingMemory(), debounce: .milliseconds(5))
        engine.schedule(meeting(), immediate: true)
        engine.pushLive("m1", MeetingLiveState(raw: ["status": .string("running"), "plannerSessionId": .string("m1")]))
        await engine.whenIdle()
        #expect(api.calls.firstIndex(of: "post")! < api.calls.firstIndex(of: "live m1")!)
        #expect(api.live["m1"]?.status == "running")
    }
}

@MainActor
@Suite("Reuniones: historial y acciones")
struct MeetingsStoreTests {
    private func makeStore() -> (MeetingsStore, MockPlannerAPI) {
        let api = MockPlannerAPI()
        let store = MeetingsStore()
        store.attach(api)
        return (store, api)
    }

    @Test func crearGuardaAlTiroYApareceEnLaLista() async {
        let (store, api) = makeStore()
        let created = store.createMeeting(host: "Camila Rojas", timeZone: TimeZone(identifier: "America/Santiago")!)
        #expect(store.meetings.value?.first?.id == created.id)
        #expect(store.toasts.latest?.message == "Reunión creada")
        await store.sync?.whenIdle()
        #expect(api.server[created.id]?.title == "Nueva reunión")
        #expect(api.server[created.id]?.hostName == "Camila Rojas")
    }

    @Test func archivarMueveLaReunionYAvisa() async {
        let (store, api) = makeStore()
        api.server["m1"] = Meeting(id: "m1", title: "Semanal", date: "2026-10-08", startTime: "10:00", timeZone: nil, scheduledAt: nil, targetDuration: 60, status: "scheduled")
        await store.loadFirstPage(.active, query: "")
        await store.loadFirstPage(.archived, query: "")
        #expect(store.active.rows.map(\.id) == ["m1"])
        await store.archive(store.active.rows[0])
        #expect(store.active.rows.isEmpty)
        #expect(store.archived.rows.map(\.id) == ["m1"])
        #expect(store.toasts.latest?.message == "Reunión archivada. Puedes restaurarla desde «Archivadas».")
    }

    @Test func archivarQueFallaVuelveAtras() async {
        let (store, api) = makeStore()
        api.server["m1"] = Meeting(id: "m1", title: "Semanal", date: "2026-10-08", startTime: "10:00", timeZone: nil, scheduledAt: nil, targetDuration: 60, status: "scheduled")
        api.archiveFailure = .server(status: 403, code: "forbidden", message: "No")
        await store.loadFirstPage(.active, query: "")
        await store.archive(store.active.rows[0])
        #expect(store.active.rows.map(\.id) == ["m1"])
        #expect(store.toasts.latest?.message.hasPrefix("No se pudo archivar la reunión.") == true)
    }

    @Test func eliminarUnaActivaNoSePuede() async {
        let (store, api) = makeStore()
        let row = Meeting(id: "m1", title: "Semanal", date: "2026-10-08", startTime: "10:00", timeZone: nil, scheduledAt: nil, targetDuration: 60, status: "archived")
        api.server["m1"] = row
        api.server["m1"]?.status = "scheduled"
        await store.loadFirstPage(.archived, query: "")
        await store.deletePermanently(row)
        #expect(api.server["m1"] != nil)
        #expect(store.toasts.latest?.message.hasPrefix("No se pudo eliminar la reunión.") == true)
    }

    @Test func erroresDelHistorial() {
        #expect(MeetingsStore.historyReadError(BardoError.server(status: 403, code: "forbidden", message: "")) == "Ya no tienes acceso a las reuniones de este canal.")
        #expect(MeetingsStore.historyReadError(BardoError.server(status: 400, code: "invalid_cursor", message: "")) == "Vuelve a abrir la lista para actualizar el historial.")
        #expect(MeetingsStore.historyReadError(BardoError.offline) == "No se pudieron cargar las reuniones. Revisa la conexión e inténtalo de nuevo.")
    }

    @Test func borrarUnBloqueSePuedeDeshacer() async {
        let (store, api) = makeStore()
        var row = Meeting(id: "m1", title: "Semanal", date: "2026-10-08", startTime: "10:00", timeZone: "America/Santiago",
                          scheduledAt: "2026-10-08T13:00:00.000Z", targetDuration: 60, status: "scheduled",
                          blocks: [MeetingBlock(id: "b1", title: "Uno", durationMinutes: 15), MeetingBlock(id: "b2", title: "Dos", durationMinutes: 15)])
        row.raw["updatedAt"] = .string("2026-10-08T12:00:00.000Z")
        api.server["m1"] = row
        let session = store.session(for: "m1")
        await session.load()
        session.deleteBlock("b1")
        #expect(session.meeting?.blocks?.map(\.id) == ["b2"])
        #expect(store.toasts.latest?.message == "Bloque eliminado")
        #expect(store.toasts.latest?.actionTitle == "Deshacer")
        store.toasts.latest?.action?.handler()
        #expect(session.meeting?.blocks?.map(\.id) == ["b1", "b2"])
        store.sync?.flush("m1")
        await store.sync?.whenIdle()
        #expect(api.server["m1"]?.blocks?.map(\.id) == ["b1", "b2"])
    }

    @Test func reabrirConCambiosPendientesNoPisaLoDeOtraPersona() async {
        let (store, api) = makeStore()
        var row = Meeting(id: "m1", title: "Semanal", date: "2026-10-08", startTime: "10:00", timeZone: "America/Santiago",
                          scheduledAt: "2026-10-08T13:00:00.000Z", targetDuration: 60, status: "scheduled")
        row.raw["updatedAt"] = .string("2026-10-08T12:00:00.000Z")
        api.server["m1"] = row
        let session = store.session(for: "m1")
        await session.load()
        session.setTitle("Mi título")
        #expect(store.sync?.hasPendingEdits("m1") == true)
        // Otra persona guarda mientras tanto y la pantalla se vuelve a abrir.
        api.server["m1"]?.description = "Objetivo de Ana"
        api.server["m1"]?.raw["updatedAt"] = .string("2026-10-08T12:10:00.000Z")
        await session.load()
        store.sync?.flush("m1")
        await store.sync?.whenIdle()
        // El PATCH sale con la base original: el servidor responde 409 y no se pisa.
        #expect(api.server["m1"]?.description == "Objetivo de Ana")
        #expect(api.server["m1"]?.title == "Semanal")
        store.sync?.suspend()
    }

    @Test func guardadoNoReescribeLoQueSeEstaEscribiendo() async {
        let (store, api) = makeStore()
        var row = Meeting(id: "m1", title: "Semanal", date: "2026-10-08", startTime: "10:00", timeZone: "America/Santiago",
                          scheduledAt: "2026-10-08T13:00:00.000Z", targetDuration: 60, status: "scheduled")
        row.raw["updatedAt"] = .string("2026-10-08T12:00:00.000Z")
        api.server["m1"] = row
        let session = store.session(for: "m1")
        await session.load()
        session.setTitle("")
        var saved = row
        saved.title = "Nueva reunión"
        saved.raw["updatedAt"] = .string("2026-10-08T12:05:00.000Z")
        session.didSave(saved)
        #expect(session.meeting?.title == "")
        #expect(session.meeting?.updatedAt == "2026-10-08T12:05:00.000Z")
        store.sync?.suspend()
    }

    @Test func reunionQueYaNoExisteNoMuestraLaCopiaDeLaLista() async {
        let (store, api) = makeStore()
        api.server["m1"] = Meeting(id: "m1", title: "Semanal", date: "2026-10-08", startTime: "10:00", timeZone: nil, scheduledAt: nil, targetDuration: 60, status: "scheduled")
        await store.loadFirstPage(.active, query: "")
        let session = store.session(for: "m1")
        #expect(session.meeting?.title == "Semanal")
        api.server["m1"] = nil
        await session.load()
        #expect(session.meeting == nil)
        #expect(session.loadErrorMessage == "Esta reunión ya no existe en este canal.")
    }

    @Test func sinAccesoElHistorialSeVacia() async {
        let (store, api) = makeStore()
        api.server["m1"] = Meeting(id: "m1", title: "Semanal", date: "2026-10-08", startTime: "10:00", timeZone: nil, scheduledAt: nil, targetDuration: 60, status: "scheduled")
        await store.loadFirstPage(.active, query: "")
        #expect(store.active.rows.count == 1)
        api.pageFailure = .server(status: 403, code: "forbidden", message: "")
        await store.loadFirstPage(.active, query: "")
        #expect(store.active.rows.isEmpty)
        #expect(store.active.error == "Ya no tienes acceso a las reuniones de este canal.")
    }

    @Test func busquedaLocalSinTildesNiMayusculas() {
        let rows = [
            Meeting(id: "a", title: "Reunión Semanal", date: nil, startTime: nil, timeZone: nil, scheduledAt: nil, targetDuration: nil, status: nil),
            Meeting(id: "b", title: "Retro", date: nil, startTime: nil, timeZone: nil, scheduledAt: nil, targetDuration: nil, status: nil),
        ]
        #expect(MeetingsStore.localMatches(rows, query: "reunion SEMANAL").map(\.id) == ["a"])
        #expect(MeetingsStore.localMatches(rows, query: "re").map(\.id) == ["a", "b"])
    }

    @Test func horaInexistenteNoCambiaLaReunion() async {
        let (store, api) = makeStore()
        api.server["m1"] = Meeting(id: "m1", title: "Semanal", date: "2026-09-05", startTime: "10:00", timeZone: "America/Santiago",
                                   scheduledAt: "2026-09-05T14:00:00.000Z", targetDuration: 60, status: "scheduled")
        let session = store.session(for: "m1")
        await session.load()
        let changed = session.setSchedule(date: "2026-09-06", startTime: "00:30", fallbackZone: .current)
        #expect(!changed)
        #expect(session.meeting?.date == "2026-09-05")
        #expect(store.toasts.latest?.message.contains("por el cambio de hora") == true)
        #expect(session.setEndTime("09:00") == false)
        #expect(store.toasts.latest?.message == "El término debe ser después de la hora de inicio. Revisa si elegiste a.m. o p.m.")
        #expect(session.setEndTime("11:30"))
        #expect(session.meeting?.targetDuration == 90)
        store.sync?.suspend()
    }
}

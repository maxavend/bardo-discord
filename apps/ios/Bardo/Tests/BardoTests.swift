import Foundation
import Testing
@testable import Bardo

@Suite("Inicio de sesión")
struct SignInTests {
    let issuer = URL(string: "https://bardo.test")!

    @Test func pkceTieneElFormatoQueExigeElServidor() {
        let pkce = PKCE()
        let pattern = /^[A-Za-z0-9_-]{43,128}$/
        #expect(pkce.verifier.wholeMatch(of: pattern) != nil)
        #expect(pkce.challenge.wholeMatch(of: pattern) != nil)
        #expect(pkce.verifier != PKCE().verifier)
    }

    @Test func aceptaLaVueltaConElMismoState() throws {
        let callback = URL(string: "bardo-ios://oauth/callback?code=bardo_code_abc&state=s1&iss=https://bardo.test")!
        #expect(try SessionStore.authorizationCode(from: callback, state: "s1", issuer: issuer) == "bardo_code_abc")
    }

    @Test func rechazaOtroState() {
        let callback = URL(string: "bardo-ios://oauth/callback?code=x&state=otro")!
        #expect(throws: BardoError.self) { try SessionStore.authorizationCode(from: callback, state: "s1", issuer: issuer) }
    }

    @Test func rechazaOtroEmisor() {
        let callback = URL(string: "bardo-ios://oauth/callback?code=x&state=s1&iss=https://otro.test")!
        #expect(throws: BardoError.self) { try SessionStore.authorizationCode(from: callback, state: "s1", issuer: issuer) }
    }

    @Test func cancelarEnLaPantallaDeBardoEsCancelar() {
        let callback = URL(string: "bardo-ios://oauth/callback?error=access_denied&state=s1")!
        #expect(throws: BardoError.cancelled) { try SessionStore.authorizationCode(from: callback, state: "s1", issuer: issuer) }
    }

    @Test func soloOrigenesHttpsOLoopback() {
        #expect(BardoConfig.allowedOrigin("https://bardo.test/ruta")?.absoluteString == "https://bardo.test")
        #expect(BardoConfig.allowedOrigin("http://localhost:8787")?.absoluteString == "http://localhost:8787")
        #expect(BardoConfig.allowedOrigin("http://bardo.test") == nil)
    }
}

@Suite("Inicio del canal")
struct HomeLogicTests {
    private func card(_ id: String, due: String?, number: Int = 1, column: String = "todo") -> KanbanCard {
        KanbanCard(id: id, number: number, columnId: column, title: id, assignee: nil, dueDate: due, archivedAt: nil)
    }

    @Test func agrupaTareasPorUrgenciaComoLaWeb() {
        let today = "2026-12-11"
        let cards = [
            card("vencida", due: "2026-12-09"),
            card("hoy", due: today),
            card("semana", due: "2026-12-18"),
            card("despues", due: "2026-12-30"),
            card("sinFecha", due: nil),
        ]
        let summary = HomeLogic.groupTasksByUrgency(cards, today: today)
        #expect(summary.groups.map(\.kind) == [.overdue, .today, .week, .later, .undated])
        #expect(summary.overdue == 1)
        #expect(summary.dueToday == 1)
        #expect(summary.headline == "1 vencida · 1 para hoy")
    }

    @Test func muestraComoMaximoSeis() {
        let cards = (1...9).map { card("t\($0)", due: nil, number: $0) }
        let summary = HomeLogic.groupTasksByUrgency(cards, today: "2026-12-11")
        #expect(summary.groups.first?.cards.count == 6)
        #expect(summary.total == 9)
    }

    @Test func lasHechasNoCuentan() {
        let board = KanbanBoard(columns: [
            KanbanColumn(id: "todo", name: "Por hacer", isDone: false),
            KanbanColumn(id: "done", name: "Hecho", isDone: true),
        ])
        let open = HomeLogic.openCards([card("a", due: nil), card("b", due: nil, column: "done")], board: board)
        #expect(open.map(\.id) == ["a"])
    }

    private func meeting(_ id: String, startsIn seconds: TimeInterval, now: Date, status: String = "scheduled") -> Meeting {
        Meeting(id: id, title: id, date: nil, startTime: nil, timeZone: nil,
                scheduledAt: now.addingTimeInterval(seconds).formatted(.iso8601), targetDuration: 60, status: status)
    }

    @Test func laReunionEnCursoManda() {
        let now = Date()
        let meetings = [meeting("proxima", startsIn: 600, now: now), meeting("vivo", startsIn: -600, now: now, status: "live")]
        #expect(HomeLogic.focusMeeting(meetings, now: now)?.id == "vivo")
    }

    @Test func soloEnfocaLasDeLaProximaSemana() {
        let now = Date()
        #expect(HomeLogic.focusMeeting([meeting("lejana", startsIn: 9 * 86_400, now: now)], now: now) == nil)
        #expect(HomeLogic.focusMeeting([meeting("cerca", startsIn: 2 * 86_400, now: now)], now: now)?.id == "cerca")
    }

    @Test func listaProximasYCompletaConRecientes() {
        let now = Date()
        let meetings = [
            meeting("foco", startsIn: 600, now: now),
            meeting("manana", startsIn: 86_400, now: now),
            meeting("ayer", startsIn: -86_400, now: now, status: "finished"),
        ]
        let list = HomeLogic.meetingList(meetings, now: now, excluding: "foco")
        #expect(list.upcoming.map(\.id) == ["manana"])
        #expect(list.past.map(\.id) == ["ayer"])
    }

    @Test func cuandoEmpiezaEnMinutos() {
        let now = Date()
        #expect(HomeLogic.meetingWhen(meeting("m", startsIn: 25 * 60, now: now), now: now) == "En 25 min")
        #expect(HomeLogic.meetingWhen(meeting("m", startsIn: 0, now: now, status: "live"), now: now) == "En curso")
    }

    @Test func fechaPorDiaCivilEnUTC() {
        #expect(BardoDates.addDays("2026-12-30", 3) == "2027-01-02")
    }

    @Test func fechaLargaEnEspanol() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Santiago")!
        let date = calendar.date(from: DateComponents(year: 2026, month: 10, day: 27, hour: 12))!
        #expect(BardoDates.longDate(date, timeZone: calendar.timeZone) == "Martes 27 de octubre")
    }

    @Test func horaEnVeinticuatroHoras() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Santiago")!
        let tarde = calendar.date(from: DateComponents(year: 2026, month: 12, day: 16, hour: 15, minute: 5))!
        let madrugada = calendar.date(from: DateComponents(year: 2026, month: 12, day: 16, hour: 0, minute: 30))!
        #expect(BardoDates.clock(tarde, timeZone: calendar.timeZone) == "15:05")
        #expect(BardoDates.clock(madrugada, timeZone: calendar.timeZone) == "00:30")
    }

    @Test func contadoresEnSingularYPlural() {
        let content = ChannelContent(id: "c", documents: 1, meetings: 2, tasks: 0, updatedAt: nil)
        #expect(HomeLogic.contentCounts(content) == "1 documento · 2 reuniones")
    }
}

@Suite("Datos del servidor")
struct DecodingTests {
    @Test func descartaServidoresMalFormados() throws {
        let json = """
        {"guilds":[{"id":"g1","name":"Uno","icon":null,"channels":null},{"id":7},
          {"id":"g2","name":"Dos","icon":"abc","channels":[{"id":"c1","name":"general","type":0,"category":null}]}],
         "truncated":false,"partial":true}
        """
        let directory = try JSONDecoder().decode(ChannelDirectory.self, from: Data(json.utf8))
        #expect(directory.guilds.map(\.id) == ["g1", "g2"])
        #expect(directory.guilds[1].channels?.first?.name == "general")
        #expect(directory.partial)
    }

    @Test func elErrorDelServidorLlegaConSuTexto() throws {
        let response = HTTPURLResponse(url: URL(string: "https://bardo.test")!, statusCode: 403, httpVersion: nil, headerFields: nil)!
        let body = Data(#"{"error":"channel_forbidden","message":"No tienes acceso a este canal de Discord."}"#.utf8)
        #expect(throws: BardoError.server(status: 403, code: "channel_forbidden", message: "No tienes acceso a este canal de Discord.")) {
            let _: ChannelSessionResponse = try SessionStore.decode(body, response)
        }
    }
}

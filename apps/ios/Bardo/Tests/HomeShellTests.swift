import Foundation
import SwiftUI
import Testing
@testable import Bardo

private let santiago = TimeZone(identifier: "America/Santiago")!
private let madrid = TimeZone(identifier: "Europe/Madrid")!
private let lima = TimeZone(identifier: "America/Lima")!

private func iso(_ text: String) -> Date {
    try! Date(text, strategy: .iso8601)
}

/// Instante de una fecha y hora civiles en una zona.
private func at(_ date: String, _ time: String, in zone: TimeZone) -> Date {
    HomeMeetingTime.instants(date: date, time: time, in: zone).first!
}

private func meeting(date: String?, start: String?, zone: String? = nil, scheduledAt: String? = nil,
                     status: String = "scheduled", minutes: Double? = nil) -> Meeting {
    Meeting(id: UUID().uuidString, title: "Reunión", date: date, startTime: start, timeZone: zone,
            scheduledAt: scheduledAt, targetDuration: minutes, status: status)
}

@Suite("Inicio · hora de las reuniones en su zona")
struct HomeMeetingTimeTests {
    // Ejemplos de test/meeting-time.test.js.
    @Test(arguments: [
        ("2026-01-10", "2026-01-11T01:30:00Z", "02:30"),
        ("2026-07-10", "2026-07-11T02:30:00Z", "04:30"),
    ])
    func santiagoYMadridVenElMismoInstante(date: String, utc: String, local: String) {
        #expect(HomeMeetingTime.instants(date: date, time: "22:30", in: santiago) == [iso(utc)])
        let clock = meeting(date: date, start: "22:30", zone: "America/Santiago", scheduledAt: utc)
        #expect(HomeMeetingTime.label(clock, viewerZone: madrid) == "22:30 Santiago · \(local) Madrid (11 \(date.hasPrefix("2026-01") ? "ene" : "jul"))")
        #expect(HomeMeetingTime.label(clock, viewerZone: santiago) == "22:30 Santiago")
        let withSpace = HomeMeetingTime.label(clock, viewerZone: madrid, spaceZone: lima)
        #expect(withSpace.contains("Espacio: "))
        #expect(withSpace.range(of: "Espacio: .*Lima.*Madrid", options: .regularExpression) != nil)
        let now = iso(utc).addingTimeInterval(-12 * 60)
        #expect(HomeLogic.focusMeeting([clock], now: now)?.id == clock.id)
        #expect(HomeLogic.meetingWhen(clock, now: now, viewerZone: santiago) == "En 12 min · 22:30 Santiago")
    }

    @Test func lasHorasRepetidasLlevanSuDesfase() {
        let santiagoFold = HomeMeetingTime.instants(date: "2026-04-04", time: "23:30", in: santiago)
        #expect(santiagoFold == [iso("2026-04-05T02:30:00Z"), iso("2026-04-05T03:30:00Z")])
        let madridFold = HomeMeetingTime.instants(date: "2026-10-25", time: "02:30", in: madrid)
        #expect(madridFold == [iso("2026-10-25T00:30:00Z"), iso("2026-10-25T01:30:00Z")])
        let first = meeting(date: "2026-04-04", start: "23:30", zone: "America/Santiago", scheduledAt: "2026-04-05T02:30:00Z")
        let second = meeting(date: "2026-04-04", start: "23:30", zone: "America/Santiago", scheduledAt: "2026-04-05T03:30:00Z")
        #expect(HomeMeetingTime.label(first, viewerZone: santiago) == "23:30 Santiago GMT-3")
        #expect(HomeMeetingTime.label(second, viewerZone: santiago) == "23:30 Santiago GMT-4")
    }

    @Test func losSaltosDeHorarioNoExisten() {
        #expect(HomeMeetingTime.instants(date: "2026-09-06", time: "00:30", in: santiago).isEmpty)
        #expect(HomeMeetingTime.instants(date: "2026-03-29", time: "02:30", in: madrid).isEmpty)
    }

    @Test func sinZonaConfirmadaLoDice() {
        let legacy = meeting(date: "2026-10-28", start: "15:00")
        #expect(HomeMeetingTime.label(legacy) == "15:00 · zona sin confirmar")
    }

    // Ejemplos de test/home-model.test.js (reuniones sin zona: la del espacio).
    @Test func relativoCuandoEstaCerca() {
        let now = at("2026-10-28", "10:00", in: santiago)
        func when(_ m: Meeting) -> String { HomeLogic.meetingWhen(m, now: now, viewerZone: santiago) }
        #expect(when(meeting(date: nil, start: nil, status: "in_progress")) == "En curso")
        #expect(when(meeting(date: "2026-10-28", start: "10:25")) == "En 25 min")
        #expect(when(meeting(date: "2026-10-28", start: "15:00")) == "Hoy, 15:00")
        #expect(when(meeting(date: "2026-10-29", start: "09:00")) == "Mañana, 09:00")
        #expect(when(meeting(date: "2026-10-27", start: "09:00", status: "finished")) == "Ayer, 09:00")
        #expect(when(meeting(date: "2026-10-28", start: "09:30", minutes: 60)) == "Ahora, 09:30")
        #expect(when(meeting(date: "2026-10-30", start: "10:00")) == "vie, 30 oct, 10:00")
    }

    @Test func mananaSigueSiendoElDiaSiguienteAlCambiarDeHorario() {
        let newYork = TimeZone(identifier: "America/New_York")!
        for (now, tomorrow) in [("2025-03-08", "2025-03-09"), ("2025-11-02", "2025-11-03")] {
            let instant = at(now, now == "2025-03-08" ? "23:30" : "00:15", in: newYork)
            let text = HomeLogic.meetingWhen(meeting(date: tomorrow, start: "12:00"), now: instant, viewerZone: newYork)
            #expect(text.hasPrefix("Mañana"))
        }
    }

    /// Quien viaja ve la hora de la reunión en su zona, con la suya al lado.
    @Test func quienViajaVeLaHoraDeLaReunion() {
        let scheduled = at("2026-12-11", "15:00", in: santiago)
        let event = meeting(date: "2026-12-11", start: "15:00", zone: "America/Santiago",
                            scheduledAt: scheduled.formatted(.iso8601))
        let now = at("2026-12-11", "09:00", in: santiago)
        #expect(HomeLogic.meetingWhen(event, now: now, viewerZone: lima) == "Hoy, 15:00 Santiago · 13:00 Lima")
        #expect(HomeLogic.meetingWhen(event, now: now, viewerZone: santiago) == "Hoy, 15:00 Santiago")
        let live = meeting(date: "2026-12-11", start: "15:00", zone: "America/Santiago",
                           scheduledAt: scheduled.formatted(.iso8601), status: "live")
        #expect(HomeLogic.meetingWhen(live, now: now, viewerZone: santiago) == "En curso · 15:00 Santiago")
    }

    @Test func diaCortoComoIntl() {
        #expect(HomeMeetingTime.shortWeekday(at("2026-10-29", "12:00", in: santiago), timeZone: santiago) == "jue, 29 oct")
        #expect(HomeMeetingTime.dayMonth(iso("2026-09-15T12:00:00Z"), timeZone: santiago) == "15 sept")
    }
}

@Suite("Inicio · textos")
struct HomeCopyTests {
    @Test func vaciosDeTareas() {
        #expect(HomeLogic.emptyTasksMessage(totalCount: 0, openCount: 0) == "Todavía no hay tareas. Crea la primera aquí o con /tarea en Discord.")
        #expect(HomeLogic.emptyTasksMessage(totalCount: 3, openCount: 0) == "Todas las tareas están hechas.")
        #expect(HomeLogic.emptyTasksMessage(totalCount: 3, openCount: 1) == "No tienes tareas asignadas. Hay 1 tarea abierta en el canal.")
        #expect(HomeLogic.emptyTasksMessage(totalCount: 5, openCount: 4) == "No tienes tareas asignadas. Hay 4 tareas abiertas en el canal.")
    }

    @Test func erroresDeTareas() {
        #expect(HomeLogic.tasksErrorMessage(.sessionEnded, hasData: true) == "Tu sesión venció. Vuelve a entrar para ver tus tareas.")
        #expect(HomeLogic.tasksErrorMessage(.server(status: 403, code: "forbidden", message: "x"), hasData: false) == "Ya no tienes acceso a las tareas de este canal.")
        #expect(HomeLogic.tasksErrorMessage(.offline, hasData: true) == "No pudimos actualizar las tareas. Estás viendo la última copia de este dispositivo.")
        #expect(HomeLogic.tasksErrorMessage(.offline, hasData: false) == "No pudimos cargar las tareas. Revisa tu conexión e inténtalo de nuevo.")
    }

    @Test func enlacesYAvisos() {
        #expect(HomeLogic.tasksLinkTitle(total: 9, shown: 6) == "Ver las 9 en Tareas")
        #expect(HomeLogic.tasksLinkTitle(total: 2, shown: 2) == "Abrir Tareas")
        #expect(HomeLogic.failedSectionsMessage(docs: true, meetings: true, context: true)
                == "No pudimos cargar Documentos ni Reuniones ni los datos del canal. Lo que ves puede estar incompleto.")
        #expect(HomeLogic.failedSectionsMessage(docs: false, meetings: false, context: false) == nil)
        #expect(HomeLogic.placeLabel(channelName: "diseño", guildName: "Estudio Norte") == "#diseño en Estudio Norte")
        #expect(HomeLogic.placeLabel(channelName: nil, guildName: "Estudio Norte") == "Un canal de Estudio Norte")
        let docs = [
            BardoDocument(id: "a", space: "personal", role: nil, linkAccess: nil, title: "A", updatedAt: nil, createdAt: nil, archived: false),
            BardoDocument(id: "b", space: "channel", role: nil, linkAccess: nil, title: "B", updatedAt: nil, createdAt: nil, archived: false),
        ]
        #expect(HomeLogic.personalLinkTitle(docs) == "Personal (1)")
        #expect(HomeLogic.personalLinkTitle([]) == "Personal")
    }

    @Test func nombreDelEspacio() {
        #expect(WorkspaceIdentity.display(custom: nil, channelName: "diseño") == "#diseño")
        #expect(WorkspaceIdentity.display(custom: "  Estudio   de diseño ", channelName: "diseño") == "Estudio de diseño")
        #expect(WorkspaceIdentity.display(custom: nil, channelName: nil) == "Bardo")
        #expect(WorkspaceIdentity.whereLabel(custom: "Estudio", channelName: "diseño", guildName: "Estudio Norte") == "#diseño en Estudio Norte")
        #expect(WorkspaceIdentity.whereLabel(custom: nil, channelName: "diseño", guildName: "Estudio Norte") == "Estudio Norte")
    }
}

@Suite("Inicio · canales del servidor")
struct HomeServerChannelsTests {
    private let channels = [
        DiscordChannel(id: "a", name: "general", type: 0, category: "Equipo"),
        DiscordChannel(id: "b", name: "producto", type: 0, category: "Equipo"),
        DiscordChannel(id: "c", name: "anuncios", type: 5, category: nil),
        DiscordChannel(id: "d", name: "daily", type: 2, category: "Voz"),
    ]

    @Test func separaConContenidoVaciosYSinConsultar() {
        let summary = [
            "a": ChannelContent(id: "a", documents: 1, meetings: 0, tasks: 0, updatedAt: 1_000),
            "b": ChannelContent(id: "b", documents: 0, meetings: 2, tasks: 1, updatedAt: 5_000),
            "c": ChannelContent(id: "c", documents: 0, meetings: 0, tasks: 0, updatedAt: nil),
        ]
        let groups = ServerChannelGroups.make(channels, summary: summary)
        #expect(groups.populated.map(\.id) == ["b", "a"])
        #expect(groups.empty.map(\.id) == ["c"])
        #expect(groups.unknown.map(\.id) == ["d"])
        // Sin resumen, todos quedan «sin consultar» («Todos los canales»).
        #expect(ServerChannelGroups.make(channels, summary: nil).unknown.count == 4)
    }

    @Test func categoriasEnOrdenYSinCategoriaEsCanales() {
        let categories = ServerChannelGroups.categories(channels)
        #expect(categories.map(\.name) == ["Equipo", "Canales", "Voz"])
        #expect(categories.first?.channels.map(\.id) == ["a", "b"])
    }

    @Test func buscaPorNombreYCategoria() {
        #expect(ServerChannelGroups.filter(channels, query: "voz").map(\.id) == ["d"])
        #expect(ServerChannelGroups.filter(channels, query: "equipo prod").map(\.id) == ["b"])
        #expect(ServerChannelGroups.filter(channels, query: "").count == 4)
    }

    @Test func rechazaElResumenDeOtroServidor() {
        let summary = ChannelContentSummary(guildId: "otro", channels: [])
        #expect(ServerChannelGroups.validated(summary, guildID: "g") == nil)
        let bad = ChannelContentSummary(guildId: "g", channels: [ChannelContent(id: "a", documents: -1, meetings: 0, tasks: 0, updatedAt: nil)])
        #expect(ServerChannelGroups.validated(bad, guildID: "g") == nil)
        let good = ChannelContentSummary(guildId: "g", channels: [ChannelContent(id: "a", documents: 1, meetings: 0, tasks: 0, updatedAt: 10)])
        #expect(ServerChannelGroups.validated(good, guildID: "g")?["a"]?.documents == 1)
    }
}

@Suite("Inicio · contexto y perfil")
struct HomeContextTests {
    private let json = """
    {"guildId":"g1","channelId":"c1","channelName":"diseño","guildName":"Estudio Norte","guildIcon":"abc",
     "memberDirectory":{"mode":"list","complete":true},
     "roles":[{"id":"r3","type":"role","name":"Dirección","tag":"@Dirección","color":"#e67e22","position":3,"memberCount":2},
              {"id":"g1","type":"role","name":"@everyone","tag":"@@everyone","color":"#5865F2","position":0},
              {"id":"r1","type":"role","name":"Diseño","tag":"@Diseño","color":"#9b59b6","position":1}],
     "members":[{"id":"u1","type":"user","username":"camila","globalName":"Cami","tag":"@Cami","roles":["r1","r3"],
                 "avatar":"https://cdn.discordapp.com/guilds/g1/users/u1/avatars/x.png?size=64"},
                {"id":7}],
     "permissions":{"canView":true,"canManage":false,"isHost":false,"isOwner":false},
     "workspaceName":"Estudio de diseño","timeZone":"America/Santiago","timeZoneSource":"server"}
    """

    @Test func decodificaElContextoCompleto() throws {
        let context = try JSONDecoder().decode(ChannelContext.self, from: Data(json.utf8))
        #expect(context.guildId == "g1")
        #expect(context.workspaceName == "Estudio de diseño")
        #expect(context.timeZoneSource == "server")
        #expect(context.roles.count == 3)
        #expect(context.members.map(\.id) == ["u1"])
        #expect(context.permissions?.canManage == false)
        #expect(context.memberDirectory?.complete == true)
    }

    @Test func toleraCamposRaros() throws {
        let context = try JSONDecoder().decode(ChannelContext.self, from: Data(#"{"channelName":"x","roles":"no","workspaceName":""}"#.utf8))
        #expect(context.channelName == "x")
        #expect(context.roles.isEmpty)
        #expect(context.workspaceName == nil)
    }

    @Test func perfilConNombreDelServidorYRolMasAlto() throws {
        let context = try JSONDecoder().decode(ChannelContext.self, from: Data(json.utf8))
        let user = BardoUser(id: "u1", username: "camila", globalName: "Camila Rojas", avatar: nil)
        let profile = ServerProfile.make(user: user, context: context)
        #expect(profile.name == "Cami")
        #expect(profile.username == "camila")
        #expect(profile.role == .init(name: "Dirección", color: "#e67e22"))
        #expect(profile.avatarURL?.absoluteString.contains("/guilds/g1/") == true)
        #expect(profile.initials == "C")

        let alone = ServerProfile.make(user: BardoUser(id: "u2", username: "tomas", globalName: nil, avatar: nil), context: context)
        #expect(alone.name == "tomas")
        #expect(alone.username == nil)
        #expect(alone.role == nil)
    }

    @Test func soloReportaLaZonaSiEsLaDeBardo() {
        #expect(ShellSync.shouldReport(timeZoneSource: "default"))
        #expect(!ShellSync.shouldReport(timeZoneSource: "server"))
        #expect(!ShellSync.shouldReport(timeZoneSource: nil))
    }

    @Test func colorDeRol() {
        #expect(Color(discordHex: "#e67e22") != nil)
        #expect(Color(discordHex: "rojo") == nil)
    }
}

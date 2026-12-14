import Foundation
import Testing
@testable import Bardo

// Pruebas del equipo de sistema: enlaces, versión, conexiones de IA, selector
// rápido, recordatorios y reintentos. Los ejemplos salen del código de la web.

@Suite("Enlaces")
struct SystemDeepLinkTests {
    private let hosts: Set<String> = ["bardo.example"]
    private let schemes: Set<String> = ["bardo-ios"]

    private func route(_ raw: String) -> AppRoute? {
        DeepLink.route(from: URL(string: raw)!, webHosts: hosts, schemes: schemes)
    }

    @Test func gramaticaDeDestinosComoMainJsx() {
        #expect(DeepLinkTarget(raw: "home") == .home)
        #expect(DeepLinkTarget(raw: "docs") == .docs)
        #expect(DeepLinkTarget(raw: "planner") == .planner)
        #expect(DeepLinkTarget(raw: "planner-session:s_1") == .meeting("s_1"))
        #expect(DeepLinkTarget(raw: "kanban") == .kanban)
        #expect(DeepLinkTarget(raw: "kanban-card:card-9") == .task("card-9"))
        #expect(DeepLinkTarget(raw: "new-doc") == .newDocument(title: nil))
        #expect(DeepLinkTarget(raw: "new-doc:") == .newDocument(title: nil))
        #expect(DeepLinkTarget(raw: "new-doc:Acta de la reunión") == .newDocument(title: "Acta de la reunión"))
        #expect(DeepLinkTarget(raw: "edit:doc_42") == .editDocument("doc_42"))
        #expect(DeepLinkTarget(raw: "doc_42") == .document("doc_42"))
        // El prefijo de los botones de Discord se acepta (web-session.js launchCustomId).
        #expect(DeepLinkTarget(raw: "bardo:open:kanban-card:7") == .task("7"))
        #expect(DeepLinkTarget(raw: "  docs ") == .docs)
    }

    @Test func destinosInvalidosNoSeAbren() {
        #expect(DeepLinkTarget(raw: "") == nil)
        #expect(DeepLinkTarget(raw: "bardo:open:") == nil)
        #expect(DeepLinkTarget(raw: "planner-session:") == nil)
        #expect(DeepLinkTarget(raw: "kanban-card:a/b") == nil)
        #expect(DeepLinkTarget(raw: "edit:") == nil)
        #expect(DeepLinkTarget(raw: "doc con espacios") == nil)
        #expect(DeepLinkTarget(raw: "../etc/passwd") == nil)
        #expect(DeepLinkTarget(raw: String(repeating: "a", count: 129)) == nil)
        #expect(DeepLinkTarget(raw: String(repeating: "a", count: 128)) == .document(String(repeating: "a", count: 128)))
    }

    @Test func idaYVueltaDelDestino() {
        let targets: [DeepLinkTarget] = [.home, .docs, .planner, .meeting("m1"), .kanban, .task("k1"),
                                         .newDocument(title: nil), .newDocument(title: "Plan"), .editDocument("d1"), .document("d1")]
        for target in targets {
            #expect(DeepLinkTarget(raw: target.rawValue) == target)
            #expect(target.customID == "bardo:open:\(target.rawValue)")
        }
    }

    @Test func idsDeDiscordComoLaWeb() {
        #expect(DeepLink.isValidID("1539704001535156254"))
        #expect(DeepLink.isValidID("g-estudio_1"))
        #expect(!DeepLink.isValidID(""))
        #expect(!DeepLink.isValidID("a b"))
        #expect(!DeepLink.isValidID("canal:1"))
        #expect(!DeepLink.isValidID("ñandú"))
        #expect(!DeepLink.isValidID(String(repeating: "1", count: 65)))
    }

    @Test func enlaceDeLaWeb() {
        let address = ChannelAddress(guildId: "123", channelId: "456")
        #expect(route("https://bardo.example/?guild=123&channel=456") == .open(address, nil))
        #expect(route("https://bardo.example/?guild=123&channel=456&document=kanban-card%3A9") == .open(address, .target(.task("9"))))
        // URLSearchParams codifica los espacios con «+».
        #expect(route("https://bardo.example/?guild=123&channel=456&document=new-doc%3AActa+de+la+reuni%C3%B3n")
                == .open(address, .target(.newDocument(title: "Acta de la reunión"))))
        // Un destino ilegible abre el canal en Inicio.
        #expect(route("https://bardo.example/?guild=123&channel=456&document=%2E%2E%2F") == .open(address, nil))
        // Otro dominio, otra ruta o ids inválidos: nada.
        #expect(route("https://otro.example/?guild=123&channel=456") == nil)
        #expect(route("https://bardo.example/docs?guild=123&channel=456") == nil)
        #expect(route("https://bardo.example/?guild=12%203&channel=456") == nil)
        #expect(route("https://bardo.example/?channel=456") == nil)
    }

    @Test func esquemaPropioYAcciones() {
        let address = ChannelAddress(guildId: "g1", channelId: "c1")
        #expect(route("bardo-ios://open?guild=g1&channel=c1&document=planner-session:m2") == .open(address, .target(.meeting("m2"))))
        #expect(route("bardo-ios://new/task?guild=g1&channel=c1") == .open(address, .newTask))
        #expect(route("bardo-ios://new/document") == .current(.target(.newDocument(title: nil))))
        #expect(route("bardo-ios://new/meeting") == .current(.newMeeting))
        #expect(route("bardo-ios://new/voice-note") == .current(.recordVoiceNote))
        #expect(route("bardo-ios://voice") == .current(.voiceNote(nil)))
        #expect(route("bardo-ios://voice/nota_1") == .current(.voiceNote("nota_1")))
        #expect(route("bardo-ios://servers") == .servers)
        #expect(route("bardo-ios://switch") == .quickSwitcher)
        // La vuelta del inicio de sesión no es un enlace de la app.
        #expect(route("bardo-ios://oauth/callback?code=x&state=y") == nil)
        // El esquema de la otra app (demo) tampoco.
        #expect(route("bardo-ios-demo://open?guild=g1&channel=c1") == nil)
        #expect(route("bardo-ios://new/otra") == nil)
    }

    @Test func enlacesGeneradosSeLeenIgual() {
        let web = BardoLinks.webChannelURL(guildID: "123", channelID: "456", target: .newDocument(title: "C++ y más"), origin: URL(string: "https://bardo.example")!)
        #expect(web.absoluteString.hasPrefix("https://bardo.example/?guild=123&channel=456&document="))
        #expect(route(web.absoluteString) == .open(ChannelAddress(guildId: "123", channelId: "456"), .target(.newDocument(title: "C++ y más"))))
        let app = BardoLinks.appURL(guildID: "g1", channelID: "c1", target: .task("k-3"), scheme: "bardo-ios")
        #expect(app.absoluteString == "bardo-ios://open?guild=g1&channel=c1&document=kanban-card:k-3")
        #expect(route(app.absoluteString) == .open(ChannelAddress(guildId: "g1", channelId: "c1"), .target(.task("k-3"))))
        #expect(BardoLinks.discordChannelURL(guildID: "1", channelID: "2").absoluteString == "https://discord.com/channels/1/2")
    }

    @Test func resolucionComoProductionBridge() {
        // Negado: a Inicio con el aviso, sin el destino pedido.
        var result = LaunchResolution.resolve(requested: .task("k1"), context: LaunchContext(launchTarget: "home", launchDenied: "task"))
        #expect(result.target == .home)
        #expect(result.denied == .task)
        // Pedido explícito y el servidor sin destino: se respeta el pedido.
        result = LaunchResolution.resolve(requested: .meeting("m1"), context: LaunchContext())
        #expect(result.target == .meeting("m1"))
        #expect(result.denied == nil)
        // Un /bardo reciente («home») manda sobre un destino viejo.
        result = LaunchResolution.resolve(requested: .docs, context: LaunchContext(launchTarget: "home"))
        #expect(result.target == .home)
        // Otro destino del servidor no reemplaza uno pedido…
        result = LaunchResolution.resolve(requested: .document("d1"), context: LaunchContext(contextDocumentId: "d2", launchTarget: "planner"))
        #expect(result.target == .document("d1"))
        // …pero sí se usa si no se pidió nada.
        result = LaunchResolution.resolve(requested: nil, context: LaunchContext(launchTarget: "edit:d2"))
        #expect(result.target == .editDocument("d2"))
        // Un tipo desconocido no se trata como negado.
        result = LaunchResolution.resolve(requested: .document("d1"), context: LaunchContext(launchDenied: "voice"))
        #expect(result.denied == nil)
        #expect(result.target == .document("d1"))
    }

    @Test func contextoDeLanzamientoDefensivo() throws {
        let json = #"{"documents":[],"canViewChannel":true,"contextDocumentId":null,"launchTarget":"home","launchDenied":"doc","extra":1}"#
        let context = try JSONDecoder().decode(LaunchContext.self, from: Data(json.utf8))
        #expect(context == LaunchContext(contextDocumentId: nil, launchTarget: "home", launchDenied: "doc", canViewChannel: true))
        let odd = try JSONDecoder().decode(LaunchContext.self, from: Data(#"{"launchTarget":3}"#.utf8))
        #expect(odd.launchTarget == nil)
    }

    @Test func textosDeAvisoDeAcceso() {
        #expect(LaunchDeniedKind.doc.title == "No tienes acceso a este documento")
        #expect(LaunchDeniedKind.meeting.title == "No tienes acceso a esta reunión")
        #expect(LaunchDeniedKind.task.title == "No tienes acceso a esta tarea")
    }
}

@Suite("Compartir")
struct SystemShareTests {
    @Test func tituloCortoComoShareLink() {
        #expect(BardoLinks.shortTitle("  Plan   de\nlanzamiento  ") == "Plan de lanzamiento")
        #expect(BardoLinks.shortTitle(String(repeating: "a", count: 78) + " bcd") == String(repeating: "a", count: 78) + "…")
        #expect(BardoLinks.shortTitle("") == "Sin título")
        #expect(BardoLinks.shortTitle(nil) == "Sin título")
        #expect(BardoLinks.shortTitle(String(repeating: "x", count: 80)) == String(repeating: "x", count: 80))
    }

    @Test func mensajesDeCompartir() {
        #expect(BardoLinks.shareMessage(.document, title: "Plan") == "Te comparto el documento «Plan» en Bardo.")
        #expect(BardoLinks.shareMessage(.meeting, title: "Daily") == "Te comparto la reunión «Daily» en Bardo.")
        #expect(BardoLinks.shareMessage(.task, title: nil) == "Te comparto la tarea «Sin título» en Bardo.")
        #expect(ShareKind.meeting.target("m1") == .meeting("m1"))
        #expect(ShareKind.task.target("k1").rawValue == "kanban-card:k1")
    }
}

@Suite("Versión")
struct SystemVersionTests {
    @Test func comparaVersiones() throws {
        #expect(try #require(SemanticVersion("0.1.0")) < #require(SemanticVersion("0.2.0")))
        #expect(try #require(SemanticVersion("1.10.0")) > #require(SemanticVersion("1.9.9")))
        #expect(try #require(SemanticVersion("1.2")) == #require(SemanticVersion("1.2.0")))
        #expect(try #require(SemanticVersion("v2.0.0-beta.1")) == #require(SemanticVersion("2.0.0")))
        #expect(SemanticVersion("") == nil)
        #expect(SemanticVersion("uno") == nil)
        #expect(SemanticVersion("1..2") == nil)
    }

    @Test func decideSinBloquearDeMas() {
        #expect(VersionGate.decide(AppVersionInfo(api: 1, minIosVersion: "0.1.0"), current: "0.1.0") == .supported)
        #expect(VersionGate.decide(AppVersionInfo(api: 1, minIosVersion: "0.2.0"), current: "0.1.0") == .updateRequired(minimum: "0.2.0"))
        #expect(VersionGate.decide(AppVersionInfo(api: 2, minIosVersion: "0.1.0"), current: "0.1.0", knownAPI: 1) == .updateRequired(minimum: "0.1.0"))
        #expect(VersionGate.decide(AppVersionInfo(api: 1, minIosVersion: "0.1.0", latestIosVersion: "0.3.1"), current: "0.1.0") == .updateAvailable(latest: "0.3.1"))
        #expect(VersionGate.decide(AppVersionInfo(api: 1, minIosVersion: "0.1.0", latestIosVersion: "0.1.0"), current: "0.1.0") == .supported)
        // Un mínimo ilegible no bloquea.
        #expect(VersionGate.decide(AppVersionInfo(api: 1, minIosVersion: "pronto"), current: "0.1.0") == .supported)
    }

    @Test func decodificaLaRespuestaDelServidor() throws {
        let json = #"{"api":1,"minDesktopVersion":"0.1.0","latestDesktopVersion":null,"minIosVersion":"0.2.0","latestIosVersion":null}"#
        let info = try JSONDecoder().decode(AppVersionInfo.self, from: Data(json.utf8))
        #expect(info == AppVersionInfo(api: 1, minIosVersion: "0.2.0", latestIosVersion: nil))
        // Un servidor anterior (sin campos de iOS) tampoco bloquea.
        let old = try JSONDecoder().decode(AppVersionInfo.self, from: Data(#"{"api":1,"minDesktopVersion":"0.1.0"}"#.utf8))
        #expect(VersionGate.decide(old, current: "0.1.0") == .supported)
    }
}

@Suite("Conexiones de IA")
struct SystemAIConnectionsTests {
    private let url = "https://bardo.example/mcp"

    @Test func promptIgualAlDeLaWeb() {
        let tail = "\n\nCuando se abra la autorización de Bardo, déjame elegir los permisos en el navegador. Para verificar la conexión basta lectura.\n\nUna vez autorizado, descubre las herramientas de Bardo y llama a connection_status sin argumentos. Dime si la conexión está autenticada y qué permisos tiene. Si el cliente necesita recargar la sesión o falla algún paso, dime dónde quedó y cómo continuarlo. Esta comprobación solo requiere consultar el estado de la conexión."
        let codex = MCPSetup.make(.codex, url: url)
        #expect(codex.commands == "codex mcp add bardo --url https://bardo.example/mcp")
        #expect(codex.prompt == "Conecta Bardo a Codex mediante MCP. La dirección del servidor es https://bardo.example/mcp.\n\nComprueba primero si esta dirección ya está configurada, incluso mediante el plugin de Bardo. Reutiliza esa conexión. Si falta el servidor, ejecuta `codex mcp add bardo --url https://bardo.example/mcp`. Si necesita autorización, ejecuta `codex mcp login bardo`. Si el nombre bardo corresponde a otra dirección, elige un nombre libre y sustitúyelo en los comandos antes de ejecutarlos." + tail)
        let claude = MCPSetup.make(.claude, url: url)
        #expect(claude.commands == "claude mcp add --transport http bardo https://bardo.example/mcp")
        #expect(claude.prompt == "Conecta Bardo a Claude Code mediante MCP. La dirección del servidor es https://bardo.example/mcp.\n\nComprueba primero si esta dirección ya está configurada, incluso mediante el plugin de Bardo. Reutiliza esa conexión. Si falta el servidor, ejecuta `claude mcp add --transport http bardo https://bardo.example/mcp`. Para autorizarlo, abre /mcp en Claude Code y elige Bardo. Si el nombre bardo corresponde a otra dirección, elige un nombre libre y sustitúyelo en los comandos antes de ejecutarlos." + tail)
        let other = MCPSetup.make(.other, url: url)
        #expect(other.commands == "")
        #expect(other.prompt == "Conecta Bardo a este cliente mediante MCP. La dirección del servidor es https://bardo.example/mcp.\n\nComprueba primero si esta dirección ya está configurada, incluso mediante el plugin de Bardo. Reutiliza esa conexión. Agrega un servidor remoto con transporte Streamable HTTP y autenticación OAuth usando la configuración de este cliente. Si el nombre bardo corresponde a otra dirección, elige un nombre libre y sustitúyelo en los comandos antes de ejecutarlos." + tail)
        #expect(MCPSetup.pasteHint(.other).hasPrefix("Pega el prompt en tu agente."))
        #expect(MCPSetup.pasteHint(.claude).hasPrefix("Pega el prompt en Claude Code."))
    }

    @Test func etiquetasDePermisos() {
        let iphone = AIConnection(id: "g1", clientId: "bardo_ios", clientName: "Bardo para iPhone", firstParty: true,
                                  scopes: ["bardo:read", "bardo:write", "bardo:share", "bardo:app"], current: true)
        #expect(AIConnectionFormat.scopes(iphone) == "Leer · Crear y editar · Publicar y borrar · Acceso desde la app de iPhone")
        #expect(AIConnectionFormat.scopeLabel("bardo:app", clientId: "bardo_desktop") == "Acceso desde la app de escritorio")
        #expect(AIConnectionFormat.scopeLabel("bardo:app", clientId: nil) == "Acceso desde las apps de Bardo")
        #expect(AIConnectionFormat.scopeLabel("otro:permiso", clientId: nil) == "otro:permiso")
    }

    @Test func referenciaSoloParaRepetidosComoConnectionDetails() {
        let utc = TimeZone(identifier: "UTC")!
        let connections = [
            AIConnection(id: "grant-aaaa-11111111", clientName: "Claude Code", scopes: ["bardo:read"], createdAt: "2026-12-01T10:00:00.000Z"),
            AIConnection(id: "grant-bbbb-22222222", clientName: "Claude Code", scopes: ["bardo:read"], createdAt: "2026-12-01T10:00:00.000Z"),
            AIConnection(id: "grant-cccc-33333333", clientName: "Claude Code", scopes: ["bardo:read"], createdAt: "2026-11-02T09:30:00.000Z"),
            AIConnection(id: "grant-dddd-44444444", clientName: "Codex", scopes: ["bardo:read"], createdAt: "2026-12-03T10:00:00.000Z"),
            AIConnection(id: "grant-eeee-55555555", clientName: "Codex", scopes: ["bardo:read"], createdAt: nil),
            AIConnection(id: "grant-ffff-66666666", clientName: "Bardo Desktop", scopes: ["bardo:app"], createdAt: "2026-10-01T10:00:00.000Z"),
        ]
        let rows = AIConnectionFormat.rows(connections, timeZone: utc)
        // Mismo cliente y misma fecha: referencia para distinguirlas.
        #expect(rows[0].reference == "11111111")
        #expect(rows[1].reference == "22222222")
        #expect(rows[0].detail == "\(rows[0].created!) · 11111111")
        // Mismo cliente con otra fecha: basta la fecha.
        #expect(rows[2].reference == nil)
        #expect(rows[2].detail == rows[2].created)
        // Sin fecha: referencia.
        #expect(rows[3].reference == nil)
        #expect(rows[4].reference == "55555555")
        #expect(rows[4].detail == "55555555")
        // Un cliente único no lleva detalle.
        #expect(rows[5].detail == "")
        #expect(rows[5].created != nil)
    }

    @Test func decodificaConexionesDefensivamente() throws {
        let json = #"""
        {"connections":[
          {"id":"g1","clientId":"bardo_ios","clientName":"Bardo para iPhone","firstParty":true,"scopes":["bardo:app"],"createdAt":"2026-12-11T10:00:00.000Z","lastUsedAt":null,"current":true},
          {"id":"g2","clientName":"Agente","scopes":["bardo:read"]},
          {"clientName":"sin id"}
        ]}
        """#
        let response = try JSONDecoder().decode(AIConnectionsResponse.self, from: Data(json.utf8))
        #expect(response.connections.map(\.id) == ["g1", "g2"])
        #expect(response.connections[0].current)
        #expect(response.connections[1].current == false)
        #expect(response.connections[1].firstParty == false)
        #expect(response.connections[1].lastUsedAt == nil)
    }
}

@Suite("Selector rápido")
struct SystemQuickSwitcherTests {
    private let guilds = [
        Guild(id: "g1", name: "Estudio Norte", icon: nil, channels: [
            DiscordChannel(id: "c1", name: "diseño", type: 0, category: nil),
            DiscordChannel(id: "c2", name: "producto", type: 0, category: nil),
            DiscordChannel(id: "c3", name: "daily", type: 2, category: nil),
        ]),
        Guild(id: "g2", name: "Club de Lectura", icon: nil, channels: [
            DiscordChannel(id: "c4", name: "diseno-de-portadas", type: 0, category: nil),
            DiscordChannel(id: "c5", name: "general", type: 0, category: nil),
        ]),
    ]

    @Test func normalizaSinTildesNiAlmohadilla() {
        #expect(QuickSwitcherSearch.normalize("  #Diseño  Gráfico ") == "diseno grafico")
        #expect(QuickSwitcherSearch.normalize("ÑANDÚ") == "nandu")
    }

    @Test func ordenaPorCercania() {
        let matches = QuickSwitcherSearch.rank(guilds: guilds, recents: [], query: "diseno")
        #expect(matches.map(\.channel.channelId) == ["c1", "c4"])
        #expect(matches[0].score == 0)
        #expect(matches[1].score == 1)
    }

    @Test func todasLasPalabrasDebenAparecer() {
        let matches = QuickSwitcherSearch.rank(guilds: guilds, recents: [], query: "general club")
        #expect(matches.map(\.channel.channelId) == ["c5"])
        #expect(QuickSwitcherSearch.rank(guilds: guilds, recents: [], query: "general norte").isEmpty)
        // El nombre del servidor también encuentra sus canales.
        let byGuild = QuickSwitcherSearch.rank(guilds: guilds, recents: [], query: "estudio")
        #expect(Set(byGuild.map(\.channel.channelId)) == ["c1", "c2", "c3"])
        #expect(byGuild.allSatisfy { $0.score == 3 })
    }

    @Test func recientesPrimeroYSinRepetir() {
        let recent = ChannelRef(guildId: "g1", guildName: "Estudio Norte", guildIcon: nil, channelId: "c3", channelName: "daily")
        let orphan = ChannelRef(guildId: "g9", guildName: "Otro", guildIcon: nil, channelId: "c9", channelName: "estudio-libre")
        let matches = QuickSwitcherSearch.rank(guilds: guilds, recents: [recent, orphan], query: "estudio")
        #expect(matches.first?.channel.channelId == "c9")
        #expect(matches[1].channel.channelId == "c3")
        #expect(matches[1].isRecent)
        #expect(matches.count == 4)
        #expect(matches.first(where: { $0.channel.channelId == "c3" })?.isVoice == true)
    }
}

@Suite("Recordatorios")
struct SystemReminderTests {
    private let zone = TimeZone(identifier: "America/Santiago")!
    private let channel = ChannelRef(guildId: "g1", guildName: "Estudio Norte", guildIcon: nil, channelId: "c1", channelName: "producto")

    private func date(_ iso: String) -> Date { BardoDates.parseISO(iso)! }

    private func plan(cards: [KanbanCard] = [], meetings: [Meeting] = [], now: Date, preferences: ReminderPreferences? = nil) -> [PlannedReminder] {
        var enabled = ReminderPreferences()
        enabled.enabled = true
        return ReminderPlanner.plan(channel: channel, channelName: "producto", guildName: "Estudio Norte",
                                    cards: cards, doneColumnID: "done", meetings: meetings, userID: "me",
                                    timeZone: zone, now: now, preferences: preferences ?? enabled, scheme: "bardo-ios")
    }

    private func card(_ id: String, due: String?, assignee: String? = "me", column: String = "todo", archived: Bool = false) -> KanbanCard {
        KanbanCard(id: id, number: 1, columnId: column, title: "Tarea \(id)",
                   assignee: assignee.map { KanbanCard.Assignee(id: $0, name: nil) }, dueDate: due,
                   archivedAt: archived ? "2026-12-01T00:00:00Z" : nil)
    }

    @Test func soloTareasTuyasAbiertasQueVencen() {
        let now = date("2026-12-11T10:00:00Z") // 07:00 en Santiago
        let reminders = plan(cards: [
            card("hoy", due: "2026-12-11"),
            card("manana", due: "2026-12-12"),
            card("vencida", due: "2026-12-10"),
            card("ajena", due: "2026-12-12", assignee: "otra"),
            card("hecha", due: "2026-12-12", column: "done"),
            card("archivada", due: "2026-12-12", archived: true),
            card("sinfecha", due: nil),
        ], now: now)
        #expect(reminders.map(\.itemID) == ["hoy", "manana"])
        // A las 09:00 del día en la zona del espacio (UTC-3 en diciembre).
        #expect(reminders[0].fireDate == date("2026-12-11T12:00:00Z"))
        #expect(reminders[0].title == "Tu tarea «Tarea hoy» vence hoy")
        #expect(reminders[0].body == "#producto · Estudio Norte")
        #expect(reminders[0].url.absoluteString == "bardo-ios://open?guild=g1&channel=c1&document=kanban-card:hoy")
        #expect(reminders[0].identifier(channelID: "c1") == "bardo.reminder.c1.task.hoy")
    }

    @Test func pasadaLaHoraNoSeAvisa() {
        let now = date("2026-12-11T13:00:00Z") // 10:00 en Santiago
        #expect(plan(cards: [card("hoy", due: "2026-12-11")], now: now).isEmpty)
    }

    @Test func reunionesDiezMinutosAntes() {
        let now = date("2026-12-11T10:00:00Z")
        let upcoming = Meeting(id: "m1", title: "Daily", date: nil, startTime: nil, timeZone: nil,
                               scheduledAt: "2026-12-11T15:00:00Z", targetDuration: 30, status: "scheduled")
        let live = Meeting(id: "m2", title: "En curso", date: nil, startTime: nil, timeZone: nil,
                           scheduledAt: "2026-12-11T15:00:00Z", targetDuration: 30, status: "live")
        let past = Meeting(id: "m3", title: "Antes", date: nil, startTime: nil, timeZone: nil,
                           scheduledAt: "2026-12-11T10:05:00Z", targetDuration: 30, status: "scheduled")
        let reminders = plan(meetings: [upcoming, live, past], now: now)
        #expect(reminders.map(\.itemID) == ["m1"])
        #expect(reminders[0].fireDate == date("2026-12-11T14:50:00Z"))
        #expect(reminders[0].title == "«Daily» empieza en 10 min")
        #expect(reminders[0].url.absoluteString == "bardo-ios://open?guild=g1&channel=c1&document=planner-session:m1")
    }

    @Test func respetaLasPreferencias() {
        let now = date("2026-12-11T10:00:00Z")
        let cards = [card("manana", due: "2026-12-12")]
        #expect(plan(cards: cards, now: now, preferences: ReminderPreferences()).isEmpty)
        var noTasks = ReminderPreferences()
        noTasks.enabled = true
        noTasks.tasks = false
        #expect(plan(cards: cards, now: now, preferences: noTasks).isEmpty)
        var early = ReminderPreferences()
        early.enabled = true
        early.taskHour = 8
        #expect(plan(cards: cards, now: now, preferences: early).first?.fireDate == date("2026-12-12T11:00:00Z"))
    }

    @Test func topePorCanal() {
        let now = date("2026-12-11T10:00:00Z")
        let cards = (1...30).map { card("t\($0)", due: BardoDates.addDays("2026-12-12", $0)) }
        let reminders = plan(cards: cards, now: now)
        #expect(reminders.count == ReminderPlanner.perChannelLimit)
        #expect(reminders.first?.itemID == "t1")
    }
}

@Suite("Reintentos visibles")
struct SystemAutoRetryTests {
    @Test func soloLoPasajero() {
        let unavailable = BardoError.server(status: 503, code: "discord_unavailable", message: "Discord no respondió.",
                                            detail: ServerErrorDetail(retryAfter: 5, payload: nil))
        #expect(AutoRetry.delay(for: unavailable, attempt: 1) == 5)
        #expect(AutoRetry.delay(for: .server(status: 429, code: "rate_limited", message: "x", detail: ServerErrorDetail(retryAfter: 60)), attempt: 1) == 60)
        #expect(AutoRetry.delay(for: .server(status: 429, code: "rate_limited", message: "x", detail: ServerErrorDetail(retryAfter: 600)), attempt: 1) == AutoRetry.maximumDelay)
        // Sin Retry-After: 2 s, 4 s, 8 s…
        #expect(AutoRetry.delay(for: .server(status: 502, code: "x", message: "x"), attempt: 1) == 2)
        #expect(AutoRetry.delay(for: .server(status: 502, code: "x", message: "x"), attempt: 3) == 8)
        #expect(AutoRetry.delay(for: unavailable, attempt: AutoRetry.maxAttempts + 1) == nil)
        for status in [400, 401, 403, 404, 409, 413, 422, 500] {
            #expect(AutoRetry.delay(for: .server(status: status, code: "x", message: "x"), attempt: 1) == nil)
        }
        #expect(AutoRetry.delay(for: .offline, attempt: 1) == nil)
        #expect(AutoRetry.waitsForNetwork(.offline))
    }

    @Test func erroresDeLaVueltaDelInicioDeSesion() {
        #expect(SessionStore.authErrorMessage("too_many") == "Demasiados intentos seguidos. Espera un minuto y vuelve a intentarlo.")
        #expect(SessionStore.authErrorMessage("expired") == "El inicio de sesión tardó demasiado. Vuelve a intentarlo.")
        #expect(SessionStore.authErrorMessage("cualquiera") == "No pudimos iniciar tu sesión con Discord. Vuelve a intentarlo.")
    }

    @Test func meDecodificaLaAutorizacion() throws {
        let json = #"{"user":{"id":"1","username":"ana","global_name":"Ana","avatar":null},"expiresAt":"2027-03-11T00:00:00.000Z","scopes":["bardo:app"],"grantId":"grant-1"}"#
        let me = try JSONDecoder().decode(MeResponse.self, from: Data(json.utf8))
        #expect(me.grantId == "grant-1")
        #expect(me.scopes == ["bardo:app"])
        let old = try JSONDecoder().decode(MeResponse.self, from: Data(#"{"user":{"id":"1"}}"#.utf8))
        #expect(old.grantId == nil)
    }
}

@Suite("Router del sistema")
struct SystemRouterTests {
    private let channel = ChannelRef(guildId: "g1", guildName: "Estudio", guildIcon: nil, channelId: "c1", channelName: "general")

    @Test func unPedidoSinCanalEsperaAlCanalElegido() {
        let router = ChannelRouter()
        router.chooseChannel(then: .newTask)
        #expect(router.showsQuickSwitcher)
        #expect(router.pending == .newTask)
        // El selector abre el canal elegido con el pedido pendiente.
        router.open(channel, destination: router.current == nil ? router.pending : nil)
        #expect(router.current == channel)
        #expect(router.pending == .newTask)
    }

    @Test func conCanalAbiertoNoSeReemplazaElPendiente() {
        let router = ChannelRouter()
        router.open(channel)
        router.chooseChannel(then: .newTask)
        #expect(router.pending == nil)
        #expect(router.showsQuickSwitcher)
    }

    @Test func cerrarOlvidaAccionesYAvisos() {
        let router = ChannelRouter()
        router.open(channel)
        router.apply(.newTask)
        router.launchDenied = .task
        router.close()
        #expect(router.current == nil)
        #expect(router.requestedAction == nil)
        #expect(router.launchDenied == nil)
    }
}

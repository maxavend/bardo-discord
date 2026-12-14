import Foundation
import Testing
@testable import Bardo

private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
    try ShellDecoding.decode(Data(json.utf8))
}

@Suite("Ajustes · contrato del Worker")
struct SettingsContractTests {
    /// Forma de GET /api/settings (settings-api.js, snapshot).
    static let snapshotJSON = """
    {"personal":{"taskDmNotices":true,"theme":null},
     "space":{"timeZone":null,"taskChannelNotices":false,"taskDmNotices":null,"name":"Estudio de diseño"},
     "server":{"timeZone":"America/Santiago","timeZoneDetected":true,"taskChannelNotices":null,"taskDmNotices":null},
     "defaults":{"timeZone":"America/Santiago","taskChannelNotices":true,"taskDmNotices":true},
     "effective":{"timeZone":"America/Santiago","taskChannelNotices":false,"taskDmNotices":true,
                  "sources":{"timeZone":"server","taskChannelNotices":"space","taskDmNotices":"default"}},
     "permissions":{"canEditServer":false,"canEditSpace":true},
     "bot":{"available":true,"checks":[
        {"id":"messages","label":"Publicar avisos en este canal","ok":true,"detail":null},
        {"id":"threads","label":"Crear hilos para hablar de una tarea","ok":false,"detail":"Este canal no admite hilos (por ejemplo, es un canal de voz)."},
        {"id":"dm","label":"Enviar mensajes directos","ok":null,"detail":"Si alguien tiene los mensajes directos cerrados, solo verá la mención."}]}}
    """

    @Test func decodificaLaFotoCompleta() throws {
        let snapshot = try decode(SettingsSnapshot.self, Self.snapshotJSON)
        #expect(snapshot.personal.theme == nil)
        #expect(snapshot.space.name == "Estudio de diseño")
        #expect(snapshot.space.taskChannelNotices == false)
        #expect(snapshot.space.taskDmNotices == nil)
        #expect(snapshot.server.timeZoneDetected)
        #expect(snapshot.effective.sources.timeZone == .server)
        #expect(snapshot.effective.sources.taskChannelNotices == .space)
        #expect(snapshot.permissions.canEditSpace && !snapshot.permissions.canEditServer)
        #expect(snapshot.bot?.checks.map(\.ok) == [true, false, nil])
        #expect(snapshot.serverTimeZone == "America/Santiago")
    }

    @Test func sinLoNecesarioNoSeConfirma() {
        #expect(throws: SettingsDecoding.unconfirmed) {
            _ = try decode(SettingsSnapshot.self, #"{"personal":{"taskDmNotices":true,"theme":"dark"}}"#)
        }
        #expect(throws: SettingsDecoding.unconfirmed) {
            _ = try decode(PersonalSettingsResponse.self, #"{"ok":true}"#)
        }
    }

    @Test func elPatchDeTemaDevuelveSoloLoPersonal() throws {
        let themeOnly = try decode(PersonalSettingsResponse.self, #"{"personal":{"taskDmNotices":false,"theme":"light"}}"#)
        #expect(themeOnly.personal.theme == .light)
        #expect(themeOnly.personal.taskDmNotices == false)
        #expect(themeOnly.snapshot == nil)
        let full = try decode(PersonalSettingsResponse.self, Self.snapshotJSON)
        #expect(full.snapshot?.space.name == "Estudio de diseño")
    }

    @Test func temasDesconocidosNoCuentan() throws {
        let personal = try decode(PersonalSettingsResponse.self, #"{"personal":{"taskDmNotices":null,"theme":"sepia"}}"#)
        #expect(personal.personal.theme == nil)
        #expect(personal.personal.taskDmNotices, "Sin valor, los mensajes directos siguen activos")
        #expect(ThemePreference(serverValue: " Dark ") == .dark)
    }

    @Test func botNoDisponible() throws {
        let bot = try JSONDecoder().decode(BotHealth.self, from: Data(#"{"available":false,"checks":[],"unavailable":true}"#.utf8))
        #expect(!bot.available && bot.unavailable)
    }

    @Test func elPatchMandaNullParaHeredar() throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        let inherit = try encoder.encode(SettingsPatch.timeZone(nil).setting("taskDmNotices", .null))
        #expect(String(decoding: inherit, as: UTF8.self) == #"{"taskDmNotices":null,"timeZone":null}"#)
        let zone = try encoder.encode(SettingsPatch.timeZone("Europe/Madrid"))
        #expect(String(decoding: zone, as: UTF8.self) == #"{"timeZone":"Europe\/Madrid"}"#)
        #expect(SettingsPatch.theme(.dark).isThemeOnly)
        #expect(!SettingsPatch.taskDmNotices(true).isThemeOnly)
    }

    @Test func detectadaDevuelveSiSeGuardo() throws {
        #expect(try decode(DetectedTimeZoneResponse.self, #"{"saved":true}"#).saved)
        #expect(try !decode(DetectedTimeZoneResponse.self, #"{}"#).saved)
    }

    /// resolveSettings del Worker: canal → servidor → Bardo.
    @Test func losEfectivosHeredan() {
        let defaults = SettingsDefaults()
        let effective = EffectiveSettings.resolve(
            server: ServerSettings(timeZone: "Europe/Madrid", taskDmNotices: false),
            space: SpaceSettings(taskChannelNotices: false),
            defaults: defaults
        )
        #expect(effective.timeZone == "Europe/Madrid")
        #expect(effective.sources.timeZone == .server)
        #expect(effective.taskChannelNotices == false)
        #expect(effective.sources.taskChannelNotices == .space)
        #expect(effective.taskDmNotices == false)
        #expect(EffectiveSettings.resolve(server: .init(), space: .init(), defaults: defaults).sources.timeZone == .default)
        #expect(SettingsSource.default.text == "Valor de Bardo")
    }

    @Test func nombreComoLoGuardaElWorker() {
        #expect(WorkspaceIdentity.normalized("  Estudio \n  de   diseño ") == "Estudio de diseño")
        #expect(WorkspaceIdentity.normalized("   ") == "")
    }
}

@Suite("Ajustes · textos de error")
struct SettingsCopyTests {
    @Test func cadaErrorConSuTexto() {
        #expect(SettingsCopy.message(for: .offline, saving: true) == "No pudimos conectar con Bardo. Revisa tu conexión e inténtalo de nuevo.")
        #expect(SettingsCopy.message(for: .unexpected, saving: true) == "No se pudo guardar el ajuste. Revisa tu conexión e inténtalo de nuevo.")
        #expect(SettingsCopy.message(for: .unexpected, saving: false) == "No se pudieron cargar los ajustes.")
        let forbidden = BardoError.server(status: 403, code: "space_settings_forbidden",
                                          message: "Solo quien gestiona este canal en Discord puede cambiar los ajustes del espacio.")
        #expect(SettingsCopy.message(for: forbidden, saving: true) == forbidden.message)
        let limited = BardoError.server(status: 429, code: "rate_limited", message: "Vas muy rápido.",
                                        detail: ServerErrorDetail(retryAfter: 4.2))
        #expect(SettingsCopy.message(for: limited, saving: true) == "Vas muy rápido. Puedes volver a intentarlo en 5 s.")
        let tooLarge = BardoError.server(status: 413, code: "too_large", message: "La solicitud es demasiado grande.")
        #expect(SettingsCopy.message(for: tooLarge, saving: true) == "La solicitud es demasiado grande.")
    }
}

@Suite("Ajustes · zonas horarias")
struct SettingsTimeZoneTests {
    private let january = try! Date("2026-01-15T12:00:00Z", strategy: .iso8601)
    private let july = try! Date("2026-07-15T12:00:00Z", strategy: .iso8601)

    @Test func describeComoLaWeb() {
        #expect(TimeZoneCatalog.describe("America/Santiago", at: january) == "Santiago · GMT-3")
        #expect(TimeZoneCatalog.describe("America/Santiago", at: july) == "Santiago · GMT-4")
        #expect(TimeZoneCatalog.describe("Asia/Kolkata", at: july) == "Kolkata · GMT+5:30")
        #expect(TimeZoneCatalog.describe("UTC", at: july) == "UTC · GMT")
        #expect(TimeZoneCatalog.describe("America/Argentina/Buenos_Aires", at: july) == "Buenos Aires · GMT-3")
        #expect(TimeZoneCatalog.region("Europe/Madrid") == "Europa")
        #expect(TimeZoneCatalog.region("UTC") == "")
    }

    @Test func sugeridasSinRepetirYSoloLasQueExisten() {
        let zones = ["UTC", "America/Santiago", "Europe/Madrid", "Asia/Tokyo", "America/Lima"]
        let suggested = TimeZoneCatalog.suggestions(current: "Asia/Tokyo", device: "America/Santiago", among: zones)
        #expect(suggested == ["Asia/Tokyo", "America/Santiago", "America/Lima", "Europe/Madrid", "UTC"])
    }

    @Test func buscaPorCiudadRegionYSinTildes() {
        #expect(TimeZoneCatalog.matches("America/Argentina/Buenos_Aires", query: "buenos aires"))
        #expect(TimeZoneCatalog.matches("America/Bogota", query: "bogotá"))
        #expect(TimeZoneCatalog.matches("Europe/Madrid", query: "europa"))
        #expect(!TimeZoneCatalog.matches("Europe/Madrid", query: "lima"))
        #expect(TimeZoneCatalog.all.first == "UTC")
        #expect(TimeZoneCatalog.all.contains("America/Santiago"))
    }
}

@Suite("Ajustes · tema y módulo de inicio")
struct SettingsPreferencesTests {
    @Test func laCuentaMandaAlSincronizar() {
        // syncThemePreference (theme-sync.js).
        #expect(ThemeLogic.syncAction(mine: .light, pending: true, remote: .dark) == .upload(.light))
        #expect(ThemeLogic.syncAction(mine: .light, pending: false, remote: nil) == .upload(.light))
        #expect(ThemeLogic.syncAction(mine: .light, pending: false, remote: .dark) == .adopt(.dark))
        #expect(ThemeLogic.syncAction(mine: nil, pending: false, remote: .system) == .adopt(.system))
        #expect(ThemeLogic.syncAction(mine: nil, pending: true, remote: nil) == .clear)
    }

    @Test func elTemaDeOtraCuentaNoSeHereda() {
        #expect(ThemeLogic.localPreference(stored: .light, owner: "a", userID: "b") == nil)
        #expect(ThemeLogic.localPreference(stored: .light, owner: "a", userID: "a") == .light)
        #expect(ThemeLogic.localPreference(stored: .light, owner: nil, userID: "a") == .light)
        #expect(ThemeLogic.localPreference(stored: .light, owner: "a", userID: nil) == .light)
        #expect(ThemePreference.fallback == .dark)
    }

    @Test func unaEleccionDuranteLaSincronizacionNoSePierde() async {
        let defaults = UserDefaults(suiteName: "bardo-tests-\(UUID().uuidString)")!
        let preferences = PersonalPreferences(defaults: defaults)
        preferences.activate(userID: "u1")
        // La cuenta dice «oscuro», pero la persona elige «claro» mientras se consulta.
        let api = RacingShellAPI(remote: .dark)
        api.whileFetching = { await preferences.chooseTheme(.light, using: api) }
        await preferences.syncTheme(using: api)
        #expect(preferences.theme == .light)
        #expect(api.uploaded == [.light])
        #expect(!preferences.themePending)
    }

    @Test func recuerdaElUltimoModulo() {
        let defaults = UserDefaults(suiteName: "bardo-tests-\(UUID().uuidString)")!
        let preferences = PersonalPreferences(defaults: defaults)
        preferences.activate(userID: "u1")
        #expect(preferences.initialTab() == .home)
        preferences.rememberTab(.tasks)
        preferences.rememberTab(.home) // Inicio no cuenta.
        #expect(preferences.initialTab() == .home, "Con «Inicio», siempre Inicio")
        preferences.setStartModule(.last)
        #expect(preferences.initialTab() == .tasks)

        // Otra cuenta en el mismo dispositivo empieza en Inicio.
        preferences.activate(userID: "u2")
        #expect(preferences.startModule == .home)
        #expect(preferences.initialTab() == .home)
        preferences.activate(userID: "u1")
        #expect(preferences.initialTab() == .tasks)
    }

    @Test func modulosComoLaWeb() {
        #expect(ThemeLogic.moduleKey(for: .meetings) == "#planner")
        #expect(ThemeLogic.moduleKey(for: .home) == nil)
        #expect(ThemeLogic.tab(forModuleKey: "#kanban") == .tasks)
        #expect(ThemeLogic.tab(forModuleKey: "#otro") == nil)
    }

    @Test func nombreDelEspacioCuentaComoElWorker() {
        // name.length en JS: un emoji cuenta 2 unidades UTF-16.
        #expect(WorkspaceIdentity.length("Diseño") == 6)
        #expect(WorkspaceIdentity.length("🎨") == 2)
        let emojis = String(repeating: "🎨", count: 31)
        let clamped = WorkspaceIdentity.clamped(emojis)
        #expect(WorkspaceIdentity.length(clamped) == 60)
        #expect(clamped == String(repeating: "🎨", count: 30))
        // Sin partir un carácter: 59 letras + emoji no cabe.
        #expect(WorkspaceIdentity.clamped(String(repeating: "a", count: 59) + "🎨") == String(repeating: "a", count: 59))
        #expect(WorkspaceIdentity.clamped("corto") == "corto")
    }

    @Test func comandosDeAyuda() {
        let names = DiscordSlashCommands.groups.flatMap(\.commands).map(\.name)
        #expect(names == ["/bardo", "/doc-new", "/doc-upload", "/docs", "/reu-new", "/reus", "/tarea", "/tareas", "/ayuda", "/upload-docs"])
        #expect(DiscordSlashCommands.discordURL(guildID: "1", channelID: "2")?.absoluteString == "https://discord.com/channels/1/2")
    }
}

/// Ajustes falsos: `whileFetching` corre mientras se consulta lo personal.
private final class RacingShellAPI: ShellAPI {
    let remote: ThemePreference?
    var whileFetching: (() async -> Void)?
    private(set) var uploaded: [ThemePreference] = []

    init(remote: ThemePreference?) { self.remote = remote }

    func context() async throws -> ChannelContext {
        ChannelContext(channelName: "x", guildName: "g", guildIcon: nil, workspaceName: nil, timeZone: nil)
    }
    func settings() async throws -> SettingsSnapshot { throw BardoError.unexpected }
    func personalSettings() async throws -> PersonalSettings {
        let hook = whileFetching
        whileFetching = nil
        await hook?()
        return PersonalSettings(taskDmNotices: true, theme: remote)
    }
    func updatePersonalSettings(_ patch: SettingsPatch) async throws -> PersonalSettingsResponse {
        if case .string(let raw)? = patch.fields["theme"], let theme = ThemePreference(rawValue: raw) { uploaded.append(theme) }
        return PersonalSettingsResponse(personal: PersonalSettings(taskDmNotices: true, theme: uploaded.last))
    }
    func updateSpaceSettings(_ patch: SettingsPatch) async throws -> SettingsSnapshot { throw BardoError.unexpected }
    func updateServerSettings(_ patch: SettingsPatch) async throws -> SettingsSnapshot { throw BardoError.unexpected }
    func reportDetectedTimeZone(_ identifier: String) async throws -> Bool { false }
}

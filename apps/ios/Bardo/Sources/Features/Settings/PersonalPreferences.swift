import Foundation
import Observation
import SwiftUI

/// Preferencias de la persona que viven en este dispositivo: el tema (copia
/// del de su cuenta, para arrancar ya con el correcto) y «Al abrir Bardo» con
/// el último módulo usado. Port de theme-sync.js, discord-theme.js y
/// settings-client.js (getStartModulePreference / rememberLastModule).
///
/// Es una sola instancia para toda la app: la raíz aplica el tema y el router
/// elige la pestaña inicial con ella, sin depender de un canal abierto.
@Observable
final class PersonalPreferences {
    static let shared = PersonalPreferences()

    enum StartModule: String, CaseIterable, Identifiable, Sendable {
        case home, last

        var id: String { rawValue }
        var label: String {
            switch self {
            case .home: "Inicio"
            case .last: "Lo último que usaste"
            }
        }
    }

    private enum Keys {
        static let theme = "bardo.ios.theme.preference.v1"
        static let themeOwner = "bardo.ios.theme.owner.v1"
        static let themePending = "bardo.ios.theme.pending.v1"
        static func startModule(_ user: String) -> String { "bardo.ios.settings.start-module.v1:\(user)" }
        static func lastModule(_ user: String) -> String { "bardo.ios.settings.last-module.v1:\(user)" }
    }

    @ObservationIgnored private let defaults: UserDefaults
    private(set) var activeUserID: String?
    private(set) var storedTheme: ThemePreference?
    private(set) var themeOwner: String?
    private(set) var themePending: Bool
    private(set) var startModule: StartModule = .home
    /// Usuarios cuyo tema ya se sincronizó en esta ejecución.
    @ObservationIgnored private var syncedThemeUsers: Set<String> = []
    @ObservationIgnored private var syncingTheme = false
    /// Sube en cada elección manual: una sincronización que empezó antes no la pisa.
    @ObservationIgnored private(set) var themeChoices = 0

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        storedTheme = ThemePreference(serverValue: defaults.string(forKey: Keys.theme))
        themeOwner = defaults.string(forKey: Keys.themeOwner)
        themePending = defaults.bool(forKey: Keys.themePending)
    }

    // MARK: Persona activa

    /// La raíz lo llama al cambiar la sesión. Sin sesión, vale el tema guardado.
    func activate(userID: String?) {
        guard activeUserID != userID else { return }
        activeUserID = userID
        startModule = userID.flatMap { defaults.string(forKey: Keys.startModule($0)) }
            .flatMap(StartModule.init(rawValue:)) ?? .home
    }

    // MARK: Tema

    /// El tema de esta persona en este dispositivo. El de otra cuenta no se hereda.
    var theme: ThemePreference {
        ThemeLogic.localPreference(stored: storedTheme, owner: themeOwner, userID: activeUserID) ?? ThemePreference.fallback
    }

    /// Para `.preferredColorScheme`: nil sigue al sistema.
    var colorScheme: ColorScheme? {
        switch theme {
        case .light: .light
        case .dark: .dark
        case .system: nil
        }
    }

    /// Elección manual: se aplica al tiro, se guarda en el dispositivo y se sube
    /// a la cuenta. Sin canal o sin conexión queda pendiente y se sube al abrir uno.
    func chooseTheme(_ preference: ThemePreference, using api: (any ShellAPI)?) async {
        themeChoices += 1
        store(theme: preference, owner: activeUserID)
        guard activeUserID != nil else { return }
        guard let api else {
            setPending(true)
            return
        }
        await upload(preference, using: api)
    }

    /// Al abrir un canal: la cuenta manda. Una elección local sin subir se sube;
    /// la de otra cuenta no se hereda. Una vez por persona y ejecución.
    func syncTheme(using api: any ShellAPI) async {
        guard let userID = activeUserID, !syncedThemeUsers.contains(userID), !syncingTheme else { return }
        syncingTheme = true
        defer { syncingTheme = false }
        let choicesBefore = themeChoices
        let remote: ThemePreference?
        do {
            remote = try await api.personalSettings().theme
        } catch {
            return // Sin conexión: se intenta en la próxima apertura.
        }
        guard activeUserID == userID else { return }
        syncedThemeUsers.insert(userID)
        // La persona eligió un tema mientras se consultaba la cuenta: esa
        // elección ya se está subiendo y vale más que lo que llegó.
        guard themeChoices == choicesBefore else { return }
        let mine = ThemeLogic.localPreference(stored: storedTheme, owner: themeOwner, userID: userID, inheritUnowned: true)
        switch ThemeLogic.syncAction(mine: mine, pending: themePending, remote: remote) {
        case .upload(let preference):
            store(theme: preference, owner: userID)
            await upload(preference, using: api)
        case .adopt(let preference):
            store(theme: preference, owner: userID)
        case .clear:
            clearTheme()
        }
    }

    /// El tema que vino con los ajustes (al abrir Ajustes).
    /// `since` es `themeChoices` al pedirlos: una elección hecha mientras tanto gana.
    func adoptRemoteTheme(_ remote: ThemePreference?, since choices: Int? = nil) {
        guard let remote, !themePending, activeUserID != nil else { return }
        if let choices, choices != themeChoices { return }
        store(theme: remote, owner: activeUserID)
    }

    private func upload(_ preference: ThemePreference, using api: any ShellAPI) async {
        do {
            _ = try await api.updatePersonalSettings(.theme(preference))
            setPending(false)
        } catch {
            setPending(true)
        }
    }

    private func store(theme: ThemePreference, owner: String?) {
        storedTheme = theme
        defaults.set(theme.rawValue, forKey: Keys.theme)
        if let owner {
            themeOwner = owner
            defaults.set(owner, forKey: Keys.themeOwner)
        }
    }

    private func clearTheme() {
        storedTheme = nil
        themeOwner = nil
        defaults.removeObject(forKey: Keys.theme)
        defaults.removeObject(forKey: Keys.themeOwner)
        setPending(false)
    }

    private func setPending(_ pending: Bool) {
        themePending = pending
        defaults.set(pending, forKey: Keys.themePending)
    }

    // MARK: Al abrir Bardo

    func setStartModule(_ value: StartModule) {
        startModule = value
        guard let user = activeUserID else { return }
        defaults.set(value.rawValue, forKey: Keys.startModule(user))
    }

    /// Recuerda el último módulo (Inicio no cuenta, como en la web).
    func rememberTab(_ tab: ChannelTab) {
        guard let user = activeUserID, let module = ThemeLogic.moduleKey(for: tab) else { return }
        defaults.set(module, forKey: Keys.lastModule(user))
    }

    /// Pestaña con la que se abre un canal: Inicio, o lo último que usaste.
    func initialTab() -> ChannelTab {
        guard startModule == .last, let user = activeUserID else { return .home }
        return ThemeLogic.tab(forModuleKey: defaults.string(forKey: Keys.lastModule(user))) ?? .home
    }
}

/// Reglas puras del tema y de los módulos, para probarlas sin la app.
enum ThemeLogic {
    enum SyncAction: Equatable {
        case upload(ThemePreference)
        case adopt(ThemePreference)
        case clear
    }

    /// La copia local vale para esta persona si la eligió ella. Sin dueño
    /// (anterior a guardarla por cuenta) la hereda solo al sincronizar, como la web.
    static func localPreference(stored: ThemePreference?, owner: String?, userID: String?, inheritUnowned: Bool = true) -> ThemePreference? {
        guard let stored else { return nil }
        guard let userID else { return stored }
        if owner == nil { return inheritUnowned ? stored : nil }
        return owner == userID ? stored : nil
    }

    /// syncThemePreference de la web: si hay una elección propia pendiente o la
    /// cuenta no tiene, se sube; si la cuenta tiene, se adopta; si nadie, se borra.
    static func syncAction(mine: ThemePreference?, pending: Bool, remote: ThemePreference?) -> SyncAction {
        if let mine, pending || remote == nil { return .upload(mine) }
        if let remote { return .adopt(remote) }
        return .clear
    }

    /// Mismos módulos que la web recuerda (#docs, #planner, #kanban, #voice).
    static func moduleKey(for tab: ChannelTab) -> String? {
        switch tab {
        case .home: nil
        case .docs: "#docs"
        case .meetings: "#planner"
        case .tasks: "#kanban"
        case .voice: "#voice"
        }
    }

    static func tab(forModuleKey key: String?) -> ChannelTab? {
        switch key {
        case "#docs": .docs
        case "#planner": .meetings
        case "#kanban": .tasks
        case "#voice": .voice
        default: nil
        }
    }
}

// MARK: Raíz

extension View {
    /// Aplica el tema de la persona a toda la ventana y activa sus preferencias
    /// al cambiar la sesión. Va en la raíz, dentro de `.environment(session)`.
    func bardoPersonalPreferences() -> some View {
        modifier(PersonalPreferencesRoot())
    }
}

private struct PersonalPreferencesRoot: ViewModifier {
    @Environment(SessionStore.self) private var session
    private let preferences = PersonalPreferences.shared

    func body(content: Content) -> some View {
        content
            .preferredColorScheme(preferences.colorScheme)
            .onChange(of: session.user?.id, initial: true) { _, id in
                preferences.activate(userID: id)
            }
            .task { BardoTips.configure() }
    }
}

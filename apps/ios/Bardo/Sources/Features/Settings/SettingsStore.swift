import Foundation
import Observation
import SwiftUI

/// Ajustes abiertos en una hoja. Se cargan al abrirla (GET /api/settings
/// consulta a Discord: nunca al abrir un canal) y cada cambio se guarda al
/// tiro, como en la web. Un error al guardar no borra lo que se veía.
@Observable
final class SettingsStore {
    enum Level: String { case personal, space, server }

    /// Sin canal abierto (Mis servidores) solo hay lo personal.
    let hasChannel: Bool
    private(set) var snapshot: SettingsSnapshot?
    private(set) var personal: PersonalSettings?
    private(set) var loadError: BardoError?
    private(set) var isLoading = false
    /// Campo que se está guardando («taskDmNotices», «name»…), para el indicador.
    private(set) var savingField: String?
    /// Último error al guardar, con el texto para la persona.
    var saveError: String?
    /// Sube en cada guardado correcto (para la vibración y el aviso).
    private(set) var savedCount = 0
    /// Hasta cuándo pide esperar el servidor (429).
    private(set) var retryAfterUntil: Date?

    @ObservationIgnored private var resolveAPI: () async throws -> any ShellAPI
    @ObservationIgnored private var api: (any ShellAPI)?
    /// Después de guardar algo del espacio o del servidor (nombre y zona en la cabecera).
    @ObservationIgnored var onContextChange: (() async -> Void)?

    init(api: any ShellAPI, hasChannel: Bool = true) {
        self.api = api
        self.hasChannel = hasChannel
        resolveAPI = { api }
    }

    /// Sin canal: el token se pide solo cuando hace falta (al abrir Ajustes).
    init(resolve: @escaping () async throws -> any ShellAPI) {
        hasChannel = false
        resolveAPI = resolve
    }

    var isSaving: Bool { savingField != nil }

    // MARK: Carga

    func load() async {
        guard !isLoading else { return }
        isLoading = true
        loadError = nil
        defer { isLoading = false }
        let themeChoices = PersonalPreferences.shared.themeChoices
        do {
            let api = try await shellAPI()
            if hasChannel {
                let loaded = try await api.settings()
                snapshot = loaded
                personal = loaded.personal
            } else {
                personal = try await api.personalSettings()
            }
            PersonalPreferences.shared.adoptRemoteTheme(personal?.theme, since: themeChoices)
        } catch {
            let bardo = error.asBardoError
            loadError = bardo
            noteRetryAfter(bardo)
        }
    }

    /// El cliente de Ajustes (en Mis servidores, pide el token de un canal reciente).
    func shellAPI() async throws -> any ShellAPI {
        if let api { return api }
        let resolved = try await resolveAPI()
        api = resolved
        return resolved
    }

    // MARK: Cambios

    /// Guarda un cambio. Devuelve si se guardó.
    @discardableResult
    func save(_ level: Level, _ patch: SettingsPatch, field: String) async -> Bool {
        guard !isSaving else { return false }
        savingField = field
        saveError = nil
        defer { savingField = nil }
        do {
            let api = try await shellAPI()
            switch level {
            case .personal:
                let response = try await api.updatePersonalSettings(patch)
                personal = response.personal
                if let full = response.snapshot { snapshot = full } else { snapshot?.personal = response.personal }
            case .space:
                snapshot = try await api.updateSpaceSettings(patch)
                personal = snapshot?.personal ?? personal
            case .server:
                snapshot = try await api.updateServerSettings(patch)
                personal = snapshot?.personal ?? personal
            }
            savedCount += 1
            if level != .personal { await onContextChange?() }
            return true
        } catch {
            let bardo = error.asBardoError
            noteRetryAfter(bardo)
            saveError = SettingsCopy.message(for: bardo, saving: true)
            return false
        }
    }

    private func noteRetryAfter(_ error: BardoError) {
        guard error.status == 429, let seconds = error.retryAfter, seconds > 0 else { return }
        retryAfterUntil = Date().addingTimeInterval(seconds)
    }

    /// Cuánto falta para poder reintentar, o nil si ya se puede.
    func secondsUntilRetry(now: Date = .now) -> Int? {
        guard let until = retryAfterUntil, until > now else { return nil }
        return Int(until.timeIntervalSince(now).rounded(.up))
    }
}

/// Textos de Ajustes para cada error (los del servidor ya vienen en español).
enum SettingsCopy {
    static func message(for error: BardoError, saving: Bool) -> String {
        switch error {
        case .offline:
            return "No pudimos conectar con Bardo. Revisa tu conexión e inténtalo de nuevo."
        case .sessionEnded:
            return "Tu sesión terminó. Vuelve a iniciar sesión con Discord."
        case .server(let status, let code, let message, _):
            if status == 429 {
                let wait = error.retryAfter.map { " Puedes volver a intentarlo en \(max(1, Int($0.rounded(.up)))) s." } ?? ""
                return message + wait
            }
            if code == "channel_required" {
                return "Abre un canal para ver y cambiar estos ajustes."
            }
            if status >= 500 && message == BardoError.unexpected.errorDescription {
                return saving
                    ? "No se pudo guardar el ajuste. Revisa tu conexión e inténtalo de nuevo."
                    : "No se pudieron cargar los ajustes."
            }
            return message
        case .cancelled, .unexpected:
            return saving
                ? "No se pudo guardar el ajuste. Revisa tu conexión e inténtalo de nuevo."
                : "No se pudieron cargar los ajustes."
        }
    }
}

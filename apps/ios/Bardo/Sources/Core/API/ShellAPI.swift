import Foundation

/// Lo del canal que no es de un módulo: su contexto (nombre, servidor, zona
/// horaria, personas) y sus ajustes en tres niveles (src/settings-api.js).
/// Todas las llamadas de Ajustes necesitan el token de un canal.
protocol ShellAPI {
    func context() async throws -> ChannelContext

    /// GET /api/settings: personal, espacio, servidor, efectivos, permisos y bot.
    /// Consulta a Discord (permisos y bot): pedirlo solo al abrir Ajustes.
    func settings() async throws -> SettingsSnapshot
    /// GET /api/settings/personal: solo lo personal, sin Discord (tema al abrir).
    func personalSettings() async throws -> PersonalSettings
    /// PATCH /api/settings/personal {taskDmNotices?, theme?}.
    func updatePersonalSettings(_ patch: SettingsPatch) async throws -> PersonalSettingsResponse
    /// PATCH /api/settings/space {name?, timeZone?, taskChannelNotices?, taskDmNotices?} (null hereda).
    func updateSpaceSettings(_ patch: SettingsPatch) async throws -> SettingsSnapshot
    /// PATCH /api/settings/server {timeZone?, taskChannelNotices?, taskDmNotices?} (null hereda).
    func updateServerSettings(_ patch: SettingsPatch) async throws -> SettingsSnapshot
    /// POST /api/settings/detected-time-zone: true solo si el servidor no tenía zona.
    func reportDetectedTimeZone(_ identifier: String) async throws -> Bool
}

extension ChannelConnection: ShellAPI {
    func context() async throws -> ChannelContext {
        try await get("api/discord/channel-context")
    }

    func settings() async throws -> SettingsSnapshot {
        let (data, _) = try await getData("api/settings", accept: "application/json")
        return try ShellDecoding.decode(data)
    }

    func personalSettings() async throws -> PersonalSettings {
        let (data, _) = try await getData("api/settings/personal", accept: "application/json")
        let response: PersonalSettingsResponse = try ShellDecoding.decode(data)
        return response.personal
    }

    func updatePersonalSettings(_ patch: SettingsPatch) async throws -> PersonalSettingsResponse {
        let (data, _) = try await sendForData("PATCH", "api/settings/personal", body: patch, accept: "application/json")
        return try ShellDecoding.decode(data)
    }

    func updateSpaceSettings(_ patch: SettingsPatch) async throws -> SettingsSnapshot {
        let (data, _) = try await sendForData("PATCH", "api/settings/space", body: patch, accept: "application/json")
        return try ShellDecoding.decode(data)
    }

    func updateServerSettings(_ patch: SettingsPatch) async throws -> SettingsSnapshot {
        let (data, _) = try await sendForData("PATCH", "api/settings/server", body: patch, accept: "application/json")
        return try ShellDecoding.decode(data)
    }

    func reportDetectedTimeZone(_ identifier: String) async throws -> Bool {
        struct Body: Encodable { let timeZone: String }
        // Repetirlo no hace daño: el servidor nunca pisa una zona ya guardada.
        let response: DetectedTimeZoneResponse = try await send(
            "POST", "api/settings/detected-time-zone", body: Body(timeZone: identifier), retry: .interactive
        )
        return response.saved
    }
}

enum ShellDecoding {
    /// Decodifica una respuesta 2xx de Ajustes. Si falta lo necesario, el error
    /// dice lo mismo que la web: «Bardo no pudo confirmar los ajustes…».
    static func decode<T: Decodable>(_ data: Data) throws -> T {
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch let error as BardoError {
            throw error
        } catch {
            throw SettingsDecoding.unconfirmed
        }
    }
}

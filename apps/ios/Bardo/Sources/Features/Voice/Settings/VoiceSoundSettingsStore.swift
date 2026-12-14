import Foundation

/// Guarda los ajustes de sonido por cuenta en UserDefaults, con la clave y la
/// forma de la web (`bardo-sound-settings-v1:<userId>`, un JSON normalizado).
nonisolated enum VoiceSoundSettingsStore {
    static func read(userID: String, defaults: UserDefaults = .standard) -> VoiceSoundSettings {
        let key = VoiceSoundSettings.storageKey(userID: userID)
        let raw = defaults.string(forKey: key).map { Data($0.utf8) }
        return VoiceSoundSettings.normalized(fromJSON: raw)
    }

    static func save(_ settings: VoiceSoundSettings, userID: String, defaults: UserDefaults = .standard) {
        let key = VoiceSoundSettings.storageKey(userID: userID)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        guard let data = try? encoder.encode(VoiceSoundSettings.normalized(fromJSON: try? encoder.encode(settings))),
              let text = String(data: data, encoding: .utf8) else { return }
        defaults.set(text, forKey: key)
    }
}

import Foundation
import Observation

/// Canales abiertos hace poco, por persona y solo en este dispositivo. Como en
/// la web: cinco como máximo, y se olvida un canal que ya no se puede abrir.
@Observable
final class RecentChannels {
    private struct Stored: Codable {
        var userId: String
        var channels: [ChannelRef]
    }

    private static let key = "bardo.ios.recentChannels.v1"
    private static let limit = 5

    private let defaults: UserDefaults
    private(set) var channels: [ChannelRef] = []
    private var userID: String?

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    func load(for userID: String) {
        self.userID = userID
        guard let data = defaults.data(forKey: Self.key),
              let stored = try? JSONDecoder().decode(Stored.self, from: data),
              stored.userId == userID else {
            channels = []
            return
        }
        channels = stored.channels
    }

    func remember(_ channel: ChannelRef) {
        channels.removeAll { $0.id == channel.id }
        channels.insert(channel, at: 0)
        channels = Array(channels.prefix(Self.limit))
        save()
    }

    /// Actualiza los nombres de un canal ya guardado (un enlace lo abre solo con
    /// ids; el contexto trae después el nombre real), sin cambiar el orden.
    func refreshNames(_ channel: ChannelRef) {
        guard let index = channels.firstIndex(where: { $0.id == channel.id }), channels[index] != channel else { return }
        channels[index] = channel
        save()
    }

    func forget(_ channel: ChannelRef) {
        channels.removeAll { $0.id == channel.id }
        save()
    }

    func clear() {
        channels = []
        userID = nil
        defaults.removeObject(forKey: Self.key)
    }

    /// Recientes guardados de la última persona que entró, sin cargarlos: para
    /// Atajos, Siri y Spotlight, que corren aunque no haya una pantalla abierta.
    static func stored(defaults: UserDefaults = .standard) -> [ChannelRef] {
        guard let data = defaults.data(forKey: key),
              let stored = try? JSONDecoder().decode(Stored.self, from: data) else { return [] }
        return stored.channels
    }

    var recentGuildIDs: [String] {
        var seen = Set<String>()
        return channels.map(\.guildId).filter { seen.insert($0).inserted }
    }

    private func save() {
        guard let userID, let data = try? JSONEncoder().encode(Stored(userId: userID, channels: channels)) else { return }
        defaults.set(data, forKey: Self.key)
    }
}

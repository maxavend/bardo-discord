import Foundation

/// Última lista de Mis servidores de cada persona, en Caches de este
/// dispositivo: sin conexión (o mientras carga) se muestra lo último guardado,
/// como «Estás viendo la última copia de este dispositivo» en la web.
enum DirectoryCache {
    private struct StoredChannel: Codable {
        let id: String
        let name: String
        let type: Int
        let category: String?
    }

    private struct StoredGuild: Codable {
        let id: String
        let name: String
        let icon: String?
        let channels: [StoredChannel]?
    }

    private struct Stored: Codable {
        let userId: String
        let savedAt: Date
        let guilds: [StoredGuild]
        let truncated: Bool
    }

    private static var fileURL: URL? {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?
            .appending(path: "bardo-directory.json")
    }

    static func save(_ directory: ChannelDirectory, userID: String) {
        guard let fileURL else { return }
        let stored = Stored(
            userId: userID,
            savedAt: Date(),
            guilds: directory.guilds.map { guild in
                StoredGuild(id: guild.id, name: guild.name, icon: guild.icon, channels: guild.channels?.map {
                    StoredChannel(id: $0.id, name: $0.name, type: $0.type, category: $0.category)
                })
            },
            truncated: directory.truncated
        )
        guard let data = try? JSONEncoder().encode(stored) else { return }
        try? data.write(to: fileURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    /// Lo guardado para esta persona y cuándo se guardó.
    static func load(userID: String) -> (directory: ChannelDirectory, savedAt: Date)? {
        guard let fileURL, let data = try? Data(contentsOf: fileURL),
              let stored = try? JSONDecoder().decode(Stored.self, from: data),
              stored.userId == userID else { return nil }
        let guilds = stored.guilds.map { guild in
            Guild(id: guild.id, name: guild.name, icon: guild.icon, channels: guild.channels?.map {
                DiscordChannel(id: $0.id, name: $0.name, type: $0.type, category: $0.category)
            })
        }
        return (ChannelDirectory(guilds: guilds, truncated: stored.truncated, partial: false), stored.savedAt)
    }

    static func clear() {
        guard let fileURL else { return }
        try? FileManager.default.removeItem(at: fileURL)
    }
}

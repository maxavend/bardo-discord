import Foundation

/// Copia local del tablero y de la cola de cambios, por canal. Vive en
/// Application Support con protección de datos (hasta el primer desbloqueo) y
/// fuera de las copias de seguridad: son datos privados del canal. Se borra al
/// perder el acceso, al cerrar sesión y si cambia la persona.
struct KanbanCacheSnapshot: Codable {
    var version = 1
    var userID: String?
    var server: KanbanServerState
    var ops: [KanbanOp]
}

enum KanbanCache {
    private static var directory: URL? {
        guard let base = try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true) else { return nil }
        return base.appending(path: "Kanban", directoryHint: .isDirectory)
    }

    private static func file(for scope: String) -> URL? {
        let safe = scope.unicodeScalars.map { CharacterSet.alphanumerics.contains($0) || $0 == "-" || $0 == "_" ? String($0) : "_" }.joined()
        return directory?.appending(path: "board-\(safe).json")
    }

    static func load(scope: String) -> KanbanCacheSnapshot? {
        guard let url = file(for: scope), let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(KanbanCacheSnapshot.self, from: data)
    }

    static func save(_ snapshot: KanbanCacheSnapshot, scope: String) {
        guard let directory, let url = file(for: scope), let data = try? JSONEncoder().encode(snapshot) else { return }
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            var mutable = url
            try? mutable.setResourceValues(values)
        } catch {
            // Disco lleno o bloqueado: la sesión sigue en memoria.
        }
    }

    static func remove(scope: String) {
        guard let url = file(for: scope) else { return }
        try? FileManager.default.removeItem(at: url)
    }

    /// Borra todas las copias (al cerrar sesión).
    static func removeAll() {
        guard let directory else { return }
        try? FileManager.default.removeItem(at: directory)
    }
}

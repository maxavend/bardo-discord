import Foundation

/// Notas de voz en archivos, una carpeta por cuenta (el `personal:<userId>`
/// de la web):
///
///     <raíz>/<userId>/notes.json        metadatos (forma de personal-notes)
///     <raíz>/<userId>/audio/<id>.m4a     el audio de cada nota
///     <raíz>/<userId>/inprogress/        grabaciones en curso (CAF + marcador)
///
/// Todo con protección de datos «hasta el primer desbloqueo», así se puede
/// seguir grabando con la pantalla bloqueada. El índice se escribe de forma
/// atómica: un cierre a mitad de escritura no lo corrompe.
actor VoiceNoteFileStore {
    let root: URL
    private var cache: [String: [VoiceNote]] = [:]
    private let manager = FileManager.default

    init(root: URL) {
        self.root = root
    }

    /// Application Support/VoiceNotes (excluida de nada: entra en la copia de seguridad del iPhone).
    static func deviceRoot() -> URL {
        URL.applicationSupportDirectory.appending(path: "VoiceNotes", directoryHint: .isDirectory)
    }

    // MARK: Carpetas

    /// Solo caracteres seguros: el id de Discord son dígitos.
    nonisolated static func folderName(userID: String) -> String {
        let safe = userID.unicodeScalars.map { CharacterSet.alphanumerics.contains($0) || $0 == "-" || $0 == "_" ? String($0) : "_" }.joined()
        return safe.isEmpty ? "_" : safe
    }

    func accountFolder(_ userID: String) throws -> URL {
        let folder = root.appending(path: Self.folderName(userID: userID), directoryHint: .isDirectory)
        try ensureDirectory(folder)
        return folder
    }

    private func audioFolder(_ userID: String) throws -> URL {
        let folder = try accountFolder(userID).appending(path: "audio", directoryHint: .isDirectory)
        try ensureDirectory(folder)
        return folder
    }

    func workDirectory(userID: String) throws -> URL {
        let folder = try accountFolder(userID).appending(path: "inprogress", directoryHint: .isDirectory)
        try ensureDirectory(folder)
        return folder
    }

    private func ensureDirectory(_ url: URL) throws {
        guard !manager.fileExists(atPath: url.path) else { return }
        try manager.createDirectory(at: url, withIntermediateDirectories: true,
                                    attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
    }

    private func indexURL(_ userID: String) throws -> URL {
        try accountFolder(userID).appending(path: "notes.json")
    }

    // MARK: Lectura

    /// `listPersonal`: todas las notas de la cuenta, de la más nueva a la más antigua.
    func notes(userID: String) throws -> [VoiceNote] {
        if let cached = cache[userID] { return cached }
        let url = try indexURL(userID)
        guard manager.fileExists(atPath: url.path) else {
            cache[userID] = []
            return []
        }
        let data = try Data(contentsOf: url)
        // Una fila ilegible no tumba la biblioteca entera.
        let rows = (try JSONSerialization.jsonObject(with: data) as? [Any]) ?? []
        let decoder = JSONDecoder()
        let notes = rows.compactMap { row -> VoiceNote? in
            guard let json = try? JSONSerialization.data(withJSONObject: row) else { return nil }
            return try? decoder.decode(VoiceNote.self, from: json)
        }
        let sorted = VoiceFormat.sortedNewestFirst(notes)
        cache[userID] = sorted
        return sorted
    }

    /// Si el índice de la cuenta ya existe (para sembrar la demo una sola vez).
    func hasIndex(userID: String) throws -> Bool {
        manager.fileExists(atPath: try indexURL(userID).path)
    }

    /// `getPersonalMetadata`.
    func note(id: String, userID: String) throws -> VoiceNote? {
        try notes(userID: userID).first { $0.id == id }
    }

    /// El archivo de audio de la nota, si está en este dispositivo.
    func audioURL(noteID: String, userID: String) throws -> URL? {
        guard let note = try note(id: noteID, userID: userID), let name = note.fileName else { return nil }
        let url = try audioFolder(userID).appending(path: name)
        return manager.fileExists(atPath: url.path) ? url : nil
    }

    // MARK: Escritura

    /// `savePersonal`: mueve (o copia) el audio a la carpeta de la cuenta y
    /// guarda los metadatos. Si ya había una nota con ese id, la reemplaza.
    func save(_ note: VoiceNote, audioFrom source: URL, userID: String, move: Bool) throws -> VoiceNote {
        let folder = try audioFolder(userID)
        let ext = source.pathExtension.isEmpty ? VoiceFormat.fileExtension(forMimeType: note.mimeType) : source.pathExtension.lowercased()
        let name = "\(note.id).\(ext)"
        let target = folder.appending(path: name)
        if source.standardizedFileURL != target.standardizedFileURL {
            try? manager.removeItem(at: target)
            if move {
                try manager.moveItem(at: source, to: target)
            } else {
                try manager.copyItem(at: source, to: target)
            }
        }
        try? (target as NSURL).setResourceValue(URLFileProtection.completeUntilFirstUserAuthentication, forKey: .fileProtectionKey)
        var saved = note
        saved.fileName = name
        saved.fileSize = VoiceAudioIO.fileSize(target)
        var list = try notes(userID: userID).filter { $0.id != note.id }
        list.append(saved)
        try write(VoiceFormat.sortedNewestFirst(list), userID: userID)
        return saved
    }

    /// Solo metadatos (nombre, transcripción, onda). El archivo no cambia.
    func update(_ note: VoiceNote, userID: String) throws {
        var list = try notes(userID: userID)
        guard let index = list.firstIndex(where: { $0.id == note.id }) else { throw CocoaError(.fileNoSuchFile) }
        var updated = note
        updated.fileName = list[index].fileName
        updated.fileSize = list[index].fileSize
        list[index] = updated
        try write(list, userID: userID)
    }

    /// Reemplaza el índice entero (siembra de la demo).
    func replaceIndex(_ notes: [VoiceNote], userID: String) throws {
        try write(VoiceFormat.sortedNewestFirst(notes), userID: userID)
    }

    /// `delete`: audio y metadatos. Los documentos que la enlazan dirán que no está.
    func delete(noteID: String, userID: String) throws {
        var list = try notes(userID: userID)
        if let note = list.first(where: { $0.id == noteID }), let name = note.fileName {
            try? manager.removeItem(at: try audioFolder(userID).appending(path: name))
        }
        list.removeAll { $0.id == noteID }
        try write(list, userID: userID)
    }

    private func write(_ notes: [VoiceNote], userID: String) throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        let data = try encoder.encode(notes)
        try data.write(to: try indexURL(userID), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        cache[userID] = notes
    }

    /// Olvida lo leído (por ejemplo, para releer tras un error).
    func invalidate(userID: String) {
        cache[userID] = nil
    }

    /// Espacio que ocupan las notas de la cuenta.
    func usedBytes(userID: String) throws -> Int {
        try notes(userID: userID).reduce(0) { $0 + $1.fileSize }
    }
}

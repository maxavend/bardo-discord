import Foundation

// MARK: Notas de voz

/// Nota de voz personal. Como en la web (IndexedDB, `personal-notes`), vive solo
/// en el dispositivo y por cuenta: no pasa por el servidor. Los nombres de los
/// campos y la forma del JSON son los de `recording-storage.js` (createdAt en
/// milisegundos desde 1970, `excerptOf` o null, `cutPoints` en segundos y solo
/// si hay cortes). `transcript`, `peaks` y `fileName` son solo de iOS: la web
/// los ignoraría.
nonisolated struct VoiceNote: Hashable, Identifiable, Sendable, Codable {
    let id: String
    var name: String
    var durationMs: Double
    /// «Micrófono», «AirPods Pro», «Archivo importado»…
    var sourcesLabel: String
    var createdAt: Date
    /// Si es un extracto de otra nota.
    var excerptOf: Excerpt? = nil
    /// Transcripción hecha en este dispositivo (la web no transcribe).
    var transcript: String? = nil
    /// MIME del audio guardado («audio/mp4», «audio/mpeg», «audio/wav»…).
    var mimeType: String = "audio/mp4"
    /// Se rescató de una grabación interrumpida.
    var recovered: Bool = false
    /// Tamaño del audio en bytes.
    var fileSize: Int = 0
    /// Puntos de división del editor, en segundos.
    var cutPoints: [Double] = []
    /// Onda en caché (96 picos entre 0 y 1) para abrir la nota al instante.
    var peaks: [Float]? = nil
    /// Nombre del archivo de audio dentro de la carpeta de la cuenta.
    var fileName: String? = nil

    nonisolated struct Excerpt: Hashable, Sendable, Codable {
        let id: String
        let name: String
        let startMs: Double
        let endMs: Double
    }

    var duration: Duration { .milliseconds(Int64(durationMs)) }

    init(id: String, name: String, durationMs: Double, sourcesLabel: String, createdAt: Date,
         excerptOf: Excerpt? = nil, transcript: String? = nil, mimeType: String = "audio/mp4",
         recovered: Bool = false, fileSize: Int = 0, cutPoints: [Double] = [], peaks: [Float]? = nil,
         fileName: String? = nil) {
        self.id = id
        self.name = name
        self.durationMs = durationMs
        self.sourcesLabel = sourcesLabel
        self.createdAt = createdAt
        self.excerptOf = excerptOf
        self.transcript = transcript
        self.mimeType = mimeType
        self.recovered = recovered
        self.fileSize = fileSize
        self.cutPoints = cutPoints
        self.peaks = peaks
        self.fileName = fileName
    }

    private enum CodingKeys: String, CodingKey {
        case id, name, durationMs, sourcesLabel, createdAt, excerptOf, transcript, mimeType
        case recovered, fileSize, cutPoints, peaks, fileName
    }

    /// Lectura tolerante: un campo raro no deja la nota fuera de la biblioteca.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = VoiceNoteReference.cleanName((try? c.decode(String.self, forKey: .name)) ?? "")
        durationMs = max(0, (try? c.decode(Double.self, forKey: .durationMs)) ?? 0)
        sourcesLabel = (try? c.decode(String.self, forKey: .sourcesLabel)) ?? ""
        let millis = (try? c.decode(Double.self, forKey: .createdAt)) ?? 0
        createdAt = Date(timeIntervalSince1970: millis / 1000)
        excerptOf = try? c.decodeIfPresent(Excerpt.self, forKey: .excerptOf)
        transcript = try? c.decodeIfPresent(String.self, forKey: .transcript)
        mimeType = (try? c.decode(String.self, forKey: .mimeType)) ?? "audio/mp4"
        recovered = (try? c.decode(Bool.self, forKey: .recovered)) ?? false
        fileSize = (try? c.decode(Int.self, forKey: .fileSize)) ?? 0
        cutPoints = ((try? c.decode([Double].self, forKey: .cutPoints)) ?? []).filter(\.isFinite)
        peaks = try? c.decodeIfPresent([Float].self, forKey: .peaks)
        fileName = try? c.decodeIfPresent(String.self, forKey: .fileName)
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(name, forKey: .name)
        try c.encode(durationMs, forKey: .durationMs)
        try c.encode(sourcesLabel, forKey: .sourcesLabel)
        try c.encode((createdAt.timeIntervalSince1970 * 1000).rounded(), forKey: .createdAt)
        // La web guarda `excerptOf: null` cuando no es extracto.
        if let excerptOf { try c.encode(excerptOf, forKey: .excerptOf) } else { try c.encodeNil(forKey: .excerptOf) }
        try c.encode(mimeType, forKey: .mimeType)
        try c.encode(recovered, forKey: .recovered)
        try c.encode(fileSize, forKey: .fileSize)
        if !cutPoints.isEmpty { try c.encode(cutPoints, forKey: .cutPoints) }
        try c.encodeIfPresent(transcript, forKey: .transcript)
        try c.encodeIfPresent(peaks, forKey: .peaks)
        try c.encodeIfPresent(fileName, forKey: .fileName)
    }

    /// Id nuevo como en la web: `rec-<uuid>` (cumple ^[A-Za-z0-9_-]{1,128}$).
    static func newID() -> String { "rec-\(UUID().uuidString.lowercased())" }
}

/// Referencia a una nota de voz para insertar en un documento, en el mismo
/// formato que la web (document-voice-reference.js): «[Nombre](bardo-voice:id)»
/// en su propia línea, con «\», «[» y «]» del nombre escapados.
nonisolated struct VoiceNoteReference: Hashable, Identifiable, Sendable {
    let id: String
    let name: String
    /// Transcripción de la nota, si se pidió incluirla: el audio no viaja a la
    /// web ni a otros dispositivos, el texto sí (Documentos decide dónde va).
    var transcript: String? = nil

    init(id: String, name: String, transcript: String? = nil) {
        self.id = id
        self.name = Self.cleanName(name)
        let text = transcript?.trimmingCharacters(in: .whitespacesAndNewlines)
        self.transcript = text?.isEmpty == false ? text : nil
    }

    init(_ note: VoiceNote, includeTranscript: Bool = false) {
        self.init(id: note.id, name: note.name, transcript: includeTranscript ? note.transcript : nil)
    }

    /// `voiceNoteToMarkdown`: el nombre normalizado con \ [ ] escapados.
    var markdown: String {
        var escaped = ""
        for character in name {
            if character == "\\" || character == "[" || character == "]" { escaped.append("\\") }
            escaped.append(character)
        }
        return "[\(escaped)](bardo-voice:\(id))"
    }

    /// Lo que copia «Copiar para documento».
    var clipboardText: String { "bardo-voice:\(id)" }

    /// Como `voiceNoteName` de la web: espacios colapsados, 120 caracteres y
    /// «Nota de voz» si queda vacío.
    static func cleanName(_ raw: String) -> String {
        let collapsed = raw.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        let limited = String(collapsed.prefix(120))
        return limited.isEmpty ? "Nota de voz" : limited
    }

    /// Ids válidos: 1 a 128 caracteres de [A-Za-z0-9_-] (`isVoiceNoteId`).
    static func isValidID(_ id: String) -> Bool {
        (1...128).contains(id.count) && id.unicodeScalars.allSatisfy {
            ("a"..."z").contains($0) || ("A"..."Z").contains($0) || ("0"..."9").contains($0) || $0 == "_" || $0 == "-"
        }
    }

    /// `voiceNoteIdFromClipboard`: «bardo-voice:<id>» (con espacios alrededor) → id.
    static func noteID(fromClipboard value: String) -> String? {
        let text = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text.hasPrefix("bardo-voice:") else { return nil }
        let id = String(text.dropFirst("bardo-voice:".count))
        return isValidID(id) ? id : nil
    }

    /// `parseVoiceNoteMarkdown`: solo una línea que es entera el enlace. El
    /// nombre se desescapa en una pasada, como /\\([\\[\]])/g de la web.
    static func parse(_ line: String) -> VoiceNoteReference? {
        guard line.count <= 400, line.hasPrefix("[") else { return nil }
        let characters = Array(line)
        var index = 1
        var raw = ""
        var closed = false
        while index < characters.count {
            let character = characters[index]
            if character == "\\" {
                // `\\.`: la barra y el carácter que sigue van juntos.
                guard index + 1 < characters.count else { return nil }
                raw.append(character)
                raw.append(characters[index + 1])
                index += 2
                continue
            }
            if character == "]" { closed = true; break }
            raw.append(character)
            index += 1
        }
        guard closed else { return nil }
        let rest = String(characters[(index + 1)...])
        let prefix = "(bardo-voice:"
        guard rest.hasPrefix(prefix), rest.hasSuffix(")") else { return nil }
        let id = String(rest.dropFirst(prefix.count).dropLast())
        guard isValidID(id) else { return nil }
        return VoiceNoteReference(id: id, name: unescape(raw))
    }

    /// Quita la barra solo delante de \ [ ].
    static func unescape(_ raw: String) -> String {
        var result = ""
        var characters = raw.makeIterator()
        while let character = characters.next() {
            if character == "\\" {
                if let next = characters.next() {
                    if next == "\\" || next == "[" || next == "]" {
                        result.append(next)
                    } else {
                        result.append(character)
                        result.append(next)
                    }
                } else {
                    result.append(character)
                }
            } else {
                result.append(character)
            }
        }
        return result
    }
}

// MARK: Ajustes de sonido

/// Preferencias de grabación por cuenta, con la misma forma y clave que la web
/// (`bardo-sound-settings-v1:<userId>`, sound-settings.js). `inputGain` es solo
/// de iOS (ganancia de la entrada cuando el sistema la permite).
nonisolated struct VoiceSoundSettings: Codable, Hashable, Sendable {
    /// UID del puerto de entrada (`AVAudioSessionPortDescription.uid`); vacío = predeterminado.
    var deviceId: String = ""
    var echoCancellation: Bool = true
    var noiseSuppression: Bool = true
    var autoGainControl: Bool = true
    var audioBitsPerSecond: Int = 128_000
    var inputGain: Double? = nil

    static let qualities: [(value: Int, label: String)] = [
        (64_000, "Voz · 64 kb/s"),
        (128_000, "Estándar · 128 kb/s"),
        (192_000, "Alta · 192 kb/s"),
    ]

    static func storageKey(userID: String) -> String { "bardo-sound-settings-v1:" + userID }

    /// `normalize`: lo desconocido o fuera de rango vuelve al valor por defecto.
    static func normalized(fromJSON data: Data?) -> VoiceSoundSettings {
        var result = VoiceSoundSettings()
        guard let data, let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return result }
        if let device = object["deviceId"] as? String { result.deviceId = device }
        if let value = object["echoCancellation"] as? Bool, !isNumberNotBool(object["echoCancellation"]) { result.echoCancellation = value }
        if let value = object["noiseSuppression"] as? Bool, !isNumberNotBool(object["noiseSuppression"]) { result.noiseSuppression = value }
        if let value = object["autoGainControl"] as? Bool, !isNumberNotBool(object["autoGainControl"]) { result.autoGainControl = value }
        if let rate = object["audioBitsPerSecond"] as? Int, !isNumberNotInt(object["audioBitsPerSecond"]), qualities.contains(where: { $0.value == rate }) {
            result.audioBitsPerSecond = rate
        }
        if let gain = object["inputGain"] as? Double, gain.isFinite { result.inputGain = min(max(gain, 0), 1) }
        return result
    }

    /// JSONSerialization lee `true` como NSNumber: se distingue de 1.
    private static func isNumberNotBool(_ value: Any?) -> Bool {
        guard let number = value as? NSNumber else { return false }
        return CFGetTypeID(number) != CFBooleanGetTypeID()
    }

    private static func isNumberNotInt(_ value: Any?) -> Bool {
        guard let number = value as? NSNumber else { return true }
        return CFGetTypeID(number) == CFBooleanGetTypeID()
    }

    /// Eco y ruido usan el procesamiento de voz del sistema (van juntos en iOS).
    var usesVoiceProcessing: Bool { echoCancellation || noiseSuppression }
}

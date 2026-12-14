import Foundation

/// Textos y reglas puras de Voz, portados de la web para que iOS diga y haga lo
/// mismo: reloj, fechas, búsqueda, nombres de archivo, tipos de audio y medidor.
nonisolated enum VoiceFormat {
    // MARK: Relojes

    /// `formatMsToClock` (session-assistant-engine.js): «00:42», «01:02:03».
    static func clock(ms: Double) -> String {
        guard ms.isFinite else { return "00:00" }
        let negative = ms < 0
        let total = Int((abs(ms) / 1000).rounded(.down))
        let hours = total / 3600, minutes = (total % 3600) / 60, seconds = total % 60
        let prefix = negative ? "-" : ""
        if hours > 0 { return prefix + String(format: "%02d:%02d:%02d", hours, minutes, seconds) }
        return prefix + String(format: "%02d:%02d", minutes, seconds)
    }

    static func clock(seconds: Double) -> String { clock(ms: seconds * 1000) }

    /// `formatExcerptClock` del editor: décimas → «m:ss,d».
    static func excerptClock(tenths: Int) -> String {
        let minutes = tenths / 600
        let seconds = (tenths / 10) % 60
        return "\(minutes):\(String(format: "%02d", seconds)),\(tenths % 10)"
    }

    /// `timelineLabel`: segundos → «m:ss».
    static func timelineLabel(_ seconds: Double) -> String {
        let text = excerptClock(tenths: Int((seconds * 10).rounded(.down)))
        return String(text.split(separator: ",").first ?? Substring(text))
    }

    /// «1×», «0.75×» (la web muestra el número tal cual).
    static func speedLabel(_ speed: Double) -> String {
        speed == speed.rounded() ? "\(Int(speed))×" : "\(speed)×"
    }

    /// Velocidades de la biblioteca (VoiceLibrary.jsx) y del reproductor de documento (cíclicas).
    static let librarySpeeds: [Double] = [0.5, 0.75, 1, 1.25, 1.5, 2]
    static let documentSpeeds: [Double] = [0.75, 1, 1.25, 1.5, 2]

    /// Siguiente velocidad del reproductor en documentos; una desconocida vuelve a 0,75.
    static func nextDocumentSpeed(after speed: Double) -> Double {
        guard let index = documentSpeeds.firstIndex(of: speed) else { return documentSpeeds[0] }
        return documentSpeeds[(index + 1) % documentSpeeds.count]
    }

    // MARK: Biblioteca

    /// «1 nota en este iPhone», «3 notas…», o «Biblioteca de este dispositivo».
    static func libraryCount(_ count: Int, device: String) -> String {
        guard count > 0 else { return "Biblioteca de este dispositivo" }
        return "\(count) \(count == 1 ? "nota" : "notas") en este \(device)"
    }

    /// `searchText`: NFD, sin marcas diacríticas y en minúsculas (es).
    static func searchKey(_ value: String) -> String {
        value.decomposedStringWithCanonicalMapping
            .unicodeScalars
            .filter { ![.nonspacingMark, .spacingMark, .enclosingMark].contains($0.properties.generalCategory) }
            .reduce(into: "") { $0.unicodeScalars.append($1) }
            .lowercased(with: Locale(identifier: "es"))
    }

    /// Filtro de la web (por nombre) más la transcripción, que solo existe en iOS.
    static func matches(_ note: VoiceNote, query: String) -> Bool {
        let key = searchKey(query.trimmingCharacters(in: .whitespacesAndNewlines))
        guard !key.isEmpty else { return true }
        if searchKey(note.name).contains(key) { return true }
        if let transcript = note.transcript { return searchKey(transcript).contains(key) }
        return false
    }

    /// Más nueva primero (`newest`).
    static func sortedNewestFirst(_ notes: [VoiceNote]) -> [VoiceNote] {
        notes.sorted { $0.createdAt > $1.createdAt }
    }

    // MARK: Archivos

    /// `sanitizeFileName`: reemplaza / \ ? % * : | " < > por «-».
    static func sanitizeFileName(_ value: String, fallback: String) -> String {
        let base = value.isEmpty ? fallback : value
        let forbidden = Set("/\\?%*:|\"<>")
        return String(base.map { forbidden.contains($0) ? "-" : $0 })
    }

    private static let mimeExtensions: [(String, String)] = [
        ("audio/wav", "wav"), ("audio/x-wav", "wav"), ("audio/wave", "wav"), ("audio/vnd.wave", "wav"),
        ("audio/flac", "flac"), ("audio/x-flac", "flac"), ("audio/aiff", "aiff"), ("audio/x-aiff", "aiff"),
        ("audio/opus", "opus"), ("audio/x-m4a", "m4a"), ("audio/x-ms-wma", "wma"), ("audio/webm", "webm"),
        ("audio/mp4", "m4a"), ("audio/aac", "aac"), ("audio/mpeg", "mp3"), ("audio/ogg", "ogg"),
        ("video/webm", "webm"), ("video/mp4", "m4a"),
        // Solo iOS: los CAF que deja una grabación interrumpida.
        ("audio/x-caf", "caf"),
    ]

    /// `extensionForMimeType`: «audio/mp4;codecs=…» → «m4a»; por defecto «webm».
    static func fileExtension(forMimeType mimeType: String) -> String {
        let base = mimeType.split(separator: ";").first.map { $0.trimmingCharacters(in: .whitespaces).lowercased() } ?? ""
        return mimeExtensions.first { $0.0 == base }?.1 ?? "webm"
    }

    /// Tipos que acepta «Importar audio» (`audioTypes` de import-audio.js).
    static let importTypes: [String: String] = [
        "wav": "audio/wav", "wave": "audio/wav", "mp3": "audio/mpeg", "m4a": "audio/mp4",
        "aac": "audio/aac", "ogg": "audio/ogg", "oga": "audio/ogg", "opus": "audio/opus",
        "flac": "audio/flac", "aif": "audio/aiff", "aiff": "audio/aiff", "webm": "audio/webm",
        "wma": "audio/x-ms-wma",
        // Formatos de Apple que AVFoundation lee y la web no lista.
        "caf": "audio/x-caf", "mp4": "audio/mp4",
    ]

    /// Formatos que la web acepta pero AVFoundation no decodifica.
    static let unsupportedOnApple: Set<String> = ["ogg", "oga", "opus", "webm", "wma"]

    /// Nombre de la nota importada: el del archivo sin extensión (120) o «Audio importado».
    static func importedName(fileName: String) -> String {
        var base = fileName
        if let dot = base.lastIndex(of: "."), dot != base.startIndex {
            base = String(base[..<dot])
        }
        let trimmed = String(base.trimmingCharacters(in: .whitespacesAndNewlines).prefix(120))
        return trimmed.isEmpty ? "Audio importado" : trimmed
    }

    /// Límite de los nombres (Input maxLength=120).
    static func limitName(_ value: String) -> String { String(value.prefix(120)) }

    // MARK: Medidor

    /// `readSignal`: RMS en dBFS, pico y nivel 0–1 (−60 dB → 0).
    static func readSignal<C: Collection>(_ samples: C) -> VoiceSignal where C.Element == Float {
        var squares: Double = 0
        var peak: Float = 0
        for sample in samples {
            squares += Double(sample) * Double(sample)
            peak = max(peak, abs(sample))
        }
        let db = !samples.isEmpty && squares > 0 ? 10 * log10(squares / Double(samples.count)) : -.infinity
        return VoiceSignal(db: db, peak: Double(peak))
    }
}

/// Lectura del medidor (`readSignal`/`describeSignal`).
nonisolated struct VoiceSignal: Hashable, Sendable {
    var db: Double = -.infinity
    var peak: Double = 0

    static let silent = VoiceSignal()

    /// 0–1 entre −60 y 0 dBFS.
    var level: Double { db.isFinite ? min(max((db + 60) / 60, 0), 1) : 0 }

    var isClipping: Bool { peak >= 0.98 }

    /// «Al límite», «Sin señal apreciable», «Nivel bajo» o «Nivel adecuado».
    var status: String {
        if peak >= 0.98 { return "Al límite" }
        if db < -55 { return "Sin señal apreciable" }
        if db < -36 { return "Nivel bajo" }
        return "Nivel adecuado"
    }

    /// «−24 dBFS» o «−∞ dBFS».
    var dbLabel: String { db.isFinite ? "\(Int(db.rounded())) dBFS" : "−∞ dBFS" }

    /// Consejo de la prueba de sonido (`testAdvice`, solo micrófono).
    static func testAdvice(maxPeak: Double, loudestDb: Double) -> String {
        if maxPeak >= 0.98 { return "La señal alcanzó el límite. Baja la ganancia o aléjate del micrófono y repite la prueba." }
        if loudestDb < -55 { return "Apenas se detectó sonido. Comprueba que el micrófono esté activo y sea la entrada correcta." }
        if loudestDb < -36 { return "La señal llegó baja. Acércate al micrófono y repite la prueba." }
        return "La muestra tiene un nivel de voz adecuado. Escúchala para revisar el ruido o el eco."
    }
}

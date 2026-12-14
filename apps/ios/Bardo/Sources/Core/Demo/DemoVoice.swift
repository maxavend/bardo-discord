#if DEBUG || BARDO_DEMO
import AVFoundation
import Foundation

/// Notas de voz de ejemplo de la persona de la demo (semillas). En la web viven
/// en el dispositivo (IndexedDB); aquí se siembran en una carpeta propia de la
/// demo y su audio se genera la primera vez que se abre cada nota.
final class DemoVoiceState {
    var notes: [VoiceNote] = []
}

/// Biblioteca de voz de la demo: los mismos archivos y reglas que la app real,
/// en Caches/DemoVoiceNotes, sembrada con las notas de ejemplo. Las que traen
/// transcripción suenan con la voz del sistema diciendo ese texto; las demás,
/// con una voz sintética. Así se reproducen, tienen onda real y se pueden recortar.
nonisolated struct DemoVoiceNoteStorage: VoiceNoteStorage {
    private static let files = VoiceNoteFileStore(root: URL.cachesDirectory.appending(path: "DemoVoiceNotes", directoryHint: .isDirectory))

    init() {}

    func notes(userID: String) async throws -> [VoiceNote] {
        try await DemoStore.latency(250)
        try await seedIfNeeded(userID: userID)
        return try await Self.files.notes(userID: userID)
    }

    func audio(noteID: String, userID: String) async throws -> (url: URL, note: VoiceNote)? {
        try await seedIfNeeded(userID: userID)
        guard let note = try await Self.files.note(id: noteID, userID: userID) else { return nil }
        if let url = try await Self.files.audioURL(noteID: noteID, userID: userID) { return (url, note) }
        // Semilla sin audio todavía: se genera ahora (una sola vez).
        guard note.fileName == nil else { return nil }
        let folder = try await Self.files.workDirectory(userID: userID)
        let temp = folder.appending(path: "seed-\(note.id).m4a")
        let clip = await DemoVoiceSynth.render(note)
        try await VoiceAudioIO.encodeM4A(clip, to: temp, bitRate: 64_000)
        var updated = note
        updated.durationMs = (clip.duration * 1000).rounded()
        updated.mimeType = "audio/mp4"
        if let excerpt = updated.excerptOf {
            // El extracto apunta dentro de la duración real de su original.
            let end = min(excerpt.endMs, updated.durationMs)
            updated.excerptOf = VoiceNote.Excerpt(id: excerpt.id, name: excerpt.name, startMs: min(excerpt.startMs, end), endMs: end)
        }
        let saved = try await Self.files.save(updated, audioFrom: temp, userID: userID, move: true)
        guard let url = try await Self.files.audioURL(noteID: noteID, userID: userID) else { return nil }
        return (url, saved)
    }

    func save(_ note: VoiceNote, audioFrom source: URL, move: Bool, userID: String) async throws -> VoiceNote {
        try await DemoStore.latency(150)
        return try await Self.files.save(note, audioFrom: source, userID: userID, move: move)
    }

    func update(_ note: VoiceNote, userID: String) async throws {
        try await Self.files.update(note, userID: userID)
    }

    func delete(noteID: String, userID: String) async throws {
        try await DemoStore.latency(150)
        try await Self.files.delete(noteID: noteID, userID: userID)
    }

    func workDirectory(userID: String) async throws -> URL {
        try await Self.files.workDirectory(userID: userID)
    }

    /// Solo la persona de la demo recibe las notas de ejemplo, y solo la primera vez.
    private func seedIfNeeded(userID: String) async throws {
        let demoUser = await MainActor.run { DemoBardoAPI.user.id }
        guard userID == demoUser, try await !Self.files.hasIndex(userID: userID) else { return }
        let seeds = await MainActor.run { DemoStore.shared.voice.notes }
        try await Self.files.replaceIndex(seeds, userID: userID)
    }
}

// MARK: Audio de ejemplo

/// Genera el audio de una nota de ejemplo: la transcripción leída por la voz
/// del sistema o, si no hay texto (o la voz no responde), sílabas sintéticas
/// con pausas cortas y largas, para que «Omitir silencios» tenga qué quitar.
nonisolated enum DemoVoiceSynth {
    static func render(_ note: VoiceNote) async -> AudioClip {
        if let text = note.transcript, !text.isEmpty, let spoken = await speak(text), spoken.duration > 1 {
            return spoken
        }
        let seconds = min(max(note.durationMs / 1000, 4), 150)
        return procedural(seconds: seconds, seed: note.id.utf8.reduce(UInt64(1469598103934665603)) { ($0 ^ UInt64($1)) &* 1099511628211 })
    }

    /// AVSpeechSynthesizer escribe el habla en búferes; se juntan en un clip.
    @concurrent
    static func speak(_ text: String) async -> AudioClip? {
        let box = SpeechBox()
        let utterance = AVSpeechUtterance(string: text.replacingOccurrences(of: "\n", with: " … "))
        utterance.voice = AVSpeechSynthesisVoice(language: "es-MX") ?? AVSpeechSynthesisVoice(language: "es-ES")
        utterance.rate = AVSpeechUtteranceDefaultSpeechRate
        return await withCheckedContinuation { continuation in
            box.continuation = continuation
            box.synthesizer.write(utterance) { buffer in
                box.append(buffer)
            }
            // Si la voz no responde (sin voces instaladas), se usa el sonido sintético.
            Task {
                try? await Task.sleep(for: .seconds(8))
                box.finish()
            }
        }
    }

    /// Sílabas armónicas (fundamental de 120–210 Hz con cinco armónicos) con
    /// envolvente suave, pausas entre palabras y algunas pausas largas.
    static func procedural(seconds: Double, seed: UInt64) -> AudioClip {
        let rate = 16_000.0
        let count = Int(seconds * rate)
        var samples = [Float](repeating: 0, count: count)
        var state = seed
        func unit() -> Double {
            state &+= 0x9E37_79B9_7F4A_7C15
            var z = state
            z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
            z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
            z ^= z >> 31
            return Double(z >> 11) * 0x1p-53
        }
        var t = Int(0.25 * rate)
        while t < count - Int(0.3 * rate) {
            let syllables = 2 + Int(unit() * 3)
            let pitch = 120 + unit() * 90
            for _ in 0..<syllables {
                let length = Int((0.11 + unit() * 0.16) * rate)
                let f0 = pitch * (0.9 + unit() * 0.2)
                let amplitude = 0.18 + unit() * 0.2
                var phase = 0.0
                for i in 0..<length where t + i < count {
                    let envelope = sin(Double.pi * Double(i) / Double(length))
                    phase += 2 * Double.pi * f0 / rate
                    var value = 0.0
                    for harmonic in 1...5 {
                        // Formante simple: más energía cerca de 500–900 Hz.
                        let frequency = f0 * Double(harmonic)
                        let weight = 1 / (1 + pow((frequency - 700) / 450, 2))
                        value += sin(phase * Double(harmonic)) * weight / Double(harmonic)
                    }
                    samples[t + i] += Float(value * envelope * envelope * amplitude)
                }
                t += length + Int((0.02 + unit() * 0.05) * rate)
            }
            let long = unit() < 0.22
            t += Int((long ? 0.75 + unit() * 0.6 : 0.12 + unit() * 0.22) * rate)
        }
        // Un piso de ruido muy bajo, como un cuarto silencioso.
        for i in 0..<count { samples[i] += Float((unit() - 0.5) * 0.0012) }
        return AudioClip(channels: [samples], sampleRate: rate)
    }
}

/// Junta los búferes del sintetizador y responde una sola vez.
nonisolated private final class SpeechBox: @unchecked Sendable {
    let synthesizer = AVSpeechSynthesizer()
    var continuation: CheckedContinuation<AudioClip?, Never>?
    private let lock = NSLock()
    private var samples: [Float] = []
    private var rate: Double = 22_050
    private var done = false

    func append(_ buffer: AVAudioBuffer) {
        guard let pcm = buffer as? AVAudioPCMBuffer else { return }
        let frames = Int(pcm.frameLength)
        if frames == 0 {
            finish()
            return
        }
        var chunk = [Float](repeating: 0, count: frames)
        if let data = pcm.floatChannelData {
            for i in 0..<frames { chunk[i] = data[0][i * pcm.stride] }
        } else if let data = pcm.int16ChannelData {
            for i in 0..<frames { chunk[i] = Float(data[0][i * pcm.stride]) / Float(Int16.max) }
        } else if let data = pcm.int32ChannelData {
            for i in 0..<frames { chunk[i] = Float(data[0][i * pcm.stride]) / Float(Int32.max) }
        }
        lock.withLock {
            rate = pcm.format.sampleRate
            samples.append(contentsOf: chunk)
        }
    }

    func finish() {
        let result: (CheckedContinuation<AudioClip?, Never>, AudioClip?)? = lock.withLock {
            guard !done, let continuation else { return nil }
            done = true
            let clip = samples.isEmpty ? nil : AudioClip(channels: [samples], sampleRate: rate)
            return (continuation, clip)
        }
        guard let result else { return }
        result.0.resume(returning: result.1)
    }
}

// MARK: Notas de voz

extension DemoStore {
    func seedVoiceNotes() -> [VoiceNote] {
        let andesTranscript = "Tomás: Gracias por el tiempo, Paula. La idea hoy es entender cómo coordinan las aperturas de temporada.\nPaula: Hoy todo pasa por correo y una planilla compartida. El problema es que los acuerdos se pierden entre una reunión y otra.\nCamila: ¿Cuántas tiendas participan en cada apertura?\nPaula: Depende de la zona, pero en el piloto pensamos en doce. Las jefaturas ya conversan por Discord, así que nos acomoda.\nTomás: Perfecto. Entonces proponemos un servidor por zona y plantillas para la apertura semanal."
        let recovered = VoiceNote(
            id: "vn-andes",
            name: "Reunión con Andes Retail (recuperada)",
            durationMs: 38_000,
            sourcesLabel: "Micrófono",
            createdAt: now.addingTimeInterval(-6 * 86_400 - 5 * 3_600),
            transcript: andesTranscript,
            recovered: true
        )
        return [
            VoiceNote(
                id: "vn-onboarding",
                name: "Ideas para el onboarding",
                durationMs: 24_000,
                sourcesLabel: "Micrófono",
                createdAt: now.addingTimeInterval(-26 * 3_600),
                transcript: "Ideas para el onboarding. Uno: la pantalla de bienvenida tiene que decir en una frase qué es Bardo. Dos: invitar al equipo debería ser el segundo paso, no el último. Tres: el primer documento puede venir con una plantilla de acta. Y revisar con Valentina el tono de los textos, que todavía suena muy formal."
            ),
            recovered,
            VoiceNote(
                id: "vn-andes-precio",
                name: "Compromisos de precio con Andes Retail",
                durationMs: 12_000,
                sourcesLabel: "Micrófono",
                createdAt: now.addingTimeInterval(-6 * 86_400 - 3 * 3_600),
                excerptOf: VoiceNote.Excerpt(id: recovered.id, name: recovered.name, startMs: 21_000, endMs: 33_000),
                transcript: "Paula: Si el piloto funciona, ¿el monto se descuenta del contrato anual?\nCamila: Sí, si firman antes de marzo, las 38 UF se descuentan de la primera factura.\nPaula: Bien. Necesito eso por escrito en la propuesta."
            ),
            VoiceNote(
                id: "vn-municipalidad",
                name: "Recordatorio: llamar a la Municipalidad de Ñuñoa",
                durationMs: 14_000,
                sourcesLabel: "AirPods Pro",
                createdAt: now.addingTimeInterval(-2 * 86_400 - 2 * 3_600),
                transcript: "Recordatorio: llamar a la Municipalidad de Ñuñoa el lunes en la mañana para preguntar por el permiso del evento de fin de año. Pedir hablar con la oficina de organizaciones comunitarias."
            ),
            VoiceNote(
                id: "vn-entrevista",
                name: "Entrevista a usuaria — plan Pyme",
                durationMs: 22_000,
                sourcesLabel: "Archivo importado",
                createdAt: now.addingTimeInterval(-10 * 86_400),
                transcript: "Camila: Cuéntame cómo organizas la semana con tu equipo.\nUsuaria: Tenemos una pastelería en Ñuñoa, somos seis. Los lunes hacemos una reunión corta y anoto todo en un cuaderno.\nCamila: ¿Y qué pasa con lo que se acuerda ahí?\nUsuaria: La mitad se olvida. Lo que más me serviría es ver apenas abro el teléfono qué está atrasado.",
                mimeType: "audio/mpeg"
            ),
            VoiceNote(
                id: "vn-campana",
                name: "Lluvia de ideas campaña de verano",
                durationMs: 71_000,
                sourcesLabel: "Micrófono",
                createdAt: now.addingTimeInterval(-16 * 86_400),
                cutPoints: [18.4, 42.9]
            ),
            VoiceNote(
                id: "vn-rapida",
                name: "Nota de voz",
                durationMs: 9_000,
                sourcesLabel: "Micrófono",
                createdAt: now.addingTimeInterval(-3 * 3_600)
            ),
        ]
    }
}
#endif

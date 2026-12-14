import Foundation
import Testing
@testable import Bardo

/// Referencias, ajustes, metadatos y archivos de las notas de voz.
@Suite("Voz · referencias y almacenamiento")
struct VoiceStorageTests {
    // MARK: Referencias

    @Test func leeLaReferenciaConEscapes() {
        let parsed = VoiceNoteReference.parse(#"[Idea \[beta\] \\ final](bardo-voice:vn-1)"#)
        #expect(parsed?.id == "vn-1")
        #expect(parsed?.name == #"Idea [beta] \ final"#)
        // Una sola pasada: «\\[» es una barra escapada seguida de un corchete escapado.
        #expect(VoiceNoteReference.unescape(#"a\\\[b"#) == #"a\[b"#)
        #expect(VoiceNoteReference.unescape(#"sin \n cambio"#) == #"sin \n cambio"#)
    }

    @Test func rechazaLineasQueNoSonUnaNota() {
        #expect(VoiceNoteReference.parse("[Nota](bardo-voice:no válido)") == nil)
        #expect(VoiceNoteReference.parse("Texto [Nota](bardo-voice:vn-1)") == nil)
        #expect(VoiceNoteReference.parse("[Nota](bardo-voice:vn-1) y más") == nil)
        #expect(VoiceNoteReference.parse("[Nota](https://bardo.app)") == nil)
        #expect(VoiceNoteReference.parse("[" + String(repeating: "a", count: 400) + "](bardo-voice:vn-1)") == nil)
    }

    @Test func idaYVueltaDelMarkdown() {
        for name in ["Simple", "Con [corchetes]", #"Barra \ y ]["#, "Ñandú 🎙️"] {
            let reference = VoiceNoteReference(id: "rec-1", name: name)
            #expect(VoiceNoteReference.parse(reference.markdown) == reference)
        }
    }

    @Test func portapapelesEIds() {
        let reference = VoiceNoteReference(id: "rec-abc", name: "Nota")
        #expect(reference.clipboardText == "bardo-voice:rec-abc")
        #expect(VoiceNoteReference.noteID(fromClipboard: "  bardo-voice:rec-abc \n") == "rec-abc")
        #expect(VoiceNoteReference.noteID(fromClipboard: "hola") == nil)
        #expect(VoiceNoteReference.noteID(fromClipboard: "bardo-voice:con espacio") == nil)
        #expect(VoiceNoteReference.isValidID("rec-ABC_1"))
        #expect(!VoiceNoteReference.isValidID("ñ"))
        #expect(!VoiceNoteReference.isValidID(""))
        #expect(!VoiceNoteReference.isValidID(String(repeating: "a", count: 129)))
        #expect(VoiceNoteReference.isValidID(VoiceNote.newID()))
        #expect(VoiceNote.newID().hasPrefix("rec-"))
    }

    @Test func transcripcionOpcional() {
        let note = VoiceNote(id: "vn-1", name: "Nota", durationMs: 1, sourcesLabel: "", createdAt: .now, transcript: "  Hola  ")
        #expect(VoiceNoteReference(note).transcript == nil)
        #expect(VoiceNoteReference(note, includeTranscript: true).transcript == "Hola")
    }

    // MARK: Ajustes

    @Test func ajustesComoLaWeb() {
        let defaults = VoiceSoundSettings.normalized(fromJSON: nil)
        #expect(defaults == VoiceSoundSettings())
        #expect(defaults.audioBitsPerSecond == 128_000)
        #expect(VoiceSoundSettings.storageKey(userID: "42") == "bardo-sound-settings-v1:42")

        let json = Data(#"{"deviceId":"mic-1","echoCancellation":false,"noiseSuppression":1,"autoGainControl":false,"audioBitsPerSecond":64000}"#.utf8)
        let parsed = VoiceSoundSettings.normalized(fromJSON: json)
        #expect(parsed.deviceId == "mic-1")
        #expect(parsed.echoCancellation == false)
        #expect(parsed.noiseSuppression == true) // 1 no es un booleano
        #expect(parsed.autoGainControl == false)
        #expect(parsed.audioBitsPerSecond == 64_000)

        let odd = VoiceSoundSettings.normalized(fromJSON: Data(#"{"audioBitsPerSecond":96000,"inputGain":4}"#.utf8))
        #expect(odd.audioBitsPerSecond == 128_000)
        #expect(odd.inputGain == 1)
        #expect(VoiceSoundSettings.normalized(fromJSON: Data("no es json".utf8)) == VoiceSoundSettings())
    }

    @Test func ajustesPorCuenta() {
        let defaults = UserDefaults(suiteName: "voice-settings-tests-\(UUID().uuidString)")!
        var settings = VoiceSoundSettings()
        settings.audioBitsPerSecond = 192_000
        settings.echoCancellation = false
        VoiceSoundSettingsStore.save(settings, userID: "a", defaults: defaults)
        #expect(VoiceSoundSettingsStore.read(userID: "a", defaults: defaults) == settings)
        #expect(VoiceSoundSettingsStore.read(userID: "b", defaults: defaults) == VoiceSoundSettings())
    }

    // MARK: Metadatos

    @Test func metadatosConLaFormaDeLaWeb() throws {
        let note = VoiceNote(id: "rec-1", name: "Nota", durationMs: 1500, sourcesLabel: "Micrófono",
                             createdAt: Date(timeIntervalSince1970: 1_700_000_000.1234), mimeType: "audio/mp4", fileSize: 10)
        let data = try JSONEncoder().encode(note)
        let object = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(object["createdAt"] as? Double == 1_700_000_000_123)
        #expect(object["excerptOf"] is NSNull)
        #expect(object["cutPoints"] == nil)
        #expect(object["recovered"] as? Bool == false)
        let decoded = try JSONDecoder().decode(VoiceNote.self, from: data)
        #expect(decoded.id == note.id)
        #expect(decoded.durationMs == 1500)
        #expect(decoded.excerptOf == nil)
    }

    @Test func metadatosRarosNoRompenLaLectura() throws {
        let json = Data(#"{"id":"rec-2","name":"  ","durationMs":-5,"createdAt":"ayer","cutPoints":[1.5],"excerptOf":{"id":"rec-1","name":"Original","startMs":0,"endMs":1000}}"#.utf8)
        let note = try JSONDecoder().decode(VoiceNote.self, from: json)
        #expect(note.name == "Nota de voz")
        #expect(note.durationMs == 0)
        #expect(note.cutPoints == [1.5])
        #expect(note.excerptOf?.endMs == 1000)
        #expect(note.mimeType == "audio/mp4")
    }

    // MARK: Archivos

    private func temporaryFolder() -> URL {
        let url = URL.temporaryDirectory.appending(path: "voice-tests-\(UUID().uuidString)", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    @Test func cafSeLeeAunqueNoSeHayaCerrado() throws {
        let folder = temporaryFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let url = folder.appending(path: "toma.caf")
        let writer = try CAFStreamWriter(url: url, sampleRate: 16_000)
        let samples: [Float] = (0..<1600).map { Float(sin(Double($0) / 10)) * 0.5 }
        samples.withUnsafeBufferPointer { writer.append(interleaved: $0) }
        #expect(writer.framesWritten == 1600)
        // Sin close(): como tras un cierre inesperado.
        let info = try CAFStreamWriter.info(of: url)
        #expect(info.sampleRate == 16_000)
        #expect(info.channels == 1)
        #expect(info.frames == 1600)
        let read = try CAFStreamWriter.readFrames(from: url, info: info, start: 100, count: 10)
        for (value, original) in zip(read, samples[100..<110]) { #expect(abs(value - original) < 0.0002) }
        writer.close()
        #expect(try CAFStreamWriter.info(of: url).frames == 1600)
    }

    @Test func notasSeparadasPorCuenta() async throws {
        let root = temporaryFolder()
        defer { try? FileManager.default.removeItem(at: root) }
        let storage = DeviceVoiceNoteStorage(root: root)
        let audio = root.appending(path: "origen.m4a")
        try Data([1, 2, 3, 4]).write(to: audio)
        let note = VoiceNote(id: "rec-1", name: "Mía", durationMs: 1000, sourcesLabel: "Micrófono", createdAt: .now)

        let saved = try await storage.save(note, audioFrom: audio, move: false, userID: "111")
        #expect(saved.fileSize == 4)
        #expect(try await storage.notes(userID: "111").map(\.id) == ["rec-1"])
        #expect(try await storage.notes(userID: "222").isEmpty)
        #expect(try await storage.audio(noteID: "rec-1", userID: "222") == nil)
        let found = try #require(try await storage.audio(noteID: "rec-1", userID: "111"))
        #expect(FileManager.default.fileExists(atPath: found.url.path))

        var renamed = saved
        renamed.name = "Nuevo nombre"
        try await storage.update(renamed, userID: "111")
        #expect(try await storage.notes(userID: "111").first?.name == "Nuevo nombre")
        #expect(try await storage.notes(userID: "111").first?.fileSize == 4)

        try await storage.delete(noteID: "rec-1", userID: "111")
        #expect(try await storage.notes(userID: "111").isEmpty)
        #expect(!FileManager.default.fileExists(atPath: found.url.path))
    }

    @Test func codificaYDecodificaAudio() async throws {
        let folder = temporaryFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let samples: [Float] = (0..<16_000).map { Float(sin(Double($0) * 2 * .pi * 220 / 16_000)) * 0.4 }
        let clip = AudioClip(channels: [samples], sampleRate: 16_000)
        let url = folder.appending(path: "tono.m4a")
        try await VoiceAudioIO.encodeM4A(clip, to: url, bitRate: 64_000)
        let seconds = try await VoiceAudioIO.probe(url)
        #expect(abs(seconds - 1) < 0.1)
        let decoded = try await VoiceAudioIO.decode(url)
        #expect(abs(decoded.duration - 1) < 0.1)
        let peaks = try await VoiceAudioIO.peaks(of: url, bars: 24)
        #expect(peaks.count == 24)
        #expect(peaks.max() == 1)
    }
}

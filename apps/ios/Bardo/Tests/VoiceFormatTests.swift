import Foundation
import Testing
@testable import Bardo

/// Textos y reglas de Voz que deben coincidir con la web.
@Suite("Voz · formatos")
struct VoiceFormatTests {
    @Test func relojes() {
        #expect(VoiceFormat.clock(ms: 0) == "00:00")
        #expect(VoiceFormat.clock(ms: 42_900) == "00:42")
        #expect(VoiceFormat.clock(ms: 3_723_000) == "01:02:03")
        #expect(VoiceFormat.clock(ms: .nan) == "00:00")
        #expect(VoiceFormat.excerptClock(tenths: 754) == "1:15,4")
        #expect(VoiceFormat.excerptClock(tenths: 5) == "0:00,5")
        #expect(VoiceFormat.timelineLabel(75.9) == "1:15")
    }

    @Test func velocidades() {
        #expect(VoiceFormat.speedLabel(1) == "1×")
        #expect(VoiceFormat.speedLabel(0.75) == "0.75×")
        #expect(VoiceFormat.nextDocumentSpeed(after: 0.75) == 1)
        #expect(VoiceFormat.nextDocumentSpeed(after: 1.25) == 1.5)
        #expect(VoiceFormat.nextDocumentSpeed(after: 2) == 0.75)
        #expect(VoiceFormat.nextDocumentSpeed(after: 0.5) == 0.75)
    }

    @Test func cuentaDeLaBiblioteca() {
        #expect(VoiceFormat.libraryCount(0, device: "iPhone") == "Biblioteca de este dispositivo")
        #expect(VoiceFormat.libraryCount(1, device: "iPhone") == "1 nota en este iPhone")
        #expect(VoiceFormat.libraryCount(3, device: "iPad") == "3 notas en este iPad")
    }

    @Test func buscaSinTildesEnNombreYTranscripcion() {
        #expect(VoiceFormat.searchKey("Ñuñoa Reunión") == "nunoa reunion")
        let note = VoiceNote(id: "vn-1", name: "Entrevista", durationMs: 1000, sourcesLabel: "Micrófono", createdAt: .now,
                             transcript: "Tenemos una pastelería en Ñuñoa")
        #expect(VoiceFormat.matches(note, query: "  "))
        #expect(VoiceFormat.matches(note, query: "ENTREV"))
        #expect(VoiceFormat.matches(note, query: "pasteleria"))
        #expect(!VoiceFormat.matches(note, query: "panadería"))
    }

    @Test func ordenMasNuevaPrimero() {
        let old = VoiceNote(id: "a", name: "A", durationMs: 1, sourcesLabel: "", createdAt: Date(timeIntervalSince1970: 10))
        let new = VoiceNote(id: "b", name: "B", durationMs: 1, sourcesLabel: "", createdAt: Date(timeIntervalSince1970: 20))
        #expect(VoiceFormat.sortedNewestFirst([old, new]).map(\.id) == ["b", "a"])
    }

    @Test func nombresYExtensionesDeArchivo() {
        #expect(VoiceFormat.sanitizeFileName("Acta 1/2: ¿final?", fallback: "Nota de voz") == "Acta 1-2- ¿final-")
        #expect(VoiceFormat.sanitizeFileName("", fallback: "Nota de voz") == "Nota de voz")
        #expect(VoiceFormat.fileExtension(forMimeType: "audio/mp4;codecs=mp4a.40.2") == "m4a")
        #expect(VoiceFormat.fileExtension(forMimeType: "audio/mpeg") == "mp3")
        #expect(VoiceFormat.fileExtension(forMimeType: "audio/webm;codecs=opus") == "webm")
        #expect(VoiceFormat.fileExtension(forMimeType: "audio/raro") == "webm")
        #expect(VoiceFormat.importedName(fileName: "entrevista.final.mp3") == "entrevista.final")
        #expect(VoiceFormat.importedName(fileName: "  .m4a") == "Audio importado")
        #expect(VoiceFormat.importedName(fileName: String(repeating: "a", count: 200) + ".wav").count == 120)
        #expect(VoiceFormat.unsupportedOnApple.contains("webm"))
        #expect(VoiceFormat.importTypes["m4a"] == "audio/mp4")
    }

    @Test func medidorComoLaWeb() {
        let silent = VoiceFormat.readSignal([Float]())
        #expect(!silent.db.isFinite)
        #expect(silent.level == 0)
        #expect(silent.dbLabel == "−∞ dBFS")
        let good = VoiceFormat.readSignal([Float](repeating: 0.5, count: 100))
        #expect(abs(good.db - -6.0206) < 0.001)
        #expect(good.status == "Nivel adecuado")
        #expect(good.dbLabel == "-6 dBFS")
        #expect(VoiceFormat.readSignal([Float](repeating: 1, count: 10)).status == "Al límite")
        #expect(VoiceFormat.readSignal([Float](repeating: 0.01, count: 10)).status == "Nivel bajo")
        #expect(VoiceFormat.readSignal([Float](repeating: 0.001, count: 10)).status == "Sin señal apreciable")
    }

    @Test func consejoDeLaPruebaDeSonido() {
        #expect(VoiceSignal.testAdvice(maxPeak: 0.99, loudestDb: -3).hasPrefix("La señal alcanzó el límite"))
        #expect(VoiceSignal.testAdvice(maxPeak: 0.01, loudestDb: -70).hasPrefix("Apenas se detectó sonido"))
        #expect(VoiceSignal.testAdvice(maxPeak: 0.1, loudestDb: -40).hasPrefix("La señal llegó baja"))
        #expect(VoiceSignal.testAdvice(maxPeak: 0.5, loudestDb: -20).hasPrefix("La muestra tiene un nivel de voz adecuado"))
    }
}

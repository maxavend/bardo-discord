import Foundation
import Testing
@testable import Bardo

/// Edición de audio: la misma aritmética que audio-timeline.js y audio-excerpt.js.
@Suite("Voz · línea de tiempo")
struct VoiceTimelineTests {
    private func clip(_ samples: [Float], rate: Double = 1000) -> AudioClip {
        AudioClip(channels: [samples], sampleRate: rate)
    }

    private func tone(_ seconds: Double, amplitude: Float = 0.5, rate: Double = 1000) -> [Float] {
        [Float](repeating: amplitude, count: Int(seconds * rate))
    }

    @Test func quitaLasPausasLargasConMargen() {
        let audio = clip(tone(1) + tone(1, amplitude: 0) + tone(1))
        let ranges = VoiceTimeline.speechRanges(audio)
        #expect(ranges == [FrameRange(start: 0, end: 1100), FrameRange(start: 1900, end: 3000)])
    }

    @Test func conservaLasPausasCortas() {
        let audio = clip(tone(1) + tone(0.3, amplitude: 0) + tone(1))
        #expect(VoiceTimeline.speechRanges(audio) == [FrameRange(start: 0, end: 2300)])
    }

    @Test func elSilencioAlPrincipioNoDejaMargen() {
        let audio = clip(tone(1, amplitude: 0) + tone(1))
        #expect(VoiceTimeline.speechRanges(audio) == [FrameRange(start: 900, end: 2000)])
    }

    @Test func rangosAudiblesDentroDeLaSeleccion() {
        let keep = [FrameRange(start: 0, end: 1000), FrameRange(start: 2000, end: 3000)]
        #expect(VoiceTimeline.audibleRanges(first: 500, last: 2500, keep: keep)
            == [FrameRange(start: 500, end: 1000), FrameRange(start: 2000, end: 2500)])
        #expect(VoiceTimeline.audibleRanges(first: 1200, last: 1800, keep: keep) == [FrameRange(start: 1200, end: 1800)])
        #expect(VoiceTimeline.audibleRanges(first: 10, last: 20, keep: nil) == [FrameRange(start: 10, end: 20)])
    }

    @Test func tiempoSobreLaOnda() {
        let ranges = [FrameRange(start: 0, end: 1000), FrameRange(start: 2000, end: 3000)]
        #expect(VoiceTimeline.timeOnWave(elapsed: 0.5, start: 0, end: 3, ranges: ranges, sampleRate: 1000) == 0.5)
        #expect(VoiceTimeline.timeOnWave(elapsed: 1.5, start: 0, end: 3, ranges: ranges, sampleRate: 1000) == 2.5)
        #expect(VoiceTimeline.timeOnWave(elapsed: 9, start: 0, end: 3, ranges: ranges, sampleRate: 1000) == 3)
        #expect(VoiceTimeline.timeOnWave(elapsed: 0.25, start: 1, end: 3, ranges: nil, sampleRate: 1000) == 1.25)
    }

    @Test func unirConFundidoDeDosMilisegundos() throws {
        let source = clip(tone(1, amplitude: 1))
        let joined = try VoiceTimeline.joinAudio(original: source, pieces: [
            .init(source: source, start: 0, end: 1000),
            .init(source: source, start: 0, end: 1000),
        ])
        let samples = joined.channels[0]
        #expect(joined.length == 2000)
        #expect(samples[0] == 1)
        #expect(samples[998] == 0.5)
        #expect(samples[999] == 0)
        #expect(samples[1000] == 0)
        #expect(samples[1001] == 0.5)
        #expect(samples[1999] == 1)
    }

    @Test func unirSinNadaFalla() {
        let source = clip(tone(1))
        #expect(throws: VoiceTimelineError.empty) {
            try VoiceTimeline.joinAudio(original: source, pieces: [.init(source: source, start: 10, end: 10)])
        }
    }

    @Test func quitarYReemplazarTramos() throws {
        let source = clip(tone(3))
        let removed = try VoiceTimeline.replaceAudioRange(source, start: 1000, end: 2000, replacement: nil)
        #expect(removed.length == 2000)
        let replaced = try VoiceTimeline.replaceAudioRange(source, start: 1000, end: 2000, replacement: clip(tone(0.5)))
        #expect(replaced.length == 2500)
    }

    @Test func extractoDentroDeLaNota() throws {
        let source = clip(tone(3))
        let excerpt = try VoiceTimeline.excerpt(source, start: 0.5, end: 1.25)
        #expect(excerpt.length == 750)
        #expect(throws: VoiceTimelineError.outOfRange) { try VoiceTimeline.excerpt(source, start: 2, end: 4) }
        #expect(throws: VoiceTimelineError.outOfRange) { try VoiceTimeline.excerpt(source, start: 2, end: 1) }
        #expect(VoiceTimeline.isValidSelection(source, start: 0, end: 3))
        #expect(!VoiceTimeline.isValidSelection(source, start: 1, end: 1))
        #expect(!VoiceTimeline.isValidSelection(source, start: -1, end: 1))
    }

    @Test func picosNormalizados() {
        let peaks = VoiceTimeline.waveformPeaks(clip([0.1, 0.1, 0.2, 0.2, 0.4, 0.4, 0.8, 0.8]), bars: 4)
        let expected: [Float] = [0.125, 0.25, 0.5, 1]
        #expect(peaks.count == 4)
        for (value, target) in zip(peaks, expected) { #expect(abs(value - target) < 0.0001) }
        #expect(VoiceTimeline.waveformPeaks(clip([0, 0, 0]), bars: 3) == [0, 0, 0])
    }

    @Test func marcasAlEditar() {
        #expect(VoiceTimeline.spliceMarks([1, 2, 5], start: 1.5, end: 3) == [1, 3.5])
        #expect(VoiceTimeline.spliceMarks([1, 2, 5], start: 1.5, end: 3, replacementDuration: 1) == [1, 4.5])
        #expect(VoiceTimeline.trimMarks([1, 2, 5], first: 1500, last: 4000, sampleRate: 1000) == [0.5])
        let ranges = [FrameRange(start: 0, end: 1000), FrameRange(start: 2000, end: 3000)]
        #expect(VoiceTimeline.cutPoints([0.5, 1.5, 2.5], ranges: ranges, sampleRate: 1000) == [0.5, 1.5])
    }

    @Test func dividirYElegirTramos() {
        #expect(VoiceTimeline.splitPoint(1.25, marks: [], duration: 3, sampleRate: 1000) == 1.25)
        #expect(VoiceTimeline.splitPoint(0, marks: [], duration: 3, sampleRate: 1000) == nil)
        #expect(VoiceTimeline.splitPoint(3, marks: [], duration: 3, sampleRate: 1000) == nil)
        #expect(VoiceTimeline.splitPoint(1, marks: [1], duration: 3, sampleRate: 1000) == nil)
        let middle = VoiceTimeline.segment(containing: 1.5, marks: [1, 2], duration: 3)
        #expect(middle.start == 1 && middle.end == 2)
        let first = VoiceTimeline.segment(containing: 0.5, marks: [1, 2], duration: 3)
        #expect(first.start == 0 && first.end == 1)
        let last = VoiceTimeline.segment(containing: 2.5, marks: [1, 2], duration: 3)
        #expect(last.start == 2 && last.end == 3)
    }

    @Test func reglaConMarcasLegibles() {
        let ruler = VoiceTimeline.rulerTicks(duration: 60, zoom: 1)
        #expect(ruler.spacing == 20)
        #expect(ruler.ticks == [0, 20, 40])
        let zoomed = VoiceTimeline.rulerTicks(duration: 60, zoom: 4)
        #expect(zoomed.spacing == 5)
    }
}

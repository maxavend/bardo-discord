import Accelerate
import Foundation

/// Audio decodificado en memoria: un arreglo de muestras Float por canal, como
/// el `AudioBuffer` de la web. El editor trabaja sobre esto.
nonisolated struct AudioClip: Sendable, Equatable {
    var channels: [[Float]]
    var sampleRate: Double

    init(channels: [[Float]], sampleRate: Double) {
        self.channels = channels.isEmpty ? [[]] : channels
        self.sampleRate = sampleRate
    }

    var length: Int { channels.first?.count ?? 0 }
    var numberOfChannels: Int { channels.count }
    var duration: Double { sampleRate > 0 ? Double(length) / sampleRate : 0 }
    /// Bytes de PCM Float32 (para el límite del historial).
    var byteCount: Int { length * numberOfChannels * 4 }
}

/// Rango de muestras [start, end).
nonisolated struct FrameRange: Hashable, Sendable {
    var start: Int
    var end: Int
    var count: Int { end - start }
}

nonisolated enum VoiceTimelineError: Error, Equatable {
    /// «Deja al menos una parte de la nota.»
    case empty
    /// La selección queda fuera de la nota o el fin no es posterior al inicio.
    case outOfRange
}

/// Edición de audio portada de audio-timeline.js y audio-excerpt.js, con la
/// misma aritmética (fundidos de 2 ms, ventanas de 20 ms, −42 dBFS…).
nonisolated enum VoiceTimeline {
    // MARK: Rangos

    /// `timelineRange`: segundos → frames, redondeados y dentro del clip.
    static func timelineRange(_ clip: AudioClip, start: Double, end: Double) -> FrameRange {
        func frame(_ seconds: Double) -> Int {
            max(0, min(clip.length, Int((seconds * clip.sampleRate).rounded(.toNearestOrAwayFromZero))))
        }
        return FrameRange(start: frame(start), end: frame(end))
    }

    /// Selección válida como en el editor: inicio ≥ 0, fin ≤ duración y al menos un frame.
    static func isValidSelection(_ clip: AudioClip, start: Double, end: Double) -> Bool {
        guard start.isFinite, end.isFinite, start >= 0, end <= clip.duration else { return false }
        return Int((end * clip.sampleRate).rounded(.toNearestOrAwayFromZero)) > Int((start * clip.sampleRate).rounded(.toNearestOrAwayFromZero))
    }

    // MARK: Silencios

    /// `speechRanges`: deja las pausas cortas (ritmo del habla) y quita las de
    /// 0,55 s o más, con 0,1 s de margen alrededor de las palabras. Una ventana
    /// de 20 ms es silencio si todos los canales quedan bajo −42 dBFS.
    static func speechRanges(_ clip: AudioClip) -> [FrameRange] {
        let length = clip.length
        let rate = clip.sampleRate
        let stride = max(1, Int((rate * 0.02).rounded(.toNearestOrAwayFromZero)))
        let minimum = rate * 0.55
        let padding = Int((rate * 0.1).rounded(.toNearestOrAwayFromZero))
        let threshold = Float(pow(10.0, -42.0 / 20.0))
        var kept: [FrameRange] = []
        var quietStart: Int? = nil
        var from = 0

        func skipQuiet(_ end: Int) {
            guard let quiet = quietStart, Double(end - quiet) >= minimum else { return }
            let before = quiet == 0 ? 0 : quiet + padding
            if before > from { kept.append(FrameRange(start: from, end: before)) }
            from = end == length ? end : end - padding
        }

        var offset = 0
        while offset < length {
            let end = min(length, offset + stride)
            var quiet = true
            for samples in clip.channels {
                let peak = samples.withUnsafeBufferPointer { pointer in
                    vDSP.maximumMagnitude(UnsafeBufferPointer(rebasing: pointer[offset..<end]))
                }
                if peak >= threshold { quiet = false; break }
            }
            if quiet {
                if quietStart == nil { quietStart = offset }
            } else {
                skipQuiet(offset)
                quietStart = nil
            }
            offset += stride
        }
        skipQuiet(length)
        if from < length { kept.append(FrameRange(start: from, end: length)) }
        return kept
    }

    /// `audibleRanges` del editor: los rangos de voz recortados a [first, last);
    /// sin rangos (u omitir silencios apagado) devuelve la selección entera.
    static func audibleRanges(first: Int, last: Int, keep: [FrameRange]?) -> [FrameRange] {
        let ranges = keep?.map { FrameRange(start: max(first, $0.start), end: min(last, $0.end)) }
            .filter { $0.end > $0.start }
        if let ranges, !ranges.isEmpty { return ranges }
        return [FrameRange(start: first, end: last)]
    }

    /// `timeOnWave`: tiempo transcurrido de la vista previa → posición en la onda.
    static func timeOnWave(elapsed: Double, start: Double, end: Double, ranges: [FrameRange]?, sampleRate: Double) -> Double {
        guard let ranges else { return start + elapsed }
        var frames = elapsed * sampleRate
        for range in ranges {
            if frames < Double(range.count) { return (Double(range.start) + frames) / sampleRate }
            frames -= Double(range.count)
        }
        return end
    }

    /// Segundos de la vista previa en que empieza `from` (con rangos audibles).
    static func previewOffset(from: Double, ranges: [FrameRange], sampleRate: Double) -> Double {
        let target = from * sampleRate
        let frames = ranges.reduce(0.0) { sum, range in
            sum + max(0, min(Double(range.end), target) - Double(range.start))
        }
        return frames / sampleRate
    }

    // MARK: Unir, quitar y reemplazar

    /// Un trozo de un clip para `joinAudio`.
    struct Piece: Sendable {
        var source: AudioClip
        var start: Int
        var end: Int
    }

    /// `joinAudio`: concatena los trozos con un fundido de 2 ms en cada unión.
    static func joinAudio(original: AudioClip, pieces: [Piece]) throws -> AudioClip {
        let playable = pieces.filter { $0.end > $0.start }
        let frames = playable.reduce(0) { $0 + $1.end - $1.start }
        guard frames > 0 else { throw VoiceTimelineError.empty }
        let fade = Int((original.sampleRate * 0.002).rounded(.up))
        var channels: [[Float]] = []
        channels.reserveCapacity(original.numberOfChannels)
        for channel in 0..<original.numberOfChannels {
            var target = [Float]()
            target.reserveCapacity(frames)
            for (index, piece) in playable.enumerated() {
                let samples = piece.source.channels[min(channel, piece.source.numberOfChannels - 1)]
                let offset = target.count
                target.append(contentsOf: samples[piece.start..<piece.end])
                let length = piece.end - piece.start
                let edge = min(fade, length / 2)
                if edge > 0 {
                    for i in 0..<edge {
                        let gain = Float(i) / Float(edge)
                        if index > 0 { target[offset + i] *= gain }
                        if index < playable.count - 1 { target[offset + length - 1 - i] *= gain }
                    }
                }
            }
            channels.append(target)
        }
        return AudioClip(channels: channels, sampleRate: original.sampleRate)
    }

    /// `replaceAudioRange`: antes + reemplazo (o nada) + después.
    static func replaceAudioRange(_ original: AudioClip, start: Int, end: Int, replacement: AudioClip?) throws -> AudioClip {
        var pieces = [Piece(source: original, start: 0, end: start)]
        if let replacement { pieces.append(Piece(source: replacement, start: 0, end: replacement.length)) }
        pieces.append(Piece(source: original, start: end, end: original.length))
        return try joinAudio(original: original, pieces: pieces)
    }

    /// `createAudioExcerpt`: valida y copia la selección (en segundos).
    static func excerpt(_ clip: AudioClip, start: Double, end: Double) throws -> AudioClip {
        guard start.isFinite, end.isFinite, start >= 0, end <= clip.duration + 1e-9 else { throw VoiceTimelineError.outOfRange }
        let first = Int((start * clip.sampleRate).rounded(.toNearestOrAwayFromZero))
        let last = min(clip.length, Int((end * clip.sampleRate).rounded(.toNearestOrAwayFromZero)))
        guard last > first else { throw VoiceTimelineError.outOfRange }
        return AudioClip(channels: clip.channels.map { Array($0[first..<last]) }, sampleRate: clip.sampleRate)
    }

    // MARK: Onda

    /// `waveformPeaks`: N barras normalizadas, con unas 256 muestras por barra y
    /// el máximo entre todos los canales.
    static func waveformPeaks(_ clip: AudioClip, bars: Int = 96) -> [Float] {
        guard bars > 0 else { return [] }
        var peaks = [Float](repeating: 0, count: bars)
        for data in clip.channels {
            let count = data.count
            guard count > 0 else { continue }
            for i in 0..<bars {
                let start = i * count / bars
                let end = (i + 1) * count / bars
                let step = max(1, (end - start) / 256)
                var sample = start
                while sample < end {
                    peaks[i] = max(peaks[i], abs(data[sample]))
                    sample += step
                }
            }
        }
        let maximum = max(0.001, peaks.max() ?? 0)
        return peaks.map { $0 / maximum }
    }

    // MARK: Marcas de división

    /// `spliceMarks`: al quitar o reemplazar [start, end], las marcas de dentro
    /// se van y las de después se corren.
    static func spliceMarks(_ marks: [Double], start: Double, end: Double, replacementDuration: Double = 0) -> [Double] {
        marks.filter { $0 < start || $0 > end }
            .map { $0 < start ? $0 : $0 - (end - start) + replacementDuration }
    }

    /// Marcas que quedan tras «Recortar» a [first, last) (en frames).
    static func trimMarks(_ marks: [Double], first: Int, last: Int, sampleRate: Double) -> [Double] {
        let offset = Double(first) / sampleRate
        let limit = Double(last) / sampleRate
        return marks.filter { $0 > offset && $0 < limit }.map { $0 - offset }
    }

    /// Marcas del archivo guardado (`cutPoints`), recolocadas sobre los rangos que se guardan.
    static func cutPoints(_ marks: [Double], ranges: [FrameRange], sampleRate: Double) -> [Double] {
        var offset = 0
        var result: [Double] = []
        for range in ranges {
            let points = marks.map { Int(($0 * sampleRate).rounded(.toNearestOrAwayFromZero)) }
                .filter { $0 > range.start && $0 < range.end }
                .map { Double(offset + $0 - range.start) / sampleRate }
            result.append(contentsOf: points)
            offset += range.count
        }
        return result
    }

    /// Punto de división alineado a un frame; nil si cae en un borde o ya existe.
    static func splitPoint(_ seconds: Double, marks: [Double], duration: Double, sampleRate: Double) -> Double? {
        let point = (seconds * sampleRate).rounded(.toNearestOrAwayFromZero) / sampleRate
        guard point > 0, point < duration, !marks.contains(point) else { return nil }
        return point
    }

    /// Tramo entre dos marcas que contiene `time` (toque sin arrastre).
    static func segment(containing time: Double, marks: [Double], duration: Double) -> (start: Double, end: Double) {
        let from = marks.last { $0 <= time } ?? 0
        let to = marks.first { $0 > time } ?? duration
        return (from, to)
    }

    // MARK: Regla

    /// Marcas de la regla: espaciado 1/2/5/10 × 10ⁿ para unas 4 por pantalla.
    static func rulerTicks(duration: Double, zoom: Double) -> (spacing: Double, ticks: [Double]) {
        guard duration > 0 else { return (1, [0]) }
        let goal = duration / (4 * zoom)
        let unit = pow(10, (log10(max(1, goal))).rounded(.down))
        let spacing = ([1.0, 2, 5, 10].first { $0 * unit >= goal } ?? 10) * unit
        let count = Int((duration / spacing).rounded(.up))
        let ticks = (0..<max(count, 1)).map { Double($0) * spacing }
            .filter { $0 == 0 || duration - $0 > spacing * 0.75 }
        return (spacing, ticks)
    }
}

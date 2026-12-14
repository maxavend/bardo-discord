import AVFoundation
import Foundation

nonisolated enum VoiceAudioError: LocalizedError, Equatable {
    case unreadable
    case empty
    case noSound
    case unsupportedFormat
    case writeFailed

    var errorDescription: String? {
        switch self {
        case .unreadable: "No se pudo leer el audio. Prueba con una versión WAV, MP3 o M4A del archivo."
        case .empty: "Este archivo está vacío."
        case .noSound: "El archivo no contiene sonido reproducible."
        case .unsupportedFormat: "Elige un archivo de audio, por ejemplo WAV, MP3 o M4A."
        case .writeFailed: "No se pudo guardar este archivo. Revisa el espacio disponible y vuelve a intentarlo."
        }
    }
}

/// Lectura y escritura de audio fuera del hilo principal: decodificar a PCM,
/// codificar a M4A (AAC), convertir el CAF de una grabación, medir y dibujar.
nonisolated enum VoiceAudioIO {
    // MARK: Información

    /// Duración en segundos y si hay una pista de audio que se pueda leer.
    @concurrent
    static func probe(_ url: URL) async throws -> Double {
        if let file = try? AVAudioFile(forReading: url), file.length > 0, file.processingFormat.sampleRate > 0 {
            return Double(file.length) / file.processingFormat.sampleRate
        }
        let asset = AVURLAsset(url: url)
        let tracks = try await asset.loadTracks(withMediaType: .audio)
        guard !tracks.isEmpty else { throw VoiceAudioError.unreadable }
        let duration = try await asset.load(.duration).seconds
        guard duration.isFinite, duration > 0 else { throw VoiceAudioError.noSound }
        return duration
    }

    /// Bytes de un archivo.
    static func fileSize(_ url: URL) -> Int {
        ((try? FileManager.default.attributesOfItem(atPath: url.path)[.size]) as? NSNumber)?.intValue ?? 0
    }

    // MARK: Decodificar

    /// Lee el archivo entero como PCM Float32 (hasta 2 canales). `maxSampleRate`
    /// baja la resolución de grabaciones muy largas para no agotar la memoria.
    @concurrent
    static func decode(_ url: URL, maxSampleRate: Double? = nil, targetSampleRate: Double? = nil) async throws -> AudioClip {
        let file: AVAudioFile
        do { file = try AVAudioFile(forReading: url) } catch { throw VoiceAudioError.unreadable }
        let source = file.processingFormat
        guard source.sampleRate > 0, file.length > 0 else { throw VoiceAudioError.noSound }
        let channels = AVAudioChannelCount(min(Int(source.channelCount), 2))
        var rate = targetSampleRate ?? source.sampleRate
        if let maxSampleRate, rate > maxSampleRate { rate = maxSampleRate }
        guard let target = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: rate, channels: channels, interleaved: false) else {
            throw VoiceAudioError.unreadable
        }
        var output = [[Float]](repeating: [], count: Int(channels))
        let estimated = Int(Double(file.length) * rate / source.sampleRate) + 1024
        for index in output.indices { output[index].reserveCapacity(estimated) }
        let chunk: AVAudioFrameCount = 65_536
        guard let readBuffer = AVAudioPCMBuffer(pcmFormat: source, frameCapacity: chunk) else { throw VoiceAudioError.unreadable }

        let needsConversion = source.sampleRate != rate || source.channelCount != channels || source.commonFormat != .pcmFormatFloat32 || source.isInterleaved
        if !needsConversion {
            while file.framePosition < file.length {
                try Task.checkCancellation()
                do { try file.read(into: readBuffer, frameCount: chunk) } catch { throw VoiceAudioError.unreadable }
                guard readBuffer.frameLength > 0, let data = readBuffer.floatChannelData else { break }
                for channel in 0..<Int(channels) {
                    output[channel].append(contentsOf: UnsafeBufferPointer(start: data[channel], count: Int(readBuffer.frameLength)))
                }
            }
        } else {
            guard let converter = AVAudioConverter(from: source, to: target),
                  let converted = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: AVAudioFrameCount(Double(chunk) * rate / source.sampleRate) + 4096) else {
                throw VoiceAudioError.unreadable
            }
            if source.channelCount > 2 { converter.downmix = true }
            var finished = false
            while !finished {
                try Task.checkCancellation()
                var readError: Error?
                let status = converter.convert(to: converted, error: nil) { _, outStatus in
                    if file.framePosition >= file.length {
                        outStatus.pointee = .endOfStream
                        return nil
                    }
                    do {
                        try file.read(into: readBuffer, frameCount: chunk)
                    } catch {
                        readError = error
                        outStatus.pointee = .endOfStream
                        return nil
                    }
                    if readBuffer.frameLength == 0 {
                        outStatus.pointee = .endOfStream
                        return nil
                    }
                    outStatus.pointee = .haveData
                    return readBuffer
                }
                if readError != nil || status == .error { throw VoiceAudioError.unreadable }
                if converted.frameLength > 0, let data = converted.floatChannelData {
                    for channel in 0..<Int(channels) {
                        output[channel].append(contentsOf: UnsafeBufferPointer(start: data[channel], count: Int(converted.frameLength)))
                    }
                }
                if status == .endOfStream || (status == .inputRanDry && converted.frameLength == 0) { finished = true }
            }
        }
        let clip = AudioClip(channels: output, sampleRate: rate)
        guard clip.length > 0 else { throw VoiceAudioError.noSound }
        return clip
    }

    // MARK: Codificar

    /// Escribe el clip como M4A (AAC) con la calidad de los ajustes. Si el
    /// codificador no acepta esa tasa para el formato, prueba una menor.
    @concurrent
    static func encodeM4A(_ clip: AudioClip, to url: URL, bitRate: Int) async throws {
        let rate = min(max(clip.sampleRate, 8_000), 48_000)
        let source = clip.sampleRate == rate ? clip : try resample(clip, to: rate)
        guard let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: rate,
                                         channels: AVAudioChannelCount(source.numberOfChannels), interleaved: false) else {
            throw VoiceAudioError.writeFailed
        }
        let file = try openAACFile(url, sampleRate: rate, channels: source.numberOfChannels, bitRate: bitRate, processing: format)
        let chunk = 32_768
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(chunk)),
              let data = buffer.floatChannelData else { throw VoiceAudioError.writeFailed }
        var position = 0
        while position < source.length {
            try Task.checkCancellation()
            let count = min(chunk, source.length - position)
            for channel in 0..<source.numberOfChannels {
                source.channels[channel].withUnsafeBufferPointer { samples in
                    data[channel].update(from: samples.baseAddress! + position, count: count)
                }
            }
            buffer.frameLength = AVAudioFrameCount(count)
            do { try file.write(from: buffer) } catch { throw VoiceAudioError.writeFailed }
            position += count
        }
        file.close()
    }

    /// Convierte el CAF de una grabación (CAFStreamWriter) a M4A, por bloques,
    /// sin cargar todo el audio. Sirve también para rescatar una grabación
    /// interrumpida. Devuelve la duración en milisegundos.
    @concurrent
    static func encodeRecording(_ caf: URL, to url: URL, bitRate: Int) async throws -> Double {
        let info = try CAFStreamWriter.info(of: caf)
        guard info.frames > 0 else { throw VoiceAudioError.empty }
        let rate = info.sampleRate
        let channels = info.channels
        guard let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: rate,
                                         channels: AVAudioChannelCount(channels), interleaved: false) else {
            throw VoiceAudioError.writeFailed
        }
        let encodedRate = min(max(rate, 8_000), 48_000)
        if encodedRate != rate {
            // Poco común (entradas de 96 kHz): se decodifica y re-muestrea entero.
            var samples: [[Float]] = Array(repeating: [], count: channels)
            let raw = try CAFStreamWriter.readFrames(from: caf, info: info, start: 0, count: Int(info.frames))
            for (index, value) in raw.enumerated() { samples[index % channels].append(value) }
            try await encodeM4A(AudioClip(channels: samples, sampleRate: rate), to: url, bitRate: bitRate)
            return Double(info.frames) / rate * 1000
        }
        let file = try openAACFile(url, sampleRate: rate, channels: channels, bitRate: bitRate, processing: format)
        let chunk = 32_768
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(chunk)),
              let data = buffer.floatChannelData else { throw VoiceAudioError.writeFailed }
        var position: Int64 = 0
        while position < info.frames {
            try Task.checkCancellation()
            let count = Int(min(Int64(chunk), info.frames - position))
            let raw = try CAFStreamWriter.readFrames(from: caf, info: info, start: position, count: count)
            let frames = raw.count / channels
            guard frames > 0 else { break }
            for frame in 0..<frames {
                for channel in 0..<channels {
                    data[channel][frame] = raw[frame * channels + channel]
                }
            }
            buffer.frameLength = AVAudioFrameCount(frames)
            do { try file.write(from: buffer) } catch { throw VoiceAudioError.writeFailed }
            position += Int64(frames)
        }
        file.close()
        return Double(info.frames) / rate * 1000
    }

    private static func openAACFile(_ url: URL, sampleRate: Double, channels: Int, bitRate: Int, processing: AVAudioFormat) throws -> AVAudioFile {
        try? FileManager.default.removeItem(at: url)
        // AAC tiene un techo por canal según la tasa: si no acepta la pedida, baja.
        for rate in [bitRate, 128_000, 96_000, 64_000, 0] where rate <= bitRate || rate == 0 {
            var settings: [String: Any] = [
                AVFormatIDKey: kAudioFormatMPEG4AAC,
                AVSampleRateKey: sampleRate,
                AVNumberOfChannelsKey: channels,
            ]
            if rate > 0 { settings[AVEncoderBitRateKey] = rate }
            if let file = try? AVAudioFile(forWriting: url, settings: settings, commonFormat: processing.commonFormat, interleaved: false) {
                return file
            }
            try? FileManager.default.removeItem(at: url)
        }
        throw VoiceAudioError.writeFailed
    }

    /// Re-muestrea un clip en memoria.
    static func resample(_ clip: AudioClip, to rate: Double) throws -> AudioClip {
        guard clip.sampleRate != rate else { return clip }
        let channels = AVAudioChannelCount(clip.numberOfChannels)
        guard let from = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: clip.sampleRate, channels: channels, interleaved: false),
              let to = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: rate, channels: channels, interleaved: false),
              let converter = AVAudioConverter(from: from, to: to),
              let input = AVAudioPCMBuffer(pcmFormat: from, frameCapacity: AVAudioFrameCount(max(clip.length, 1))),
              let output = AVAudioPCMBuffer(pcmFormat: to, frameCapacity: AVAudioFrameCount(Double(clip.length) * rate / clip.sampleRate) + 4096),
              let data = input.floatChannelData else { throw VoiceAudioError.unreadable }
        for channel in 0..<clip.numberOfChannels {
            clip.channels[channel].withUnsafeBufferPointer { data[channel].update(from: $0.baseAddress!, count: clip.length) }
        }
        input.frameLength = AVAudioFrameCount(clip.length)
        var consumed = false
        let status = converter.convert(to: output, error: nil) { _, outStatus in
            if consumed {
                outStatus.pointee = .endOfStream
                return nil
            }
            consumed = true
            outStatus.pointee = .haveData
            return input
        }
        guard status != .error, let result = output.floatChannelData else { throw VoiceAudioError.unreadable }
        let frames = Int(output.frameLength)
        return AudioClip(channels: (0..<clip.numberOfChannels).map { Array(UnsafeBufferPointer(start: result[$0], count: frames)) }, sampleRate: rate)
    }

    // MARK: Onda

    /// Picos de la onda leyendo el archivo por bloques, con el mismo muestreo
    /// que `waveformPeaks` (unas 256 muestras por barra, todos los canales).
    @concurrent
    static func peaks(of url: URL, bars: Int = 96) async throws -> [Float] {
        let file: AVAudioFile
        do { file = try AVAudioFile(forReading: url) } catch { throw VoiceAudioError.unreadable }
        let format = file.processingFormat
        let length = Int(file.length)
        guard length > 0, bars > 0, format.commonFormat == .pcmFormatFloat32 else { throw VoiceAudioError.noSound }
        let chunk: AVAudioFrameCount = 65_536
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: chunk) else { throw VoiceAudioError.unreadable }
        var peaks = [Float](repeating: 0, count: bars)
        var bar = 0
        func bounds(_ i: Int) -> (start: Int, end: Int, step: Int) {
            let start = i * length / bars, end = (i + 1) * length / bars
            return (start, end, max(1, (end - start) / 256))
        }
        var current = bounds(0)
        var next = current.start
        var chunkStart = 0
        while file.framePosition < file.length, bar < bars {
            try Task.checkCancellation()
            try file.read(into: buffer, frameCount: chunk)
            let frames = Int(buffer.frameLength)
            guard frames > 0, let data = buffer.floatChannelData else { break }
            let chunkEnd = chunkStart + frames
            while bar < bars && next < chunkEnd {
                if next >= current.end {
                    bar += 1
                    guard bar < bars else { break }
                    current = bounds(bar)
                    next = current.start
                    continue
                }
                if next >= chunkStart {
                    for channel in 0..<Int(format.channelCount) {
                        peaks[bar] = max(peaks[bar], abs(data[channel][next - chunkStart]))
                    }
                }
                next += current.step
            }
            chunkStart = chunkEnd
        }
        let maximum = max(0.001, peaks.max() ?? 0)
        return peaks.map { $0 / maximum }
    }
}

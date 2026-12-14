import Foundation

/// Escribe PCM de 16 bits en un CAF a medida que llega el audio. El fragmento
/// `data` se declara con tamaño −1 («hasta el final del archivo», permitido
/// por la especificación de CAF): si la app se cierra a mitad de grabación, el
/// archivo sigue siendo legible hasta el último bloque escrito. Es el
/// equivalente de los fragmentos de 1 s que la web guarda en IndexedDB.
///
/// Es seguro llamarlo desde el hilo del tap de audio: todo pasa bajo un candado.
nonisolated final class CAFStreamWriter: @unchecked Sendable {
    /// Bytes de cabecera antes de las muestras (caff + desc + data + editCount).
    static let headerSize: UInt64 = 68
    private static let dataSizeOffset: UInt64 = 8 + 12 + 32 + 4

    let url: URL
    let sampleRate: Double
    let channels: Int

    private let lock = NSLock()
    private var handle: FileHandle?
    private var frames: Int64 = 0
    private var pendingSinceSync = 0
    private var failed = false

    /// Crea el archivo y escribe la cabecera.
    init(url: URL, sampleRate: Double, channels: Int = 1) throws {
        self.url = url
        self.sampleRate = sampleRate
        self.channels = max(1, channels)
        let manager = FileManager.default
        try? manager.removeItem(at: url)
        guard manager.createFile(atPath: url.path, contents: Self.header(sampleRate: sampleRate, channels: self.channels),
                                 attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]) else {
            throw CocoaError(.fileWriteUnknown)
        }
        handle = try FileHandle(forWritingTo: url)
        try handle?.seekToEnd()
    }

    deinit {
        try? handle?.close()
    }

    /// Frames escritos hasta ahora.
    var framesWritten: Int64 {
        lock.withLock { frames }
    }

    /// Si una escritura falló (por ejemplo, sin espacio).
    var hasFailed: Bool {
        lock.withLock { failed }
    }

    /// Agrega muestras intercaladas (Float −1…1) convertidas a Int16 little endian.
    func append(interleaved samples: UnsafeBufferPointer<Float>) {
        guard !samples.isEmpty else { return }
        var data = Data(count: samples.count * 2)
        data.withUnsafeMutableBytes { raw in
            let output = raw.bindMemory(to: Int16.self)
            for (index, sample) in samples.enumerated() {
                let clipped = max(-1, min(1, sample))
                output[index] = Int16(clipped * Float(Int16.max)).littleEndian
            }
        }
        lock.withLock {
            guard let handle, !failed else { return }
            do {
                try handle.write(contentsOf: data)
                frames += Int64(samples.count / channels)
                pendingSinceSync += samples.count / channels
                // Cada segundo se fuerza al disco, como el timeslice de 1 s de la web.
                if Double(pendingSinceSync) >= sampleRate {
                    pendingSinceSync = 0
                    try? handle.synchronize()
                }
            } catch {
                failed = true
            }
        }
    }

    /// Cierra el archivo y anota el tamaño real del fragmento `data`.
    func close() {
        lock.withLock {
            guard let handle else { return }
            let bytes = Int64(4) + frames * Int64(channels * 2)
            var size = bytes.bigEndian
            try? handle.seek(toOffset: Self.dataSizeOffset)
            try? handle.write(contentsOf: Data(bytes: &size, count: 8))
            try? handle.synchronize()
            try? handle.close()
            self.handle = nil
        }
    }

    // MARK: Lectura

    struct Info: Equatable, Sendable {
        var sampleRate: Double
        var channels: Int
        var frames: Int64
    }

    /// Lee la cabecera de un CAF escrito por esta clase (cerrado o no).
    static func info(of url: URL) throws -> Info {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        guard let header = try handle.read(upToCount: Int(headerSize)), header.count == Int(headerSize),
              header.prefix(4) == Data("caff".utf8),
              header.subdata(in: 8..<12) == Data("desc".utf8),
              header.subdata(in: 52..<56) == Data("data".utf8) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        let rateBits = header.subdata(in: 20..<28).reduce(UInt64(0)) { $0 << 8 | UInt64($1) }
        let sampleRate = Double(bitPattern: rateBits)
        let channels = Int(header.subdata(in: 44..<48).reduce(UInt32(0)) { $0 << 8 | UInt32($1) })
        let fileSize = try handle.seekToEnd()
        let bytes = fileSize > headerSize ? fileSize - headerSize : 0
        let frameBytes = UInt64(max(channels, 1) * 2)
        guard sampleRate > 0, channels > 0 else { throw CocoaError(.fileReadCorruptFile) }
        return Info(sampleRate: sampleRate, channels: channels, frames: Int64(bytes / frameBytes))
    }

    /// Lee `count` frames desde `start` como Float intercalado.
    static func readFrames(from url: URL, info: Info, start: Int64, count: Int) throws -> [Float] {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        let frameBytes = Int64(info.channels * 2)
        try handle.seek(toOffset: headerSize + UInt64(start * frameBytes))
        guard let data = try handle.read(upToCount: count * Int(frameBytes)) else { return [] }
        let samples = data.count / 2
        return data.withUnsafeBytes { raw -> [Float] in
            let input = raw.bindMemory(to: Int16.self)
            return (0..<samples).map { Float(Int16(littleEndian: input[$0])) / Float(Int16.max) }
        }
    }

    // MARK: Cabecera

    private static func header(sampleRate: Double, channels: Int) -> Data {
        var data = Data()
        func append<T: FixedWidthInteger>(_ value: T) {
            var big = value.bigEndian
            data.append(Data(bytes: &big, count: MemoryLayout<T>.size))
        }
        data.append(Data("caff".utf8))
        append(UInt16(1))            // versión
        append(UInt16(0))            // flags
        data.append(Data("desc".utf8))
        append(Int64(32))
        append(sampleRate.bitPattern)
        data.append(Data("lpcm".utf8))
        append(UInt32(2))            // kCAFLinearPCMFormatFlagIsLittleEndian (entero con signo)
        append(UInt32(2 * channels)) // bytes por paquete
        append(UInt32(1))            // frames por paquete
        append(UInt32(channels))
        append(UInt32(16))
        data.append(Data("data".utf8))
        append(Int64(-1))            // tamaño desconocido: hasta el final del archivo
        append(UInt32(0))            // editCount
        return data
    }
}

import Foundation
import Compression

/// Lector mínimo de ZIP para .docx, con las mismas defensas que zip-guard.js
/// de la web: revisa el directorio central antes de descomprimir (bombas ZIP,
/// ZIP64, cifrado, cabeceras que no coinciden) y cuenta la expansión real con
/// un presupuesto común para todo el archivo.
nonisolated struct ZipReader {
    static let maxUncompressedBytes = 30 * 1024 * 1024
    static let maxEntries = 3000

    static let invalidDocx = ImportError(code: .unreadable, message: "No pudimos leer este documento Word. Puede estar dañado o usar un formato ZIP que Bardo no puede abrir. Guárdalo de nuevo como .docx y vuelve a subirlo.")
    static let tooLargeDocx = ImportError(code: .unreadable, message: "Este documento de Word es demasiado grande para abrirlo en Bardo. Guárdalo de nuevo sin elementos pesados o divídelo en partes.")

    struct Entry: Equatable, Sendable {
        let name: String
        let method: UInt16
        let compressedSize: Int
        let size: Int
        let dataStart: Int
    }

    /// Resultado de revisar el directorio central (inspectZip de la web).
    struct Inspection: Equatable, Sendable {
        let entries: Int
        /// nil = ZIP64 o tamaños que no caben (se trata como demasiado grande).
        let uncompressedBytes: Int?
        let items: [Entry]
    }

    let data: Data
    let entries: [Entry]

    /// Abre el ZIP y comprueba que sea seguro descomprimirlo.
    init(_ data: Data) throws {
        guard let inspection = Self.inspect(data) else { throw Self.invalidDocx }
        guard let total = inspection.uncompressedBytes,
              inspection.entries <= Self.maxEntries, total <= Self.maxUncompressedBytes else {
            throw Self.tooLargeDocx
        }
        self.data = data
        self.entries = inspection.items
    }

    /// Lee el directorio central; nil si no es un ZIP legible.
    static func inspect(_ data: Data) -> Inspection? {
        let bytes = [UInt8](data)
        let count = bytes.count
        func u16(_ offset: Int) -> Int? {
            guard offset >= 0, offset + 2 <= count else { return nil }
            return Int(bytes[offset]) | Int(bytes[offset + 1]) << 8
        }
        func u32(_ offset: Int) -> Int? {
            guard offset >= 0, offset + 4 <= count else { return nil }
            return Int(bytes[offset]) | Int(bytes[offset + 1]) << 8 | Int(bytes[offset + 2]) << 16 | Int(bytes[offset + 3]) << 24
        }
        guard count >= 22 else { return nil }
        let minEocd = max(0, count - 22 - 0xffff)
        var eocd = -1
        var offset = count - 22
        while offset >= minEocd {
            if u32(offset) == 0x06054b50 { eocd = offset; break }
            offset -= 1
        }
        guard eocd >= 0, let commentLength = u16(eocd + 20), eocd + 22 + commentLength == count,
              let entries = u16(eocd + 10), let centralSize = u32(eocd + 12), let centralStart = u32(eocd + 16) else { return nil }
        // ZIP64: un Word real nunca lo necesita.
        if entries == 0xffff || centralStart == 0xffffffff || centralSize == 0xffffffff {
            return Inspection(entries: Int.max, uncompressedBytes: nil, items: [])
        }
        guard u16(eocd + 4) == 0, u16(eocd + 6) == 0, u16(eocd + 8) == entries, centralStart + centralSize == eocd else { return nil }

        var cursor = centralStart
        var total = 0
        var items: [Entry] = []
        for _ in 0..<entries {
            guard cursor + 46 <= eocd, u32(cursor) == 0x02014b50,
                  let flags = u16(cursor + 8), let method = u16(cursor + 10),
                  let compressedSize = u32(cursor + 20), let size = u32(cursor + 24),
                  let nameLength = u16(cursor + 28), let extraLength = u16(cursor + 30), let commentLength = u16(cursor + 32),
                  let local = u32(cursor + 42) else { return nil }
            let next = cursor + 46 + nameLength + extraLength + commentLength
            if size == 0xffffffff || compressedSize == 0xffffffff || local == 0xffffffff {
                return Inspection(entries: entries, uncompressedBytes: nil, items: [])
            }
            guard next <= eocd, flags & 1 == 0, method == 0 || method == 8, u16(cursor + 34) == 0,
                  local + 30 <= centralStart, u32(local) == 0x04034b50,
                  let localNameLength = u16(local + 26), let localExtra = u16(local + 28) else { return nil }
            let dataStart = local + 30 + localNameLength + localExtra
            guard u16(local + 6) == flags, u16(local + 8) == method, localNameLength == nameLength,
                  dataStart + compressedSize <= centralStart else { return nil }
            for index in 0..<nameLength where bytes[local + 30 + index] != bytes[cursor + 46 + index] {
                return nil
            }
            if flags & 8 == 0, u32(local + 18) != compressedSize || u32(local + 22) != size { return nil }
            if method == 0, compressedSize != size { return nil }
            let name = String(decoding: bytes[(cursor + 46)..<(cursor + 46 + nameLength)], as: UTF8.self)
            items.append(Entry(name: name, method: UInt16(method), compressedSize: compressedSize, size: size, dataStart: dataStart))
            total += size
            cursor = next
        }
        guard cursor == eocd else { return nil }
        return Inspection(entries: entries, uncompressedBytes: total, items: items)
    }

    /// Descomprime todo una vez contando la expansión real (las cabeceras pueden
    /// mentir) y devuelve solo las entradas pedidas.
    func extract(_ wanted: Set<String>) throws -> [String: Data] {
        var budget = Self.maxUncompressedBytes
        var result: [String: Data] = [:]
        for entry in entries where !entry.name.hasSuffix("/") {
            let keep = wanted.contains(entry.name)
            let output = try inflate(entry, budget: &budget, keep: keep)
            if keep { result[entry.name] = output }
        }
        return result
    }

    private func inflate(_ entry: Entry, budget: inout Int, keep: Bool) throws -> Data {
        let compressed = data.subdata(in: (data.startIndex + entry.dataStart)..<(data.startIndex + entry.dataStart + entry.compressedSize))
        if entry.method == 0 {
            budget -= compressed.count
            if budget < 0 { throw Self.tooLargeDocx }
            return keep ? compressed : Data()
        }
        return try Self.inflateRaw(compressed, budget: &budget, keep: keep)
    }

    /// DEFLATE crudo (lo que usa ZIP) con Compression, por partes y sin pasarse del presupuesto.
    static func inflateRaw(_ input: Data, budget: inout Int, keep: Bool) throws -> Data {
        guard !input.isEmpty else { return Data() }
        let bufferSize = 64 * 1024
        let destination = UnsafeMutablePointer<UInt8>.allocate(capacity: bufferSize)
        defer { destination.deallocate() }
        let streamPointer = UnsafeMutablePointer<compression_stream>.allocate(capacity: 1)
        defer { streamPointer.deallocate() }
        guard compression_stream_init(streamPointer, COMPRESSION_STREAM_DECODE, COMPRESSION_ZLIB) == COMPRESSION_STATUS_OK else {
            throw invalidDocx
        }
        defer { compression_stream_destroy(streamPointer) }

        var output = Data()
        return try input.withUnsafeBytes { (raw: UnsafeRawBufferPointer) -> Data in
            guard let base = raw.bindMemory(to: UInt8.self).baseAddress else { throw invalidDocx }
            streamPointer.pointee.src_ptr = base
            streamPointer.pointee.src_size = input.count
            while true {
                streamPointer.pointee.dst_ptr = destination
                streamPointer.pointee.dst_size = bufferSize
                let status = compression_stream_process(streamPointer, Int32(COMPRESSION_STREAM_FINALIZE.rawValue))
                let produced = bufferSize - streamPointer.pointee.dst_size
                budget -= produced
                if budget < 0 { throw tooLargeDocx }
                if keep, produced > 0 { output.append(destination, count: produced) }
                switch status {
                case COMPRESSION_STATUS_OK:
                    if produced == 0 && streamPointer.pointee.src_size == 0 { return output }
                case COMPRESSION_STATUS_END:
                    return output
                default:
                    throw invalidDocx
                }
            }
        }
    }
}

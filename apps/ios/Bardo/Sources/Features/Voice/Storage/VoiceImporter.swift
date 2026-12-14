import AVFoundation
import Foundation
import CoreTransferable
import UniformTypeIdentifiers

/// «Importar audio» (import-audio.js): valida el archivo, lo copia a la carpeta
/// de la cuenta y arma los metadatos. Conserva el formato original si es
/// conocido; si no, lo normaliza (aquí a M4A). De un video se queda solo con el
/// sonido, como la web con un WebM de solo audio.
nonisolated enum VoiceImporter {
    struct Prepared: Sendable {
        let note: VoiceNote
        let file: URL
    }

    enum ImportError: LocalizedError {
        /// WebM, Ogg, Opus o WMA: la web los acepta, AVFoundation no.
        case appleCannotDecode(String)

        var errorDescription: String? {
            switch self {
            case .appleCannotDecode(let ext):
                "No se pudo leer el audio. El iPhone no reproduce archivos \(ext.uppercased()) (como los que graban algunos navegadores). Prueba con una versión WAV, MP3 o M4A del archivo."
            }
        }
    }

    /// Tipos para `.fileImporter` y para soltar archivos.
    static let contentTypes: [UTType] = {
        var types: [UTType] = [.audio, .mpeg4Audio, .mp3, .wav, .aiff, .audiovisualContent, .movie]
        for ext in VoiceFormat.importTypes.keys.sorted() {
            if let type = UTType(filenameExtension: ext), !types.contains(type) { types.append(type) }
        }
        return types
    }()

    @concurrent
    static func prepare(_ source: URL, in folder: URL) async throws -> Prepared {
        let ext = source.pathExtension.lowercased()
        let type = (try? source.resourceValues(forKeys: [.contentTypeKey]))?.contentType ?? UTType(filenameExtension: ext)
        let knownAudio = VoiceFormat.importTypes[ext]
        let isAudio = type?.conforms(to: .audio) ?? false
        let isVideo = !isAudio && knownAudio == nil && (type?.conforms(to: .audiovisualContent) ?? false)
        guard isAudio || knownAudio != nil || isVideo else { throw VoiceAudioError.unsupportedFormat }
        let size = (try? source.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? VoiceAudioIO.fileSize(source)
        guard size > 0 else { throw VoiceAudioError.empty }

        let manager = FileManager.default
        let id = VoiceNote.newID()
        let copy = folder.appending(path: "import-\(id).\(ext.isEmpty ? "audio" : ext)")
        try? manager.removeItem(at: copy)
        try manager.copyItem(at: source, to: copy)
        try Task.checkCancellation()

        var file = copy
        var mime = knownAudio ?? "audio/mp4"
        do {
            if isVideo {
                file = try await extractAudio(from: copy, to: folder.appending(path: "\(id).m4a"))
                try? manager.removeItem(at: copy)
                mime = "audio/mp4"
            }
            let seconds: Double
            do {
                seconds = try await VoiceAudioIO.probe(file)
            } catch {
                if VoiceFormat.unsupportedOnApple.contains(ext) { throw ImportError.appleCannotDecode(ext) }
                throw VoiceAudioError.unreadable
            }
            guard seconds.isFinite, seconds > 0 else { throw VoiceAudioError.noSound }
            try Task.checkCancellation()
            if !isVideo, knownAudio == nil {
                // Un audio de tipo poco común: se normaliza para que el MIME y la extensión sean fiables.
                let clip = try await VoiceAudioIO.decode(file, maxSampleRate: 48_000)
                let normalized = folder.appending(path: "\(id).m4a")
                try await VoiceAudioIO.encodeM4A(clip, to: normalized, bitRate: 128_000)
                try? manager.removeItem(at: file)
                file = normalized
                mime = "audio/mp4"
            }
            let note = VoiceNote(
                id: id,
                name: VoiceFormat.importedName(fileName: source.lastPathComponent),
                durationMs: (seconds * 1000).rounded(),
                sourcesLabel: "Archivo importado",
                createdAt: .now,
                mimeType: mime,
                fileSize: VoiceAudioIO.fileSize(file)
            )
            return Prepared(note: note, file: file)
        } catch {
            try? manager.removeItem(at: copy)
            if file != copy { try? manager.removeItem(at: file) }
            throw error
        }
    }

    /// Sonido de un video (o un WebM que el sistema clasifica como video) a M4A.
    private static func extractAudio(from url: URL, to output: URL) async throws -> URL {
        let asset = AVURLAsset(url: url)
        guard try await !asset.loadTracks(withMediaType: .audio).isEmpty,
              let session = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetAppleM4A) else {
            throw VoiceAudioError.noSound
        }
        try? FileManager.default.removeItem(at: output)
        do {
            try await session.export(to: output, as: .m4a)
        } catch {
            throw VoiceAudioError.unreadable
        }
        return output
    }
}

/// Un audio o video que llega de otra app (arrastrar en iPad, Fotos): el
/// sistema lo entrega en una ubicación temporal, así que se copia a una propia
/// antes de importarlo (y esa copia se borra al terminar).
nonisolated struct ImportedMediaFile: Transferable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .audio) { received in
            ImportedMediaFile(url: try copy(received.file))
        }
        FileRepresentation(importedContentType: .movie) { received in
            ImportedMediaFile(url: try copy(received.file))
        }
        FileRepresentation(importedContentType: .audiovisualContent) { received in
            ImportedMediaFile(url: try copy(received.file))
        }
    }

    private static func copy(_ file: URL) throws -> URL {
        let folder = URL.temporaryDirectory.appending(path: "VoiceImport-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let target = folder.appending(path: file.lastPathComponent)
        try FileManager.default.copyItem(at: file, to: target)
        return target
    }
}

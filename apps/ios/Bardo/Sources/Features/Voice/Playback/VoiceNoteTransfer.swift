import CoreTransferable
import Foundation
import UniformTypeIdentifiers

/// Una nota de la biblioteca para Compartir, AirDrop, Archivos o arrastrar en
/// iPad. Como archivo lleva el audio con el nombre de la nota (`downloadBlob`
/// de la web); como texto, `bardo-voice:<id>` para pegarla en un documento.
nonisolated struct VoiceNoteTransfer: Transferable {
    let note: VoiceNote
    let library: VoiceLibrary
    /// Nombre para el archivo (en un documento, el que se insertó).
    var fileTitle: String? = nil

    var fileName: String {
        "\(VoiceFormat.sanitizeFileName(fileTitle ?? note.name, fallback: "Nota de voz")).\(VoiceFormat.fileExtension(forMimeType: note.mimeType))"
    }

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .audio) { item in
            guard let url = try await item.library.audioURL(for: item.note.id) else { throw CocoaError(.fileNoSuchFile) }
            return SentTransferredFile(try copyNamed(url, fileName: item.fileName))
        }
        .suggestedFileName { $0.fileName }
        ProxyRepresentation { item in
            VoiceNoteReference(id: item.note.id, name: item.note.name).clipboardText
        }
    }

    /// Copia temporal con el nombre de la nota (el archivo guardado se llama por su id).
    static func copyNamed(_ url: URL, fileName: String) throws -> URL {
        let folder = URL.temporaryDirectory.appending(path: "VoiceShare-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var name = fileName
        let ext = url.pathExtension
        if !ext.isEmpty, (name as NSString).pathExtension.lowercased() != ext.lowercased() {
            name = (name as NSString).deletingPathExtension + "." + ext
        }
        let copy = folder.appending(path: name)
        try FileManager.default.copyItem(at: url, to: copy)
        return copy
    }
}

/// Un archivo de audio suelto (la toma en «Revisar grabación», la muestra de
/// la prueba de sonido) para compartir con un nombre legible.
nonisolated struct VoiceAudioFile: Transferable {
    let url: URL
    let name: String

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .audio) { file in
            let ext = file.url.pathExtension
            let named = "\(VoiceFormat.sanitizeFileName(file.name, fallback: "Nota de voz")).\(ext)"
            return SentTransferredFile(try VoiceNoteTransfer.copyNamed(file.url, fileName: named))
        }
        .suggestedFileName { "\(VoiceFormat.sanitizeFileName($0.name, fallback: "Nota de voz")).\($0.url.pathExtension)" }
    }
}

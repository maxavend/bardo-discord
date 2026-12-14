import SwiftUI
import Observation
import UniformTypeIdentifiers
import CoreTransferable

// MARK: Subida (compartida entre la hoja y soltar archivos)

/// Convierte un archivo y crea el documento, de a uno a la vez (como
/// uploadDocument() de la web). Sin conexión, el documento queda en la cola del
/// dispositivo y se crea al volver la red.
@Observable
final class DocumentImportCenter {
    static let shared = DocumentImportCenter()

    enum Step: Equatable {
        case reading(String)
        case uploading(String)
    }

    enum Outcome: Equatable {
        case created(BardoDocument)
        /// Sin conexión: se creará solo al volver la red.
        case queued(title: String)
        case failed(String)
    }

    private(set) var step: Step?
    var isBusy: Bool { step != nil }

    static var allowedTypes: [UTType] {
        var types: [UTType] = [.plainText, .pdf]
        for identifier in ["net.daringfireball.markdown", "org.openxmlformats.wordprocessingml.document", "com.microsoft.word.doc"] {
            if let type = UTType(identifier) { types.append(type) }
        }
        for ext in ["md", "markdown", "txt", "docx", "doc"] {
            if let type = UTType(filenameExtension: ext), !types.contains(type) { types.append(type) }
        }
        return types
    }

    /// Sube un archivo elegido o soltado. `url` puede ser de acceso restringido (fileImporter).
    func importFile(at url: URL, personal: Bool, docs: DocsStore, scope: String?) async -> Outcome {
        guard !isBusy else { return .failed(ImportError.busy.message) }
        let name = url.lastPathComponent
        step = .reading(name)
        defer { step = nil }

        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        if size > DocumentImporter.maxUploadBytes { return .failed(ImportError.fileTooLarge.message) }

        let imported: ImportedFile
        do {
            imported = try await Task.detached(priority: .userInitiated) {
                let data: Data
                do {
                    data = try Data(contentsOf: url, options: .mappedIfSafe)
                } catch {
                    throw ImportError.generic
                }
                do {
                    return try DocumentImporter.convert(data: data, fileName: name)
                } catch let error as ImportError {
                    throw error
                } catch {
                    throw ImportError.generic
                }
            }.value
        } catch let error as ImportError {
            return .failed(error.message)
        } catch {
            return .failed(ImportError.generic.message)
        }

        step = .uploading(name)
        return await create(imported, personal: personal, docs: docs, scope: scope)
    }

    /// Crea el documento con un id propio: repetir el alta no lo duplica.
    func create(_ imported: ImportedFile, personal: Bool, docs: DocsStore, scope: String?) async -> Outcome {
        let clientID = UUID().uuidString.lowercased()
        let edit = DocumentEdit(
            title: imported.title,
            markdown: imported.markdown,
            space: personal ? "personal" : nil,
            description: "",
            id: clientID
        )
        do {
            return .created(try await docs.createDocument(edit))
        } catch {
            let failure = error.asBardoError
            if failure.status == 409, let existing = failure.currentDocument { return .created(existing) }
            if failure.status == 403, failure.code == "channel_required", !personal {
                // Sin canal: queda en tus documentos personales, como un borrador nuevo.
                return await create(imported, personal: true, docs: docs, scope: scope)
            }
            if RetryPolicyHint.isRetryable(failure), let scope {
                let entry = DocsOutboxEntry(
                    id: "local-\(clientID)",
                    documentID: nil,
                    clientID: clientID,
                    title: imported.title,
                    description: "",
                    markdown: imported.markdown,
                    baseUpdatedAt: nil,
                    personal: personal,
                    savedAt: .now
                )
                if DocsOutbox.shared.upsert(entry, in: scope) { return .queued(title: imported.title) }
            }
            return .failed(failure.errorDescription ?? ImportError.generic.message)
        }
    }
}

// MARK: Hoja «Subir archivo»

/// Importar Markdown, texto, PDF o Word como documento nuevo. La biblioteca la
/// presenta en una hoja. Dueño: equipo del editor (Features/Docs/Import/).
struct DocumentImportView: View {
    let personal: Bool
    let onImported: (BardoDocument) -> Void

    @Environment(DocsStore.self) private var docs
    @Environment(ChannelSpace.self) private var space: ChannelSpace?
    @Environment(SessionStore.self) private var session: SessionStore?
    @Environment(\.dismiss) private var dismiss

    private enum Phase: Equatable {
        case idle
        case working
        case failed(String)
        case created(BardoDocument)
        case queued(String)
    }

    @State private var phase: Phase = .idle
    @State private var showsPicker = false
    @State private var confirmsAnnounce = false
    @State private var announcing = false
    @State private var announceError: String?
    @State private var work: Task<Void, Never>?

    private let center = DocumentImportCenter.shared

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 18) {
                    content
                }
                .padding(24)
                .frame(maxWidth: 560)
                .frame(maxWidth: .infinity)
            }
            .navigationTitle("Subir archivo")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(phase == .working ? "Cancelar" : "Cerrar", systemImage: "xmark", role: .cancel) {
                        work?.cancel()
                        dismiss()
                    }
                }
            }
        }
        .fileImporter(isPresented: $showsPicker, allowedContentTypes: DocumentImportCenter.allowedTypes) { result in
            switch result {
            case .success(let url): start(url)
            case .failure: phase = .failed(ImportError.generic.message)
            }
        }
        .alert("¿Compartir en #\(space?.channelName ?? "el canal")?", isPresented: $confirmsAnnounce) {
            Button("Cancelar", role: .cancel) {}
            Button("Compartir") { announce() }
        } message: {
            if case .created(let document) = phase {
                Text("Todos en el canal verán una tarjeta de «\(document.displayTitle)».")
            }
        }
        .interactiveDismissDisabled(phase == .working)
        .sensoryFeedback(trigger: phase) { _, new in
            switch new {
            case .created, .queued: .success
            case .failed: .error
            default: nil
            }
        }
    }

    @ViewBuilder
    private var content: some View {
        switch phase {
        case .idle:
            header(symbol: "doc.badge.arrow.up", title: "Sube un archivo", detail: idleDetail)
            pickButton("Elegir archivo")
        case .working:
            VStack(spacing: 14) {
                ProgressView().controlSize(.large)
                Text(workingText)
                    .font(.headline)
                    .multilineTextAlignment(.center)
                Text("Bardo lo convierte en tu dispositivo. Puede tardar un poco con archivos grandes.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
            }
            .padding(.top, 40)
            .accessibilityElement(children: .combine)
        case .failed(let message):
            header(symbol: "exclamationmark.triangle", title: "No pudimos subir el archivo", detail: message, tint: .orange)
            pickButton("Elegir otro archivo")
        case .queued(let title):
            header(symbol: "icloud.slash", title: "Se subirá cuando vuelva la conexión",
                   detail: "«\(title)» quedó guardado en este dispositivo. Lo verás en la biblioteca en cuanto Bardo vuelva a estar disponible.")
            Button("Listo") { dismiss() }
                .buttonStyle(.glassProminent)
                .controlSize(.large)
        case .created(let document):
            header(symbol: "checkmark.circle", title: document.isPersonal ? "Documento personal creado a partir del archivo" : "Documento creado a partir del archivo",
                   detail: document.isPersonal ? "Solo tú lo ves en tus documentos personales." : "¿Quieres compartirlo en #\(space?.channelName ?? "el canal")?")
            if let announceError {
                Text(announceError)
                    .font(.footnote)
                    .foregroundStyle(.red)
                    .multilineTextAlignment(.center)
            }
            VStack(spacing: 10) {
                if !document.isPersonal {
                    Button {
                        confirmsAnnounce = true
                    } label: {
                        if announcing {
                            ProgressView().frame(maxWidth: .infinity)
                        } else {
                            Label("Compartir en el canal", systemImage: "bubble.left.and.text.bubble.right").frame(maxWidth: .infinity)
                        }
                    }
                    .buttonStyle(.glassProminent)
                    .controlSize(.large)
                    .disabled(announcing)
                }
                Button {
                    onImported(document)
                } label: {
                    Text(document.isPersonal ? "Abrir documento" : "Ahora no, abrir documento").frame(maxWidth: .infinity)
                }
                .buttonStyle(.glass)
                .controlSize(.large)
            }
        }
    }

    private var idleDetail: String {
        let place = personal ? "en tus documentos personales" : "en #\(space?.channelName ?? "el canal")"
        return "Bardo convierte archivos .md, .txt, .pdf y .docx en un documento que puedes editar. Quedará \(place). Máximo 25 MB."
    }

    private var workingText: String {
        switch center.step {
        case .reading(let name): "Leyendo «\(name)»…"
        case .uploading(let name): "Subiendo «\(name)»…"
        case nil: "Preparando…"
        }
    }

    private func header(symbol: String, title: String, detail: String, tint: Color = .accentColor) -> some View {
        VStack(spacing: 12) {
            Image(systemName: symbol)
                .font(.system(size: 48))
                .foregroundStyle(tint)
                .accessibilityHidden(true)
            Text(title)
                .font(.title3.weight(.semibold))
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
            Text(detail)
                .font(.body)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
        .padding(.top, 24)
    }

    private func pickButton(_ title: String) -> some View {
        Button {
            showsPicker = true
        } label: {
            Label(title, systemImage: "folder").frame(maxWidth: .infinity)
        }
        .buttonStyle(.glassProminent)
        .controlSize(.large)
        .disabled(center.isBusy)
    }

    private var scope: String? {
        space.map { DocsOutbox.scope(userID: session?.user?.id, channel: $0.channel) }
    }

    private func start(_ url: URL) {
        if center.isBusy {
            phase = .failed(ImportError.busy.message)
            return
        }
        phase = .working
        work = Task {
            let outcome = await center.importFile(at: url, personal: personal, docs: docs, scope: scope)
            guard !Task.isCancelled else { return }
            switch outcome {
            case .created(let document): phase = .created(document)
            case .queued(let title): phase = .queued(title)
            case .failed(let message): phase = .failed(message)
            }
        }
    }

    private func announce() {
        guard case .created(let document) = phase, let api = space?.connection as (any DocsImportAPI)? else { return }
        announcing = true
        announceError = nil
        Task {
            defer { announcing = false }
            do {
                try await api.announceDocument(id: document.id)
                onImported(document)
            } catch {
                let failure = error.asBardoError
                announceError = failure.status == 403 && failure.code == "publish_failed"
                    ? "Bardo no tiene permiso para escribir en este canal. Pide a quien administra el servidor que le permita enviar mensajes aquí."
                    : (failure.errorDescription ?? "No se pudo compartir el documento en el canal. Inténtalo de nuevo.")
            }
        }
    }
}

// MARK: Soltar archivos

/// Un archivo soltado sobre la biblioteca (desde Archivos, Mail, otra app en Split View…).
struct DroppedImportFile: Transferable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .item) { received in
            let folder = FileManager.default.temporaryDirectory.appending(path: "BardoDrops-\(UUID().uuidString)", directoryHint: .isDirectory)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let copy = folder.appending(path: received.file.lastPathComponent)
            try FileManager.default.copyItem(at: received.file, to: copy)
            return DroppedImportFile(url: copy)
        }
    }
}

extension View {
    /// Soltar un .md, .txt, .pdf o .docx crea un documento (como arrastrar a la web).
    func documentImportDropDestination(personal: Bool, onImported: @escaping (BardoDocument) -> Void) -> some View {
        modifier(DocumentImportDrop(personal: personal, onImported: onImported))
    }
}

private struct DocumentImportDrop: ViewModifier {
    let personal: Bool
    let onImported: (BardoDocument) -> Void

    @Environment(DocsStore.self) private var docs
    @Environment(ChannelSpace.self) private var space: ChannelSpace?
    @Environment(SessionStore.self) private var session: SessionStore?
    @State private var targeted = false
    @State private var message: String?

    private let center = DocumentImportCenter.shared

    func body(content: Content) -> some View {
        content
            .overlay {
                if targeted {
                    RoundedRectangle(cornerRadius: 20)
                        .strokeBorder(.tint, style: StrokeStyle(lineWidth: 2, dash: [8, 6]))
                        .background(Color.accentColor.opacity(0.06), in: .rect(cornerRadius: 20))
                        .overlay {
                            Label("Suelta para crear un documento", systemImage: "doc.badge.arrow.up")
                                .font(.headline)
                                .padding(12)
                                .glassEffect(.regular, in: .capsule)
                        }
                        .padding(8)
                        .allowsHitTesting(false)
                }
            }
            .overlay(alignment: .bottom) {
                if let step = center.step {
                    HStack(spacing: 8) {
                        ProgressView()
                        Text(stepText(step)).font(.subheadline)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .glassEffect(.regular, in: .capsule)
                    .padding(.bottom, 12)
                    .accessibilityElement(children: .combine)
                }
            }
            .dropDestination(for: DroppedImportFile.self) { items, _ in
                guard let item = items.first else { return false }
                Task { await run(item.url) }
                return true
            } isTargeted: { targeted = $0 }
            .alert("Subir archivo", isPresented: Binding(get: { message != nil }, set: { if !$0 { message = nil } })) {
                Button("Aceptar", role: .cancel) {}
            } message: {
                Text(message ?? "")
            }
    }

    private func stepText(_ step: DocumentImportCenter.Step) -> String {
        switch step {
        case .reading(let name): "Leyendo «\(name)»…"
        case .uploading(let name): "Subiendo «\(name)»…"
        }
    }

    private func run(_ url: URL) async {
        let scope = space.map { DocsOutbox.scope(userID: session?.user?.id, channel: $0.channel) }
        let outcome = await center.importFile(at: url, personal: personal, docs: docs, scope: scope)
        try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
        switch outcome {
        case .created(let document):
            onImported(document)
        case .queued(let title):
            message = "Sin conexión. «\(title)» quedó guardado en este dispositivo y se subirá cuando vuelva la conexión."
        case .failed(let text):
            message = text
        }
    }
}

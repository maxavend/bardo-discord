import Foundation
import Observation
import SwiftUI
import QuickLook

/// PDF y Word subidos desde Discord que Bardo todavía no convirtió
/// (`importStatus == "pending"`). Como la web (production-bridge.js), la app
/// descarga el original, lo convierte en el dispositivo y guarda el Markdown
/// con /normalize, de a uno. Los archivos que no se pueden leer quedan
/// marcados en este dispositivo para mostrar el error en vez de «Procesando
/// archivo…» para siempre.
@Observable
final class PendingImports {
    static let shared = PendingImports()

    /// Un archivo que no se pudo convertir. `interrupted` marca una conversión en
    /// curso: si la app se cierra a mitad, la próxima apertura lo sabe.
    struct Failure: Codable, Equatable, Sendable {
        var code: ImportError.Code
        var message: String
        var attempts: Int = 0
        var at: Date = .now
    }

    /// Tras dos cortes seguidos el archivo se da por fallido (no bloquea cada apertura).
    static let maxInterrupted = 2

    private(set) var failuresByScope: [String: [String: Failure]] = [:]
    private(set) var converting: Set<String> = []
    @ObservationIgnored private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    static func isFinal(_ failure: Failure?) -> Bool {
        guard let failure else { return false }
        return failure.code != .interrupted || failure.attempts >= maxInterrupted
    }

    /// El error que se muestra, si el archivo ya se dio por fallido.
    func failure(for id: String, scope: String) -> Failure? {
        let failure = failures(scope)[id]
        return Self.isFinal(failure) ? failure : nil
    }

    func isConverting(_ id: String) -> Bool { converting.contains(id) }

    // MARK: Convertir

    /// Convierte en serie los pendientes de la lista. Los errores de red no
    /// cuentan como fallo: se reintenta en la próxima apertura.
    func normalize(_ documents: [BardoDocument], scope: String, api: any DocsImportAPI, docs: DocsStore) async {
        let pending = documents.filter {
            // Solo quien puede escribir guarda la conversión (403 «read_only» si no).
            $0.importStatus == "pending" && $0.canEdit && $0.archived != true && !converting.contains($0.id)
                && !Self.isFinal(failures(scope)[$0.id])
        }
        guard !pending.isEmpty else { return }
        pending.forEach { converting.insert($0.id) }
        defer { pending.forEach { converting.remove($0.id) } }
        var changed = false
        for document in pending {
            markStarted(document.id, scope: scope)
            do {
                let source: Data
                do {
                    source = try await api.importSource(id: document.id)
                } catch {
                    if error.asBardoError.status == 404 { throw ImportError.sourceMissing }
                    throw error
                }
                let title = document.displayTitle
                let markdown = try await Task.detached(priority: .utility) {
                    do {
                        return try DocumentImporter.convertSource(source, title: title)
                    } catch let error as ImportError {
                        throw error
                    } catch {
                        throw ImportError.generic
                    }
                }.value
                _ = try await api.normalizeImport(id: document.id, markdown: markdown)
                clear(document.id, scope: scope)
                changed = true
            } catch let error as ImportError {
                record(Failure(code: error.code, message: error.message, attempts: 0), for: document.id, scope: scope)
            } catch {
                let failure = error.asBardoError
                if failure.status == 413 || failure.status == 400 {
                    // El servidor rechazó el contenido: no se arregla reintentando.
                    record(Failure(code: .tooLarge, message: failure.errorDescription ?? ImportError.contentTooLarge.message),
                           for: document.id, scope: scope)
                } else {
                    clearInterrupted(document.id, scope: scope)
                    // Sin red, 429 o servidor caído: se para la cola (no sumar más 429)
                    // y se reintenta en la próxima apertura o al volver la conexión.
                    if RetryPolicyHint.isRetryable(failure) { break }
                }
            }
        }
        if changed { await docs.reload() }
    }

    // MARK: Quitar un archivo fallido

    enum DiscardResult: Equatable {
        case removed
        /// Se archivó, pero no hay permiso para eliminarlo definitivamente.
        case archivedOnly
    }

    /// Archiva y elimina definitivamente una importación que no se pudo leer.
    func discard(_ id: String, scope: String, api: any DocsImportAPI, docs: DocsStore) async throws -> DiscardResult {
        let deleted = try await api.discardFailedImport(id: id)
        clear(id, scope: scope)
        await docs.reload()
        return deleted ? .removed : .archivedOnly
    }

    // MARK: Registro en el dispositivo

    private func key(_ scope: String) -> String { "bardo.docs.importFailures.\(scope)" }

    private func failures(_ scope: String) -> [String: Failure] {
        if let cached = failuresByScope[scope] { return cached }
        let stored = defaults.data(forKey: key(scope))
            .flatMap { try? JSONDecoder().decode([String: Failure].self, from: $0) } ?? [:]
        failuresByScope[scope] = stored
        return stored
    }

    private func write(_ failures: [String: Failure], scope: String) {
        failuresByScope[scope] = failures
        if let data = try? JSONEncoder().encode(failures) { defaults.set(data, forKey: key(scope)) }
    }

    func markStarted(_ id: String, scope: String) {
        var all = failures(scope)
        let attempts = (all[id]?.code == .interrupted ? all[id]?.attempts ?? 0 : 0) + 1
        all[id] = Failure(code: .interrupted, message: ImportError.interrupted.message, attempts: attempts)
        write(all, scope: scope)
    }

    func record(_ failure: Failure, for id: String, scope: String) {
        var all = failures(scope)
        all[id] = failure
        write(all, scope: scope)
    }

    func clearInterrupted(_ id: String, scope: String) {
        var all = failures(scope)
        guard all[id]?.code == .interrupted else { return }
        all[id] = nil
        write(all, scope: scope)
    }

    func clear(_ id: String, scope: String) {
        var all = failures(scope)
        guard all[id] != nil else { return }
        all[id] = nil
        write(all, scope: scope)
    }
}

// MARK: Disparador

extension View {
    /// Convierte en segundo plano las importaciones pendientes del canal (al
    /// abrirlo, al cambiar la lista y al volver la conexión). Lo usan Inicio,
    /// la biblioteca y el lector.
    /// `including`: un documento que puede no estar en la lista reciente (el
    /// lector de un archivo abierto desde un enlace).
    func normalizesPendingImports(including document: BardoDocument? = nil) -> some View {
        modifier(PendingImportsTrigger(extra: document))
    }
}

private struct PendingImportsTrigger: ViewModifier {
    var extra: BardoDocument? = nil

    @Environment(DocsStore.self) private var docs
    @Environment(ChannelSpace.self) private var space
    @Environment(SessionStore.self) private var session: SessionStore?
    @Environment(Connectivity.self) private var connectivity: Connectivity?

    func body(content: Content) -> some View {
        content
            .task(id: TriggerKey(pending: pendingIDs, online: connectivity?.isOnline ?? true)) {
                await run()
            }
    }

    private struct TriggerKey: Equatable {
        let pending: [String]
        let online: Bool
    }

    private var candidates: [BardoDocument] {
        var list = docs.documents.value ?? []
        if let extra, !list.contains(where: { $0.id == extra.id }) { list.append(extra) }
        return list
    }

    private var pendingIDs: [String] {
        candidates.filter { $0.importStatus == "pending" }.map(\.id)
    }

    private func run() async {
        guard connectivity?.isOnline != false, !pendingIDs.isEmpty,
              let api = space.connection as (any DocsImportAPI)? else { return }
        let scope = DocsOutbox.scope(userID: session?.user?.id, channel: space.channel)
        await PendingImports.shared.normalize(candidates, scope: scope, api: api, docs: docs)
    }
}

// MARK: Estado en el lector

/// Lo que muestra el lector de un documento importado que aún no está listo:
/// «Procesando archivo…» o, si no se pudo leer, el error con «Descargar
/// original» y «Eliminar» (como ImportFailedState de la web).
struct DocumentImportStatusView: View {
    let document: BardoDocument
    /// Se llama cuando el documento se eliminó (el lector vuelve atrás).
    var onRemoved: () -> Void = {}

    @Environment(DocsStore.self) private var docs
    @Environment(ChannelSpace.self) private var space
    @Environment(SessionStore.self) private var session: SessionStore?

    var body: some View {
        let imports = PendingImports.shared
        if document.importStatus == "pending" {
            if let failure = imports.failure(for: document.id, scope: scope) {
                ImportFailedView(document: document, message: failure.message, onRemoved: onRemoved)
            } else {
                HStack(spacing: 10) {
                    ProgressView()
                    Text("Procesando archivo…")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(12)
                .background(.fill.quaternary, in: .rect(cornerRadius: 14))
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.updatesFrequently)
                .normalizesPendingImports()
            }
        }
    }

    private var scope: String { DocsOutbox.scope(userID: session?.user?.id, channel: space.channel) }
}

struct ImportFailedView: View {
    let document: BardoDocument
    let message: String
    let onRemoved: () -> Void

    @Environment(DocsStore.self) private var docs
    @Environment(ChannelSpace.self) private var space
    @Environment(SessionStore.self) private var session: SessionStore?
    @State private var downloading = false
    @State private var previewURL: URL?
    @State private var confirmsRemoval = false
    @State private var removing = false
    @State private var errorMessage: String?

    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: "doc.badge.exclamationmark")
                .font(.system(size: 44))
                .foregroundStyle(.orange)
                .accessibilityHidden(true)
            Text("No pudimos leer este archivo")
                .font(.title3.weight(.semibold))
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
            Text(message.isEmpty ? "El archivo puede estar dañado, protegido con contraseña o ser un escaneo sin texto." : message)
                .font(.body)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            if let errorMessage {
                Text(errorMessage)
                    .font(.footnote)
                    .foregroundStyle(.red)
                    .multilineTextAlignment(.center)
            }
            ViewThatFits {
                HStack(spacing: 12) { buttons }
                VStack(spacing: 10) { buttons }
            }
        }
        .padding(24)
        .frame(maxWidth: 520)
        .frame(maxWidth: .infinity)
        .quickLookPreview($previewURL)
        .confirmationDialog("¿Eliminar este archivo?", isPresented: $confirmsRemoval, titleVisibility: .visible) {
            Button("Eliminar", role: .destructive) { remove() }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text("Se quitará «\(document.displayTitle)» de Bardo. No se puede deshacer.")
        }
        .sensoryFeedback(.error, trigger: errorMessage)
    }

    @ViewBuilder
    private var buttons: some View {
        Button {
            download()
        } label: {
            if downloading {
                ProgressView().frame(maxWidth: .infinity)
            } else {
                Label("Descargar original", systemImage: "arrow.down.circle").frame(maxWidth: .infinity)
            }
        }
        .buttonStyle(.glass)
        .controlSize(.large)
        .disabled(downloading)
        Button(role: .destructive) {
            confirmsRemoval = true
        } label: {
            if removing {
                ProgressView().frame(maxWidth: .infinity)
            } else {
                Label("Eliminar", systemImage: "trash").frame(maxWidth: .infinity)
            }
        }
        .buttonStyle(.glass)
        .controlSize(.large)
        .disabled(removing || !document.canEdit)
    }

    private var scope: String { DocsOutbox.scope(userID: session?.user?.id, channel: space.channel) }

    private func download() {
        guard let api = space.connection as (any DocsImportAPI)? else { return }
        downloading = true
        errorMessage = nil
        Task {
            defer { downloading = false }
            do {
                let data = try await api.importSource(id: document.id)
                let name = document.sourceName?.isEmpty == false ? document.sourceName! : "\(document.displayTitle).\(data.starts(with: Array("%PDF".utf8)) ? "pdf" : "docx")"
                let safeName = name.replacingOccurrences(of: "/", with: "-")
                let folder = FileManager.default.temporaryDirectory.appending(path: "BardoImports", directoryHint: .isDirectory)
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                let url = folder.appending(path: safeName)
                try data.write(to: url, options: [.atomic, .completeFileProtection])
                previewURL = url
            } catch {
                let failure = error.asBardoError
                errorMessage = failure.status == 404 ? ImportError.sourceMissing.message : (failure.errorDescription ?? ImportError.generic.message)
            }
        }
    }

    private func remove() {
        guard let api = space.connection as (any DocsImportAPI)? else { return }
        removing = true
        errorMessage = nil
        Task {
            defer { removing = false }
            do {
                let result = try await PendingImports.shared.discard(document.id, scope: scope, api: api, docs: docs)
                switch result {
                case .removed:
                    onRemoved()
                case .archivedOnly:
                    errorMessage = "Lo archivamos, pero solo quien subió el archivo o quien modera el canal puede eliminarlo definitivamente."
                }
            } catch {
                errorMessage = error.asBardoError.errorDescription
            }
        }
    }
}

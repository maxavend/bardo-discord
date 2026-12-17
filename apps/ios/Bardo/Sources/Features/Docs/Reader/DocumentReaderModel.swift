import Foundation
import Observation

/// Estado del lector de un documento: carga el cuerpo, marca tareas sin abrir
/// el editor y las guarda como la web (production-docs-sync.js): PATCH con
/// `baseUpdatedAt`; ante un 409 reaplica solo las tareas `{index, done}` sobre
/// la versión del servidor (hasta 2 veces) y nunca crea copias en conflicto.
@Observable
final class DocumentReaderModel {
    enum ChecklistState: Equatable {
        case idle
        /// Hay tareas marcadas que aún no se envían.
        case pending
        case saving
        /// Sin conexión o Bardo ocupado: se reintenta al volver la red.
        case waiting(String)
        case failed(String)
        /// Ya no se puede guardar aquí (403 o 404): se ofrece guardar una copia personal.
        case accessLost(String)
    }

    let documentID: String
    private(set) var loaded: BardoDocument?
    private(set) var content: MarkdownDocument?
    private(set) var failure: BardoError?
    private(set) var checklist: ChecklistState = .idle
    /// Cambia cada vez que llega contenido nuevo (para volver a la posición).
    private(set) var contentVersion = 0

    @ObservationIgnored private let docs: DocsStore
    @ObservationIgnored private var pendingOps: [DocsChecklist.Op] = []
    @ObservationIgnored private var rebaseAttempts = 0
    @ObservationIgnored private var debounce: Task<Void, Never>?
    @ObservationIgnored private var isSaving = false

    static let maxRebases = 2
    static let conflictMessage = "Otra persona cambió este documento al mismo tiempo y no pudimos guardar lo que marcaste. Revisa la lista y vuelve a marcarlo."

    init(documentID: String, docs: DocsStore) {
        self.documentID = documentID
        self.docs = docs
    }

    var hasUnsavedTasks: Bool { !pendingOps.isEmpty || isSaving }

    // MARK: Carga

    func load() async {
        failure = nil
        do {
            let document = try await docs.document(id: documentID)
            if !pendingOps.isEmpty, let rebased = DocsChecklist.apply(pendingOps, to: document.markdown ?? "") {
                // Lo marcado y aún no enviado se conserva sobre la versión nueva.
                var local = document
                local.markdown = rebased
                show(local)
            } else {
                show(document)
            }
        } catch {
            // Al salir del lector la tarea se cancela: eso no es un error que mostrar.
            guard !Task.isCancelled else { return }
            let failure = error.asBardoError
            self.failure = failure
            if failure.status == 403 || failure.status == 404 {
                // Perdió el acceso (o lo eliminaron) mientras se leía: no se sigue
                // mostrando lo de antes. Lo marcado sin guardar se ofrece como copia.
                if pendingOps.isEmpty && !isSaving {
                    loaded = nil
                    content = nil
                } else {
                    checklist = .accessLost(failure.status == 404
                        ? "Este documento ya no existe. Puedes guardar lo que marcaste como documento personal."
                        : "Ya no puedes guardar cambios en este documento. Puedes guardar lo que marcaste como documento personal.")
                }
            }
        }
    }

    /// Versión que devolvió el editor al terminar.
    func adopt(_ document: BardoDocument) {
        pendingOps = []
        checklist = .idle
        show(document)
    }

    /// Otra parte de la app cambió este documento (archivar, restaurar, el
    /// enlace, llevarlo al canal…): el lector toma ese estado. Con tareas sin
    /// guardar se conserva el contenido y su versión base: si el servidor ya
    /// tiene otra, el guardado da 409 y las tareas se reaplican sobre ella.
    func absorb(_ latest: BardoDocument) {
        guard let current = loaded, latest.id == current.id else { return }
        let sameState = latest.updatedAt == current.updatedAt
            && latest.space == current.space && latest.role == current.role
            && latest.linkAccess == current.linkAccess && latest.archived == current.archived
            && latest.title == current.title && latest.description == current.description
        guard !sameState else { return }
        if pendingOps.isEmpty && !isSaving, let markdown = latest.markdown, !markdown.isEmpty {
            show(latest)
            return
        }
        var merged = latest
        merged.markdown = current.markdown
        merged = merged.replacing(updatedAt: current.updatedAt)
        if merged.markdown == current.markdown && latest.title == current.title {
            loaded = merged
        } else {
            show(merged)
        }
    }

    private func show(_ document: BardoDocument) {
        loaded = document
        content = MarkdownDocument(markdown: document.markdown ?? "", title: document.displayTitle)
        contentVersion += 1
    }

    // MARK: Tareas

    /// Se pueden marcar: con permiso de edición y sin importación pendiente.
    var canToggleTasks: Bool {
        guard let loaded else { return false }
        return loaded.canEdit && !loaded.isImportBlocked && docs.importFailure(for: loaded.id) == nil
    }

    func toggleTask(_ index: Int, done: Bool) {
        guard canToggleTasks, let document = loaded,
              let changed = DocsChecklist.apply([DocsChecklist.Op(index: index, done: done)], to: document.markdown ?? "") else { return }
        if pendingOps.isEmpty && !isSaving { rebaseAttempts = 0 }
        pendingOps.append(DocsChecklist.Op(index: index, done: done))
        var updated = document
        updated.markdown = changed
        loaded = updated
        content = MarkdownDocument(markdown: changed, title: updated.displayTitle)
        if !isSaving { checklist = .pending }
        scheduleSave()
    }

    private func scheduleSave() {
        // Un guardado en curso vuelve a mirar la cola al terminar.
        guard !isSaving else { return }
        debounce?.cancel()
        debounce = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(600))
            guard !Task.isCancelled else { return }
            await self?.save()
        }
    }

    /// Envía lo marcado. Devuelve true si no queda nada sin guardar.
    @discardableResult
    func flush() async -> Bool {
        if pendingOps.isEmpty && !isSaving { return true }
        if !isSaving { debounce?.cancel() }
        while isSaving {
            // Una tarea cancelada no espera (sin esto el bucle no soltaría el hilo principal).
            do { try await Task.sleep(for: .milliseconds(100)) } catch { return false }
        }
        if !pendingOps.isEmpty { await save() }
        return pendingOps.isEmpty && !isSaving
    }

    /// Reintenta después de quedar sin conexión (lo llama el lector al volver la red).
    func retryIfWaiting() {
        if case .waiting = checklist { Task { await flush() } }
    }

    private func save() async {
        guard !isSaving, !pendingOps.isEmpty, let document = loaded, let markdown = document.markdown else { return }
        isSaving = true
        checklist = .saving
        let sent = pendingOps.count
        do {
            let saved = try await docs.updateDocument(
                id: document.id,
                DocumentEdit(title: document.displayTitle, markdown: markdown, baseUpdatedAt: document.updatedAt)
            )
            pendingOps.removeFirst(min(sent, pendingOps.count))
            isSaving = false
            if pendingOps.isEmpty {
                rebaseAttempts = 0
                checklist = .idle
                show(saved)
            } else {
                // Se marcó algo más mientras se enviaba: va sobre la versión nueva.
                var next = saved
                next.markdown = DocsChecklist.apply(pendingOps, to: saved.markdown ?? "") ?? saved.markdown
                show(next)
                await save()
            }
        } catch {
            isSaving = false
            await handleSaveFailure(error.asBardoError, document: document)
        }
    }

    private func handleSaveFailure(_ failure: BardoError, document: BardoDocument) async {
        switch (failure.status, failure.code) {
        case (409?, "conflict"?):
            rebaseAttempts += 1
            var server = failure.currentDocument
            if server == nil { server = try? await docs.document(id: document.id) }
            guard let server else {
                pendingOps = []
                checklist = .failed(Self.conflictMessage)
                return
            }
            docs.upsert(server)
            guard rebaseAttempts <= Self.maxRebases,
                  let rebased = DocsChecklist.apply(pendingOps, to: server.markdown ?? "") else {
                pendingOps = []
                checklist = .failed(Self.conflictMessage)
                show(server)
                return
            }
            var next = server
            next.markdown = rebased
            show(next)
            await save()
        case (409?, "import_pending"?):
            pendingOps = []
            if let current = failure.currentDocument { show(current) }
            checklist = .failed(failure.message ?? "Bardo todavía está importando este archivo. Espera unos segundos e inténtalo de nuevo.")
        case (403?, _):
            checklist = .accessLost("Ya no puedes guardar cambios en este documento. Puedes guardar lo que marcaste como documento personal.")
        case (404?, _):
            checklist = .accessLost("Este documento ya no existe. Puedes guardar lo que marcaste como documento personal.")
        case (413?, _), (400?, _), (422?, _):
            pendingOps = []
            checklist = .failed(DocsErrorCopy.userFacing(failure, fallback: "No se pudo guardar lo que marcaste. Inténtalo de nuevo."))
        default:
            // Sin conexión, 429 o 5xx (ya reintentados): queda pendiente.
            checklist = .waiting(DocsErrorCopy.userFacing(failure, fallback: DocsErrorCopy.network))
        }
    }

    /// Guarda la versión local como documento personal (como `recreateAsNew` de
    /// la web, pero preguntando): nada de lo marcado se pierde.
    func saveAsPersonalCopy() async -> BardoDocument? {
        guard let document = loaded else { return nil }
        let title = document.displayTitle
        do {
            let created = try await docs.create(
                DocumentEdit(
                    title: title,
                    markdown: DocsText.payloadMarkdown(title: title, body: DocsText.body(of: document.markdown ?? "", title: title)),
                    space: "personal",
                    description: document.description ?? "",
                    id: UUID().uuidString.lowercased()
                ),
                offerSharing: false
            )
            pendingOps = []
            checklist = .idle
            docs.showToast("Guardamos tus cambios en un documento personal.", style: .warning)
            return created
        } catch {
            docs.showToast(DocsErrorCopy.userFacing(error.asBardoError, fallback: "No se pudo guardar la copia. Inténtalo de nuevo."), style: .error)
            return nil
        }
    }

    func dismissChecklistMessage() {
        if case .failed = checklist { checklist = .idle }
    }
}

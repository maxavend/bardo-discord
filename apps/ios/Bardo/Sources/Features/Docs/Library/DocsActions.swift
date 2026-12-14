import SwiftUI
import QuickLook
import UniformTypeIdentifiers

/// Acciones sobre un documento, las mismas del menú «Más acciones» de la web
/// (App.jsx, `DocActionMenu` y `docAction`). La biblioteca y el lector tienen
/// cada uno su `DocsActionCenter`; los diálogos, hojas y la vista previa de
/// descargas se presentan con `.docsActions(_:)`.
enum DocsAction {
    case open
    case edit
    case duplicate
    case copyText
    case textPreview
    case publish
    case personalShare
    case moveToChannel
    case export(DocsExportFormat)
    case archive
    case restore
    case permanentDelete
    case removeFailedImport
}

/// Confirmaciones (AlertDialog de la web).
enum DocsConfirmation: Identifiable {
    case archive(BardoDocument)
    case permanentDelete(BardoDocument)
    case removeFailedImport(BardoDocument)
    case publish(BardoDocument)
    case moveToChannel(BardoDocument)

    var id: String {
        switch self {
        case .archive(let d): "archive-\(d.id)"
        case .permanentDelete(let d): "delete-\(d.id)"
        case .removeFailedImport(let d): "remove-\(d.id)"
        case .publish(let d): "publish-\(d.id)"
        case .moveToChannel(let d): "move-\(d.id)"
        }
    }

    var document: BardoDocument {
        switch self {
        case .archive(let d), .permanentDelete(let d), .removeFailedImport(let d), .publish(let d), .moveToChannel(let d): d
        }
    }
}

@Observable
final class DocsActionCenter {
    var confirmation: DocsConfirmation?
    var personalShare: BardoDocument?
    var textPreview: BardoDocument?
    /// Archivo descargado que muestra Vista Rápida (con compartir, imprimir y Archivos).
    var exportedFile: URL?
    /// «Preparando el PDF…».
    var working: String?
    /// Documento a abrir encima (una copia recién creada, o Abrir/Editar desde una fila).
    var opened: DocsRoute?
    /// El lector se cierra: su documento se archivó o eliminó.
    var closeReader = false
    /// Para la respuesta háptica de las acciones que terminan bien.
    var successCount = 0

    /// Antes de compartir o descargar se envía lo que haya sin guardar (las
    /// tareas marcadas en el lector). Devuelve false si no se pudo.
    @ObservationIgnored var settle: (() async -> Bool)?

    static let unsavedMessage = "Este documento tiene cambios que aún no se guardan. Revisa tu conexión e inténtalo de nuevo."

    func perform(_ action: DocsAction, on document: BardoDocument, docs: DocsStore, channelName: String?) {
        switch action {
        case .open:
            opened = .document(document.id)
        case .edit:
            guard document.canEdit else { return }
            opened = .edit(document.id)
        case .archive:
            confirmation = .archive(document)
        case .permanentDelete:
            confirmation = .permanentDelete(document)
        case .removeFailedImport:
            confirmation = .removeFailedImport(document)
        case .publish:
            confirmation = .publish(document)
        case .moveToChannel:
            confirmation = .moveToChannel(document)
        case .personalShare:
            personalShare = document
        case .restore:
            Task { await restore(document, docs: docs) }
        case .duplicate:
            Task { await duplicate(document, docs: docs) }
        case .copyText:
            Task { await copyText(document, docs: docs) }
        case .textPreview:
            Task {
                guard let full = await fullDocument(document, docs: docs) else { return }
                textPreview = full
            }
        case .export(let format):
            Task { await export(document, format: format, docs: docs) }
        }
    }

    // MARK: Después de confirmar

    func confirm(_ confirmation: DocsConfirmation, docs: DocsStore, channelName: String?) {
        self.confirmation = nil
        let document = confirmation.document
        Task {
            switch confirmation {
            case .archive: await archive(document, docs: docs)
            case .permanentDelete: await deletePermanently(document, docs: docs)
            case .removeFailedImport: await removeFailedImport(document, docs: docs)
            case .publish: await publish(document, docs: docs, channelName: channelName)
            case .moveToChannel: await move(document, docs: docs, channelName: channelName)
            }
        }
    }

    private func archive(_ document: BardoDocument, docs: DocsStore) async {
        do {
            let archived = try await docs.archive(document)
            docs.showToast("Documento archivado", undo: .restore(archived))
            successCount += 1
            closeReader = true
        } catch {
            docs.showToast(DocsErrorCopy.userFacing(error.asBardoError, fallback: "No se pudo archivar el documento. Inténtalo de nuevo."))
        }
    }

    func restore(_ document: BardoDocument, docs: DocsStore) async {
        do {
            try await docs.restore(document)
            docs.showToast("Documento restaurado")
            successCount += 1
        } catch {
            docs.showToast(DocsErrorCopy.userFacing(error.asBardoError, fallback: "No se pudo restaurar el documento. Inténtalo de nuevo."))
        }
    }

    private func deletePermanently(_ document: BardoDocument, docs: DocsStore) async {
        do {
            try await docs.deletePermanently(document)
            docs.showToast("Documento eliminado")
            successCount += 1
            closeReader = true
        } catch {
            docs.showToast(DocsErrorCopy.permanentDelete(error.asBardoError))
        }
    }

    /// Importación que no se pudo leer: se archiva y luego se elimina (App.jsx, `remove-failed-import`).
    private func removeFailedImport(_ document: BardoDocument, docs: DocsStore) async {
        var current = document
        if !document.isArchived {
            do {
                current = try await docs.archive(document)
            } catch {
                docs.showToast(DocsErrorCopy.userFacing(error.asBardoError, fallback: "No se pudo eliminar el documento. Inténtalo de nuevo."))
                return
            }
        }
        closeReader = true
        do {
            try await docs.deletePermanently(current)
            docs.showToast("Documento eliminado")
            successCount += 1
        } catch {
            let failure = error.asBardoError
            docs.showToast(failure.status == 403
                ? "Lo archivamos, pero solo quien subió el archivo o quien modera el canal puede eliminarlo definitivamente."
                : (failure == .offline
                    ? "No pudimos conectar con Bardo. El documento quedó archivado: vuelve a intentarlo desde Archivados."
                    : DocsErrorCopy.permanentDelete(failure)))
        }
    }

    private func publish(_ document: BardoDocument, docs: DocsStore, channelName: String?) async {
        guard await settled() else {
            docs.showToast(Self.unsavedMessage)
            return
        }
        working = "Compartiendo en \(DocsFormat.channelLabel(channelName))…"
        defer { working = nil }
        do {
            try await docs.publish(document)
            docs.showToast("Documento compartido en \(DocsFormat.channelLabel(channelName))")
            successCount += 1
        } catch {
            docs.showToast(DocsErrorCopy.publish(error.asBardoError))
        }
    }

    private func move(_ document: BardoDocument, docs: DocsStore, channelName: String?) async {
        guard await settled() else {
            docs.showToast(Self.unsavedMessage)
            return
        }
        do {
            _ = try await docs.moveToChannel(document)
            docs.showToast("Ahora está en \(DocsFormat.channelLabel(channelName))")
            successCount += 1
        } catch {
            docs.showToast(DocsErrorCopy.userFacing(error.asBardoError, fallback: "No se pudo llevar el documento a este canal. Inténtalo de nuevo."))
        }
    }

    // MARK: Copiar, duplicar y descargar

    private func duplicate(_ document: BardoDocument, docs: DocsStore) async {
        guard let source = await fullDocument(document, docs: docs) else { return }
        // Una copia de algo compartido contigo es tuya: queda en tu espacio personal.
        let title = "\(source.displayTitle) (copia)"
        let edit = DocumentEdit(
            title: title,
            markdown: DocsText.retitled(source.markdown ?? "", from: source.displayTitle, to: title),
            space: source.isPersonal ? "personal" : nil,
            description: source.description ?? "",
            id: UUID().uuidString.lowercased()
        )
        do {
            let copy = try await docs.create(edit, offerSharing: false)
            docs.showToast(source.isSharedWithMe ? "Copia guardada en Personal" : "Documento duplicado")
            successCount += 1
            opened = .document(copy.id)
        } catch {
            docs.showToast(DocsErrorCopy.userFacing(error.asBardoError, fallback: "No se pudo duplicar el documento. Inténtalo de nuevo."))
        }
    }

    private func copyText(_ document: BardoDocument, docs: DocsStore) async {
        guard let full = await fullDocument(document, docs: docs) else { return }
        let text = DocsText.plainText(full)
        UIPasteboard.general.setItems([[
            UTType.plainText.identifier: text,
            "net.daringfireball.markdown": DocsText.exportMarkdown(full),
        ]])
        docs.showToast("Texto copiado")
        successCount += 1
    }

    private func export(_ document: BardoDocument, format: DocsExportFormat, docs: DocsStore) async {
        guard await settled() else {
            docs.showToast(Self.unsavedMessage)
            return
        }
        working = format == .original ? "Descargando el archivo original…" : "Preparando \(format.noun)…"
        defer { working = nil }
        do {
            let file = try await docs.export(document, format: format)
            exportedFile = try DocsExportFiles.write(file)
            successCount += 1
        } catch {
            docs.showToast(DocsErrorCopy.export(error.asBardoError, format: format))
        }
    }

    /// El documento con su Markdown (las filas son resúmenes).
    private func fullDocument(_ document: BardoDocument, docs: DocsStore) async -> BardoDocument? {
        if let markdown = document.markdown, !markdown.isEmpty { return document }
        do {
            return try await docs.document(id: document.id)
        } catch {
            let failure = error.asBardoError
            docs.showToast(failure.status == 403 || failure.status == 404
                ? "Este documento ya no está disponible."
                : "No se pudo abrir el documento. Inténtalo de nuevo.")
            return nil
        }
    }

    private func settled() async -> Bool {
        guard let settle else { return true }
        return await settle()
    }
}

/// Archivos descargados: van a una carpeta temporal propia, con el nombre del servidor.
enum DocsExportFiles {
    static func write(_ file: DocsExportFile) throws -> URL {
        let root = FileManager.default.temporaryDirectory.appending(path: "BardoExports", directoryHint: .isDirectory)
        removeOld(in: root)
        let folder = root.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let url = folder.appending(path: file.fileName, directoryHint: .notDirectory)
        try file.data.write(to: url, options: [.atomic, .completeFileProtection])
        return url
    }

    /// Las descargas de hace más de una hora ya se compartieron o guardaron:
    /// no se acumulan copias de documentos en el dispositivo.
    private static func removeOld(in root: URL) {
        let manager = FileManager.default
        guard let folders = try? manager.contentsOfDirectory(at: root, includingPropertiesForKeys: [.creationDateKey]) else { return }
        let limit = Date.now.addingTimeInterval(-3600)
        for folder in folders {
            let created = (try? folder.resourceValues(forKeys: [.creationDateKey]))?.creationDate ?? .distantPast
            if created < limit { try? manager.removeItem(at: folder) }
        }
    }
}

// MARK: Menú

/// Contenido del menú «Más acciones» (filas y lector). Mismas reglas que
/// `DocActionMenu`: en el lector no se repite lo que ya está en la barra.
struct DocsActionMenuItems: View {
    enum Context { case row, reader }

    let document: BardoDocument
    let context: Context
    let center: DocsActionCenter
    let channel: ChannelRef

    @Environment(DocsStore.self) private var docs
    @Environment(ChannelSpace.self) private var space

    var body: some View {
        let reader = context == .reader
        let blocked = document.isImportBlocked || docs.importFailure(for: document.id) != nil
        if !reader {
            Button("Abrir", systemImage: "eye") { run(.open) }
        }
        if !blocked {
            if !reader && document.canEdit && !document.isArchived {
                Button("Editar", systemImage: "pencil") { run(.edit) }
            }
            Button(document.isSharedWithMe ? "Guardar una copia personal" : "Duplicar", systemImage: "plus.square.on.square") {
                run(.duplicate)
            }
            Button("Copiar texto", systemImage: "doc.on.doc") { run(.copyText) }
            if !reader && !document.isPersonal {
                Button("Compartir en el canal", systemImage: "paperplane") { run(.publish) }
            }
            if !document.isArchived && (!reader || !document.isPersonal) {
                if document.ownsPersonal {
                    Button("Compartir…", systemImage: "link") { run(.personalShare) }
                } else {
                    DocsShareLinkButton(document: document, channel: channel, title: "Compartir enlace")
                }
            }
            if document.ownsPersonal && !document.isArchived {
                Button("Llevar a este canal", systemImage: "folder.badge.plus") { run(.moveToChannel) }
            }
            Divider()
            Menu {
                ForEach([DocsExportFormat.pdf, .docx, .md]) { format in
                    Button(format.menuTitle, systemImage: format.systemImage) { run(.export(format)) }
                }
                if document.hasSource == true {
                    Button("Descargar original", systemImage: DocsExportFormat.original.systemImage) { run(.export(.original)) }
                }
                Divider()
                Button("Ver como texto", systemImage: "text.alignleft") { run(.textPreview) }
            } label: {
                Label("Descargar", systemImage: "arrow.down.circle")
            }
        }
        if document.canManage {
            Divider()
            if document.isArchived {
                Button("Restaurar documento", systemImage: "arrow.uturn.backward") { run(.restore) }
                Button("Eliminar definitivamente", systemImage: "trash", role: .destructive) { run(.permanentDelete) }
            } else {
                Button("Archivar documento", systemImage: "archivebox") { run(.archive) }
            }
        }
    }

    private func run(_ action: DocsAction) {
        center.perform(action, on: document, docs: docs, channelName: space.channelName)
    }
}

/// «Compartir enlace»: un enlace que abre el documento directo, con el mensaje de la web.
struct DocsShareLinkButton: View {
    let document: BardoDocument
    let channel: ChannelRef
    var title: String = "Compartir enlace"
    var iconOnly = false

    var body: some View {
        let url = DocsLinks.shareURL(documentID: document.id, guildID: channel.guildId, channelID: channel.channelId)
        ShareLink(
            item: url,
            subject: Text(document.displayTitle),
            message: Text(DocsLinks.shareMessage(title: document.displayTitle)),
            preview: SharePreview(document.displayTitle, image: Image(systemName: "doc.text"))
        ) {
            if iconOnly {
                Label(title, systemImage: "link").labelStyle(.iconOnly)
            } else {
                Label(title, systemImage: "link")
            }
        }
    }
}

// MARK: Presentación

extension View {
    /// Diálogos, hojas, Vista Rápida y avisos de un `DocsActionCenter`.
    func docsActions(_ center: DocsActionCenter) -> some View {
        modifier(DocsActionsPresenter(center: center))
    }

    /// Avisos breves de Documentos (en la parte inferior, sobre el contenido).
    func docsToasts() -> some View {
        modifier(DocsToastPresenter())
    }
}

private struct DocsActionsPresenter: ViewModifier {
    @Bindable var center: DocsActionCenter
    @Environment(DocsStore.self) private var docs
    @Environment(ChannelSpace.self) private var space
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        let channel = DocsFormat.channelLabel(space.channelName)
        content
            .alert(
                alertTitle(channel: channel),
                isPresented: Binding(get: { center.confirmation != nil }, set: { if !$0 { center.confirmation = nil } }),
                presenting: center.confirmation
            ) { confirmation in
                Button("Cancelar", role: .cancel) {}
                switch confirmation {
                case .archive:
                    Button("Sí, archivar") { center.confirm(confirmation, docs: docs, channelName: space.channelName) }
                case .permanentDelete, .removeFailedImport:
                    Button("Sí, eliminar", role: .destructive) { center.confirm(confirmation, docs: docs, channelName: space.channelName) }
                case .publish:
                    Button("Compartir") { center.confirm(confirmation, docs: docs, channelName: space.channelName) }
                case .moveToChannel:
                    Button("Llevar al canal") { center.confirm(confirmation, docs: docs, channelName: space.channelName) }
                }
            } message: { confirmation in
                Text(alertMessage(confirmation, channel: channel))
            }
            .sheet(item: $center.personalShare) { document in
                DocsPersonalShareSheet(document: document, channel: space.channel)
            }
            .sheet(item: $center.textPreview) { document in
                DocsTextPreviewSheet(document: document)
            }
            .quickLookPreview($center.exportedFile)
            .navigationDestination(item: $center.opened) { route in
                route.destination
            }
            .overlay(alignment: .bottom) {
                if let working = center.working {
                    HStack(spacing: 10) {
                        ProgressView()
                        Text(working)
                            .font(.subheadline)
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                    .glassEffect(.regular, in: .capsule)
                    .padding(.bottom, 12)
                    .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
                    .accessibilityElement(children: .combine)
                    .onAppear { AccessibilityNotification.Announcement(working).post() }
                }
            }
            .animation(reduceMotion ? nil : .smooth, value: center.working)
            .sensoryFeedback(.success, trigger: center.successCount)
    }

    private func alertTitle(channel: String) -> String {
        switch center.confirmation {
        case .archive?: "¿Archivar este documento?"
        case .permanentDelete?, .removeFailedImport?: "¿Eliminar este documento?"
        case .publish?: "¿Compartir en \(channel)?"
        case .moveToChannel?: "¿Llevar a \(channel)?"
        case nil: ""
        }
    }

    private func alertMessage(_ confirmation: DocsConfirmation, channel: String) -> String {
        let title = confirmation.document.displayTitle
        switch confirmation {
        case .archive:
            return "«\(title)» dejará de aparecer en Activos para todo el canal. Podrás restaurarlo desde Archivados."
        case .permanentDelete, .removeFailedImport:
            return "«\(title)» se eliminará para todo el canal. Esta acción no se puede deshacer."
        case .publish:
            return "Todos en el canal verán una tarjeta de «\(title)»."
        case .moveToChannel(let document):
            let shared = document.linkAccessValue != .none ? " Su enlace actual ya no dará acceso a quien no esté en el canal." : ""
            return "«\(title)» dejará de ser personal: lo verá y podrá editarlo quien tenga acceso a \(channel).\(shared)"
        }
    }
}

private struct DocsToastPresenter: ViewModifier {
    @Environment(DocsStore.self) private var docs
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .overlay(alignment: .bottom) {
                if let toast = docs.toast {
                    DocsToastView(toast: toast)
                        .padding(.horizontal, 16)
                        .padding(.bottom, 12)
                        .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
                        .id(toast.id)
                        .task(id: toast.id) {
                            AccessibilityNotification.Announcement(toast.text).post()
                            try? await Task.sleep(for: .seconds(toast.undo == nil ? 4 : 7))
                            if docs.toast?.id == toast.id { docs.toast = nil }
                        }
                }
            }
            .animation(reduceMotion ? nil : .smooth, value: docs.toast)
    }
}

private struct DocsToastView: View {
    let toast: DocsToastMessage
    @Environment(DocsStore.self) private var docs

    var body: some View {
        HStack(spacing: 12) {
            Text(toast.text)
                .font(.subheadline)
                .frame(maxWidth: .infinity, alignment: .leading)
            if case .restore(let document) = toast.undo {
                Button("Deshacer") {
                    docs.toast = nil
                    Task {
                        do {
                            try await docs.restore(document)
                            docs.showToast("Documento restaurado")
                        } catch {
                            docs.showToast(DocsErrorCopy.userFacing(error.asBardoError, fallback: "No se pudo restaurar el documento. Inténtalo de nuevo."))
                        }
                    }
                }
                .font(.subheadline.weight(.semibold))
            }
            Button {
                docs.toast = nil
            } label: {
                Image(systemName: "xmark")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.secondary)
            }
            .accessibilityLabel("Cerrar aviso")
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .frame(maxWidth: 520)
        .glassEffect(.regular, in: .rect(cornerRadius: 22))
    }
}

// MARK: Hojas

/// «Compartir «T»» de un documento personal (PersonalShareDialog.jsx): el
/// cambio se aplica al elegir, como un interruptor.
struct DocsPersonalShareSheet: View {
    let channel: ChannelRef
    @State private var document: BardoDocument
    @State private var saving: DocsLinkAccess?
    @State private var error: String?
    @Environment(DocsStore.self) private var docs
    @Environment(\.dismiss) private var dismiss

    init(document: BardoDocument, channel: ChannelRef) {
        self.channel = channel
        _document = State(initialValue: document)
    }

    var body: some View {
        let current = document.linkAccessValue
        let selected = saving ?? current
        NavigationStack {
            Form {
                Section {
                    ForEach(DocsLinkAccess.allCases) { option in
                        Button {
                            choose(option)
                        } label: {
                            HStack(alignment: .firstTextBaseline, spacing: 12) {
                                Image(systemName: option.systemImage)
                                    .foregroundStyle(.secondary)
                                    .frame(width: 24)
                                    .accessibilityHidden(true)
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(option.label)
                                        .foregroundStyle(.primary)
                                    Text(saving == option ? "Guardando…" : option.explanation)
                                        .font(.footnote)
                                        .foregroundStyle(.secondary)
                                }
                                Spacer(minLength: 8)
                                if selected == option {
                                    if saving == option {
                                        ProgressView()
                                    } else {
                                        Image(systemName: "checkmark")
                                            .foregroundStyle(.tint)
                                            .fontWeight(.semibold)
                                            .accessibilityHidden(true)
                                    }
                                }
                            }
                            .contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                        .disabled(saving != nil)
                        .accessibilityAddTraits(selected == option ? .isSelected : [])
                    }
                } header: {
                    Text("Quién puede abrir el enlace")
                } footer: {
                    if let error {
                        Label(error, systemImage: "exclamationmark.triangle")
                            .foregroundStyle(.red)
                    } else {
                        Text(current == .none
                             ? "Elige quién puede abrirlo para compartir el enlace."
                             : "Quien tenga el enlace lo verá en «Compartidos contigo».")
                    }
                }

                Section {
                    DocsShareLinkButton(document: document, channel: channel)
                        .disabled(current == .none || saving != nil)
                }
            }
            .navigationTitle("Compartir «\(document.displayTitle)»")
            .navigationBarTitleDisplayMode(.inline)
            .safeAreaInset(edge: .top) {
                Text("Es un documento personal. Elige quién puede abrirlo con su enlace.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 20)
                    .padding(.top, 4)
            }
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Listo") { dismiss() }
                }
            }
            .sensoryFeedback(.selection, trigger: document.linkAccess)
        }
        .presentationDetents([.medium, .large])
    }

    private func choose(_ option: DocsLinkAccess) {
        guard option != document.linkAccessValue, saving == nil else { return }
        saving = option
        error = nil
        Task {
            defer { saving = nil }
            do {
                let updated = try await docs.setLinkAccess(document, to: option)
                var merged = updated
                if merged.markdown?.isEmpty != false { merged.markdown = document.markdown }
                document = merged
            } catch {
                self.error = DocsErrorCopy.userFacing(error.asBardoError, fallback: "No se pudo cambiar quién puede abrir el enlace. Inténtalo de nuevo.")
            }
        }
    }
}

/// «Ver como texto» (TextPreviewModal de la web).
struct DocsTextPreviewSheet: View {
    let document: BardoDocument
    @Environment(DocsStore.self) private var docs
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let text = DocsText.plainText(document)
        NavigationStack {
            ScrollView {
                Text(verbatim: text)
                    .font(.system(.callout, design: .monospaced))
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(20)
            }
            .navigationTitle("Texto del documento")
            .navigationSubtitle(document.displayTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Volver") { dismiss() }
                }
                ToolbarItem(placement: .primaryAction) {
                    Button("Copiar texto", systemImage: "doc.on.doc") {
                        UIPasteboard.general.string = text
                        docs.showToast("Texto copiado")
                        dismiss()
                    }
                }
            }
        }
    }
}

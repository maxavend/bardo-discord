import SwiftUI

/// Lector de un documento: el título y los datos de la lista se ven de
/// inmediato y el cuerpo llega al abrirlo (GET /api/docs/:id). Como la web
/// (App.jsx, `Reader` y `PersistentHeader`): avisos de archivado, compartido y
/// recién creado; tareas que se marcan sin abrir el editor; índice con la
/// sección actual; «Editar», compartir y «Más acciones».
struct DocumentReaderView: View {
    let documentID: String
    /// Abre el editor apenas carga (desde «Editar» en una fila).
    var startEditing = false
    /// Vuelve a donde se leía la última vez («Seguir leyendo»).
    var resume = false

    @Environment(ChannelSpace.self) private var space
    @Environment(DocsStore.self) private var docs
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @State private var model: DocumentReaderModel?
    @State private var actions = DocsActionCenter()
    /// El título de la barra aparece cuando el del encabezado ya pasó.
    @State private var titleHeight: CGFloat = 44
    @State private var showsBarTitle = false
    /// Mientras se edita, el editor reemplaza al lector.
    @State private var editor: DocumentEditorModel?
    @State private var openingEditor = false
    /// Bloque de primer nivel que se ve arriba (para el índice y la posición).
    @State private var visibleBlockID: Int?
    /// Línea a la que volver cuando el contenido esté dibujado.
    @State private var restoreLine: Int?
    @State private var didAutoStart = false

    /// Lo que ya trajo la lista, para no mostrar una pantalla vacía mientras carga.
    private var document: BardoDocument? { model?.loaded ?? docs.summary(id: documentID) }
    private var content: MarkdownDocument? { model?.content }

    var body: some View {
        Group {
            if let editor {
                DocumentEditorView(editor: editor) { saved in finishEditing(saved) }
            } else if let document {
                reader(document)
            } else if let failure = model?.failure {
                failureView(failure)
            } else {
                // Sin datos de la lista (enlace directo): el esqueleto del lector.
                ScrollView {
                    SkeletonDocument(paragraphs: 5, label: "Cargando documento…")
                        .frame(maxWidth: 700, alignment: .leading)
                        .padding(.horizontal, 20)
                        .padding(.top, 8)
                        .frame(maxWidth: .infinity)
                }
                .scrollDisabled(true)
                .transition(.opacity)
            }
        }
        .animation(reduceMotion ? .linear(duration: 0.15) : .smooth(duration: 0.3), value: document == nil)
        .navigationTitle(showsBarTitle && editor == nil ? (document?.displayTitle ?? "") : "")
        .navigationSubtitle(showsBarTitle && editor == nil ? (currentHeading?.text ?? "") : "")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: documentID) {
            let current = model ?? DocumentReaderModel(documentID: documentID, docs: docs)
            if model == nil {
                model = current
                actions.settle = { [weak current] in await current?.flush() ?? true }
                docs.configure(guildID: space.channel.guildId, channelID: space.channel.channelId, userID: session.user?.id)
                if resume, let entry = docs.lastOpened, entry.id == documentID { restoreLine = entry.line }
            }
            await current.load()
            if let loaded = current.loaded { docs.noteOpened(loaded, line: restoreLine) }
            autoStartEditing()
        }
        .task(id: pendingImportPoll) {
            // Mientras se importa, se vuelve a mirar cada 10 s.
            guard pendingImportPoll else { return }
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(10))
                guard !Task.isCancelled else { return }
                await model?.load()
            }
        }
        .onChange(of: docs.versions[documentID]) { _, _ in
            // Restaurar, archivar, cambiar el enlace o llevar al canal desde un menú.
            if let latest = docs.summary(id: documentID) { model?.absorb(latest) }
        }
        .onChange(of: Connectivity.shared.isOnline) { _, online in
            if online { model?.retryIfWaiting() }
        }
        .onChange(of: actions.closeReader) { _, close in
            guard close else { return }
            actions.closeReader = false
            dismiss()
        }
        .onDisappear {
            if let model, model.hasUnsavedTasks { Task { await model.flush() } }
        }
        .docsActions(actions)
        .toastHost()
        // Un archivo pendiente abierto directo (enlace, Spotlight) también se convierte.
        .normalizesPendingImports(including: document)
        // Handoff: el mismo enlace que «Compartir enlace» (la web o Bardo en otro equipo).
        .bardoHandoff(.document(documentID), title: document?.displayTitle)
    }

    private var pendingImportPoll: Bool { document?.importStatus == "pending" && editor == nil }

    private var currentHeading: MarkdownHeading? {
        guard let content, let visibleBlockID else { return nil }
        return content.heading(containing: visibleBlockID)
    }

    // MARK: Lector

    private func reader(_ document: BardoDocument) -> some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    hero(document)
                    notices(document)
                    bodyContent(document)
                }
                .loadingTransition(content == nil)
                .frame(maxWidth: 700, alignment: .leading)
                .padding(.horizontal, 20)
                .padding(.top, 8)
                .padding(.bottom, 40)
                .frame(maxWidth: .infinity)
            }
            .onScrollGeometryChange(for: CGFloat.self) { geometry in
                geometry.contentOffset.y + geometry.contentInsets.top
            } action: { _, offset in
                let visible = offset > titleHeight
                if visible != showsBarTitle { showsBarTitle = visible }
            }
            .onScrollTargetVisibilityChange(idType: String.self, threshold: 0.01) { ids in
                let visible = ids.compactMap(MarkdownDocument.blockID(fromAnchor:))
                guard let content, let top = content.blocks.first(where: { visible.contains($0.id) })?.id else { return }
                if top != visibleBlockID { visibleBlockID = top }
            }
            .task(id: visibleBlockID) {
                // La posición se guarda con calma, no en cada cuadro del desplazamiento.
                guard let visibleBlockID, let line = content?.lines[visibleBlockID] else { return }
                try? await Task.sleep(for: .milliseconds(500))
                guard !Task.isCancelled else { return }
                docs.noteReadingLine(line, for: documentID)
            }
            .onChange(of: model?.contentVersion) { _, _ in restore(with: proxy) }
            .onChange(of: restoreLine) { _, _ in restore(with: proxy) }
            .onAppear { restore(with: proxy) }
            .refreshable { await model?.load() }
            .toolbar { readerToolbar(document, proxy: proxy) }
        }
    }

    private func hero(_ document: BardoDocument) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            if let edited = DocsFormat.edited(document, now: .now, timeZone: space.timeZone) {
                Text(edited)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            Text(document.displayTitle)
                .font(.bardoDisplay(.largeTitle))
                .accessibilityAddTraits(.isHeader)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in
                    titleHeight = height + 30
                }
            if let description = DocsFormat.description(document) {
                Text(description)
                    .font(.title3)
                    .foregroundStyle(.secondary)
            }
            if document.isPersonal {
                Label(document.spaceNote, systemImage: document.isSharedWithMe ? "person.2" : "lock")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
        }
        .textSelection(.enabled)
    }

    // MARK: Avisos

    @ViewBuilder
    private func notices(_ document: BardoDocument) -> some View {
        if document.isArchived {
            DocsReaderNotice(text: "Este documento está archivado.", systemImage: "archivebox") {
                if document.canManage {
                    Button("Restaurar") { actions.perform(.restore, on: document, docs: docs, channelName: space.channelName) }
                        .buttonStyle(.bordered)
                }
            }
        }
        if document.isSharedWithMe && !document.isArchived {
            let name = document.createdByName?.isEmpty == false ? document.createdByName! : "Otra persona"
            if document.docRole == "viewer" {
                DocsReaderNotice(text: "\(name) te lo compartió para leer. Para cambiarlo, guarda una copia personal.", systemImage: "person.2") {
                    Button("Guardar una copia") { actions.perform(.duplicate, on: document, docs: docs, channelName: space.channelName) }
                        .buttonStyle(.bordered)
                }
            } else {
                DocsReaderNotice(text: "\(name) te lo compartió. Puedes editarlo; los cambios los ve quien tenga el enlace.", systemImage: "person.2") {
                    EmptyView()
                }
            }
        }
        if docs.sharePromptIDs.contains(document.id) && !document.isArchived && !document.isPersonal {
            DocsReaderNotice(text: "Documento creado. ¿Quieres compartirlo en \(DocsFormat.channelLabel(space.channelName))?", systemImage: "paperplane") {
                HStack {
                    // El aviso ya pregunta: comparte sin una segunda confirmación.
                    Button("Compartir en el canal") { actions.confirm(.publish(document), docs: docs, channelName: space.channelName) }
                        .buttonStyle(.borderedProminent)
                    Button("Ahora no") { docs.dismissSharePrompt(document.id) }
                        .buttonStyle(.bordered)
                }
            }
        }
        if document.importStatus == "pending" && docs.importFailure(for: document.id) == nil {
            HStack(spacing: 10) {
                ProgressView()
                Text("Procesando archivo…")
                    .foregroundStyle(.secondary)
            }
            .font(.subheadline)
            .accessibilityElement(children: .combine)
        }
        checklistNotice
    }

    @ViewBuilder
    private var checklistNotice: some View {
        switch model?.checklist {
        case .waiting(let message)?:
            DocsReaderNotice(text: message, systemImage: "icloud.slash") {
                Button("Reintentar") { Task { await model?.flush() } }
                    .buttonStyle(.bordered)
            }
        case .failed(let message)?:
            DocsReaderNotice(text: message, systemImage: "exclamationmark.triangle", tint: .orange) {
                Button("Entendido") { model?.dismissChecklistMessage() }
                    .buttonStyle(.bordered)
            }
        case .accessLost(let message)?:
            DocsReaderNotice(text: message, systemImage: "lock", tint: .orange) {
                Button("Guardar como documento personal") {
                    Task {
                        if let copy = await model?.saveAsPersonalCopy() { actions.opened = .document(copy.id) }
                    }
                }
                .buttonStyle(.borderedProminent)
            }
        default:
            EmptyView()
        }
    }

    // MARK: Cuerpo

    @ViewBuilder
    private func bodyContent(_ document: BardoDocument) -> some View {
        if let failed = importFailure(document) {
            DocsImportFailedView(document: document, message: failed, actions: actions)
        } else if document.importStatus == "pending" {
            EmptyView()
        } else if let content {
            if content.blocks.isEmpty {
                Text("Este documento está vacío.")
                    .foregroundStyle(.secondary)
            } else {
                MarkdownView(
                    document: content,
                    onToggleTask: model?.canToggleTasks == true ? { index, done in model?.toggleTask(index, done: done) } : nil
                )
            }
        } else if let failure = model?.failure {
            inlineFailure(failure)
        } else {
            // Esqueleto del cuerpo mientras llega el Markdown.
            SkeletonDocument(paragraphs: 5, showsTitle: false, label: "Cargando documento…")
                .transition(.opacity)
        }
    }

    private func importFailure(_ document: BardoDocument) -> String? {
        if let message = docs.importFailure(for: document.id) { return message }
        return document.importStatus == "failed" ? "" : nil
    }

    // MARK: Barra

    @ToolbarContentBuilder
    private func readerToolbar(_ document: BardoDocument, proxy: ScrollViewProxy) -> some ToolbarContent {
        let blocked = document.isImportBlocked || docs.importFailure(for: document.id) != nil
        if let headings = content?.headings, headings.count >= 3 {
            ToolbarItem(placement: .topBarTrailing) {
                outlineMenu(headings, proxy: proxy)
            }
        }
        if !blocked {
            ToolbarItem(placement: .topBarTrailing) {
                if document.isPersonal {
                    if !document.isArchived {
                        if document.ownsPersonal {
                            Button("Compartir", systemImage: "square.and.arrow.up") {
                                actions.perform(.personalShare, on: document, docs: docs, channelName: space.channelName)
                            }
                        } else {
                            DocsShareLinkButton(document: document, channel: space.channel, iconOnly: true)
                        }
                    }
                } else {
                    Button("Compartir en el canal", systemImage: "paperplane") {
                        actions.perform(.publish, on: document, docs: docs, channelName: space.channelName)
                    }
                }
            }
        }
        ToolbarItem(placement: .topBarTrailing) {
            Menu {
                DocsActionMenuItems(document: model?.loaded ?? document, context: .reader, center: actions, channel: space.channel)
            } label: {
                Label("Más acciones del documento", systemImage: "ellipsis")
            }
        }
        if !document.canEdit {
            ToolbarItem(placement: .topBarTrailing) {
                Label("Solo lectura", systemImage: "eye")
                    .labelStyle(.titleAndIcon)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .accessibilityElement(children: .combine)
            }
        }
        if let loaded = model?.loaded, loaded.isEditable && !blocked {
            ToolbarSpacer(.fixed, placement: .topBarTrailing)
            ToolbarItem(placement: .topBarTrailing) {
                // Ícono estándar de editar (como Notas o Archivos), con su nombre
                // para VoiceOver y la pulsación larga.
                Button {
                    Task { await openEditor(loaded) }
                } label: {
                    if openingEditor {
                        ProgressView()
                    } else {
                        Label("Editar", systemImage: "pencil")
                    }
                }
                .disabled(openingEditor)
                .accessibilityLabel("Editar")
                .keyboardShortcut("e", modifiers: .command)
            }
        }
    }

    /// Índice «En este documento»: como en la web, aparece con 3 títulos o más;
    /// los niveles más profundos van sangrados y la sección actual, marcada.
    private func outlineMenu(_ headings: [MarkdownHeading], proxy: ScrollViewProxy) -> some View {
        let minimum = headings.map(\.level).min() ?? 1
        let current = currentHeading?.id
        return Menu {
            Section("En este documento") {
                ForEach(headings) { heading in
                    Button {
                        if reduceMotion {
                            proxy.scrollTo(heading.anchor, anchor: .top)
                        } else {
                            withAnimation(.smooth) { proxy.scrollTo(heading.anchor, anchor: .top) }
                        }
                    } label: {
                        if heading.id == current {
                            Label(String(repeating: "\u{2003}", count: heading.level - minimum) + heading.text, systemImage: "checkmark")
                        } else {
                            Text(String(repeating: "\u{2003}", count: heading.level - minimum) + heading.text)
                        }
                    }
                    .accessibilityAddTraits(heading.id == current ? .isSelected : [])
                }
            }
        } label: {
            Label("Índice", systemImage: "list.bullet.indent")
        }
    }

    // MARK: Errores

    /// Mismos textos que la web para un enlace que ya no existe o sin acceso.
    private func failureCopy(_ error: BardoError) -> (title: String, message: String, symbol: String, retry: Bool) {
        switch error.status {
        case 404?:
            return ("Este documento ya no existe", "Puede que lo hayan eliminado o que no esté compartido en este canal.", "doc.questionmark", false)
        case 403?:
            return ("No tienes acceso a este documento", "Bardo solo te muestra lo que puedes ver en Discord. Pídele a quien te envió el enlace que te dé acceso.", "lock", false)
        case 429?:
            return ("No se pudo abrir el documento", DocsErrorCopy.userFacing(error, fallback: ""), "hourglass", true)
        default:
            return ("No se pudo abrir el documento", error == .offline ? DocsErrorCopy.network : (error.errorDescription ?? "Inténtalo de nuevo."), error == .offline ? "wifi.slash" : "exclamationmark.triangle", true)
        }
    }

    private func failureView(_ error: BardoError) -> some View {
        let copy = failureCopy(error)
        return ContentUnavailableView {
            Label(copy.title, systemImage: copy.symbol)
        } description: {
            Text(copy.message)
        } actions: {
            if copy.retry {
                Button("Reintentar") { Task { await model?.load() } }
                    .buttonStyle(.glassProminent)
            }
        }
    }

    private func inlineFailure(_ error: BardoError) -> some View {
        let copy = failureCopy(error)
        return VStack(alignment: .leading, spacing: 10) {
            Label(copy.title, systemImage: copy.symbol)
                .font(.headline)
            Text(copy.message)
                .foregroundStyle(.secondary)
            if copy.retry {
                Button("Reintentar") { Task { await model?.load() } }
                    .buttonStyle(.bordered)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // MARK: Posición

    private var currentLine: Int? {
        guard let visibleBlockID else { return nil }
        return content?.lines[visibleBlockID]
    }

    private func restore(with proxy: ScrollViewProxy) {
        guard let line = restoreLine, let content, let block = content.topLevelBlock(atOrBefore: line) else { return }
        restoreLine = nil
        // Después de dibujar el contenido nuevo.
        Task {
            await Task.yield()
            proxy.scrollTo(MarkdownDocument.anchor(block.id), anchor: .top)
        }
    }

    // MARK: Edición

    private func autoStartEditing() {
        guard startEditing, !didAutoStart, let loaded = model?.loaded, loaded.isEditable else { return }
        didAutoStart = true
        Task { await openEditor(loaded) }
    }

    private func openEditor(_ document: BardoDocument) async {
        guard let model else { return }
        openingEditor = true
        defer { openingEditor = false }
        // Lo marcado en el lector se guarda antes: el editor parte de esa versión.
        guard await model.flush() else {
            docs.showToast(DocsActionCenter.unsavedMessage, style: .warning)
            return
        }
        guard let current = model.loaded, current.isEditable else { return }
        if let currentLine { docs.rememberReadingLine(currentLine, for: current.id) }
        editor = DocumentEditorModel(document: current, docs: docs)
    }

    private func finishEditing(_ saved: BardoDocument?) {
        // El editor puede indicar dónde quedó (`rememberReadingLine`).
        restoreLine = docs.readingLine(for: documentID)
        if let saved {
            model?.adopt(saved)
        } else {
            // Cambios descartados: se vuelve a leer lo que hay en Bardo.
            Task { await model?.load() }
        }
        editor = nil
    }
}

// MARK: Piezas del lector

/// Aviso dentro del encabezado (doc-inline-notice de la web), con sus acciones.
struct DocsReaderNotice<Actions: View>: View {
    let text: String
    let systemImage: String
    var tint: Color = .secondary
    @ViewBuilder var actions: Actions

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label {
                Text(text).foregroundStyle(.primary)
            } icon: {
                Image(systemName: systemImage).foregroundStyle(tint)
            }
            .font(.subheadline)
            actions
                .controlSize(.small)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.fill.tertiary, in: .rect(cornerRadius: 12))
        .accessibilityElement(children: .contain)
    }
}

/// «No pudimos leer este archivo» (ImportFailedState de la web).
struct DocsImportFailedView: View {
    let document: BardoDocument
    let message: String
    let actions: DocsActionCenter
    @Environment(DocsStore.self) private var docs
    @Environment(ChannelSpace.self) private var space

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Label {
                VStack(alignment: .leading, spacing: 4) {
                    Text("No pudimos leer este archivo")
                        .font(.headline)
                    Text(message.isEmpty ? "El archivo puede estar dañado, protegido con contraseña o ser un escaneo sin texto." : message)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
            } icon: {
                Image(systemName: "exclamationmark.triangle")
                    .foregroundStyle(.red)
            }
            HStack {
                if document.hasSource != false {
                    Button("Descargar original", systemImage: "arrow.down.doc") {
                        actions.perform(.export(.original), on: document, docs: docs, channelName: space.channelName)
                    }
                    .buttonStyle(.bordered)
                }
                if document.canManage {
                    Button("Eliminar", systemImage: "trash", role: .destructive) {
                        actions.perform(.removeFailedImport, on: document, docs: docs, channelName: space.channelName)
                    }
                    .buttonStyle(.bordered)
                }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.fill.tertiary, in: .rect(cornerRadius: 14))
        .accessibilityElement(children: .contain)
    }
}

#if DEBUG
#Preview("Lector de documento") {
    ChannelPreview(root: false) { DocumentReaderView(documentID: PreviewData.documentID) }
}
#endif

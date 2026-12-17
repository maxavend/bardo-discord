import SwiftUI
import CoreTransferable
import UniformTypeIdentifiers

/// Editor de un documento. Se ve igual que el lector, pero cada bloque se
/// escribe donde está. Guarda solo; «Listo» espera a que todo quede guardado.
struct DocumentEditorView: View {
    @Bindable var editor: DocumentEditorModel
    /// El documento guardado, o nil si se descartó (o si era nuevo y quedó vacío).
    var onFinish: (BardoDocument?) -> Void

    @Environment(\.scenePhase) private var scenePhase
    @Environment(ChannelSpace.self) private var space: ChannelSpace?
    @Environment(SessionStore.self) private var session: SessionStore?
    @Environment(Connectivity.self) private var connectivity: Connectivity?
    @State private var finishing = false
    @State private var showsFinishFailure = false
    @State private var showsReorder = false

    var body: some View {
        EditorCanvas(editor: editor) {
            header
        }
        .navigationTitle("")
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(true)
        .toolbar { toolbar }
        .safeAreaInset(edge: .top, spacing: 0) {
            if let notice = editor.notice {
                EditorNoticeBanner(notice: notice) { editor.dismissNotice() }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 6)
                    .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .animation(.smooth(duration: 0.25), value: editor.notice)
        .alert("No se pudo guardar", isPresented: $showsFinishFailure) {
            Button("Reintentar") { finish() }
            if editor.status == .offline || isWaiting {
                Button("Salir y enviar después") {
                    // Queda en el diario del dispositivo y se envía al volver la red.
                    onFinish(editor.savedDocument)
                }
            }
            Button("Descartar cambios", role: .destructive) {
                editor.discardUnsaved()
                onFinish(nil)
            }
            Button("Seguir editando", role: .cancel) {}
        } message: {
            Text(failureMessage)
        }
        .sheet(isPresented: $showsReorder) {
            EditorReorderSheet(editor: editor)
        }
        .onAppear { attach() }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .background, .inactive: editor.saveInBackground()
            case .active: editor.retryNow()
            @unknown default: break
            }
        }
        .onChange(of: connectivity?.isOnline) { _, online in
            if online == true { editor.retryNow() }
        }
        .onDisappear {
            Task {
                await editor.save()
                editor.detach()
            }
        }
        .sensoryFeedback(.success, trigger: editor.status == .saved && finishing)
    }

    private var isWaiting: Bool {
        if case .waiting = editor.status { return true }
        return false
    }

    private func attach() {
        guard let space else { return }
        editor.attach(scope: DocsOutbox.scope(userID: session?.user?.id, channel: space.channel))
    }

    // MARK: Título y descripción

    private var header: some View {
        VStack(alignment: .leading, spacing: 6) {
            HeaderTextView(text: $editor.title, field: .title, editor: editor, focusOnAppear: editor.isNew && editor.title.isEmpty)
                .overlay(alignment: .topLeading) {
                    if editor.title.isEmpty {
                        Text("Sin título")
                            .font(.bardoDisplay(.largeTitle))
                            .foregroundStyle(.tertiary)
                            .allowsHitTesting(false)
                            .accessibilityHidden(true)
                    }
                }
            HeaderTextView(text: $editor.documentDescription, field: .description, editor: editor, focusOnAppear: false)
                .overlay(alignment: .topLeading) {
                    if editor.documentDescription.isEmpty {
                        Text("Agrega una descripción…")
                            .font(.title3)
                            .foregroundStyle(.tertiary)
                            .allowsHitTesting(false)
                            .accessibilityHidden(true)
                    }
                }
        }
        .padding(.bottom, 8)
    }

    // MARK: Barra

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .principal) {
            EditorStatusLabel(editor: editor)
        }
        .sharedBackgroundVisibility(.hidden)
        ToolbarItem(placement: .topBarTrailing) {
            Menu {
                Button("Deshacer", systemImage: "arrow.uturn.backward") { editor.undo() }
                    .disabled(!editor.canUndo)
                Button("Rehacer", systemImage: "arrow.uturn.forward") { editor.redo() }
                    .disabled(!editor.canRedo)
                Divider()
                Button("Reordenar bloques", systemImage: "arrow.up.arrow.down") {
                    editor.hideKeyboard()
                    showsReorder = true
                }
                .disabled(editor.blocks.count < 2)
            } label: {
                Label("Más opciones", systemImage: "ellipsis")
            }
        }
        ToolbarItem(placement: .confirmationAction) {
            Button("Listo", systemImage: "checkmark", role: .confirm) { finish() }
                .disabled(finishing)
                .keyboardShortcut(.return, modifiers: .command)
        }
    }

    private var failureMessage: String {
        switch editor.status {
        case .failed(let error):
            return "\(error.errorDescription ?? "") Tus cambios siguen aquí."
        case .offline:
            return "No hay conexión con Bardo. Tus cambios quedan guardados en este dispositivo y se envían solos cuando vuelva la conexión."
        case .waiting(let reason):
            return "\(reason) Tus cambios quedan guardados en este dispositivo."
        default:
            return "Tus cambios siguen aquí."
        }
    }

    private func finish() {
        finishing = true
        Task {
            let saved = await editor.finish()
            finishing = false
            if saved {
                // El lector vuelve al párrafo que se veía en el editor.
                if let id = editor.savedDocument?.id ?? editor.documentID, let line = editor.readingLine {
                    editor.docs?.rememberReadingLine(line, for: id)
                }
                onFinish(editor.savedDocument)
            } else {
                showsFinishFailure = true
            }
        }
    }
}

// MARK: Estado del guardado

private struct EditorStatusLabel: View {
    let editor: DocumentEditorModel

    var body: some View {
        let (text, symbol, tint): (String, String?, Color) = switch editor.status {
        case .saved: (editor.isNew && editor.savedDocument == nil ? "Nuevo documento" : "Guardado", nil, .secondary)
        case .unsaved: ("Sin guardar", nil, .secondary)
        case .saving: ("Guardando…", nil, .secondary)
        case .offline: ("Sin conexión · guardado en el dispositivo", "icloud.slash", .secondary)
        case .waiting: ("Reintentando…", "clock.arrow.circlepath", .secondary)
        case .failed: ("No se guardó", "exclamationmark.triangle.fill", .orange)
        }
        HStack(spacing: 4) {
            if let symbol {
                Image(systemName: symbol).foregroundStyle(tint)
            }
            Text(text)
                .lineLimit(1)
                .contentTransition(.opacity)
        }
        .font(.footnote.weight(.medium))
        .foregroundStyle(.secondary)
        .animation(.smooth, value: text)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Estado: \(text)")
        .accessibilityHint(isRetryable ? "Toca dos veces para reintentar" : "")
        .accessibilityAddTraits(isRetryable ? .isButton : [])
        .onTapGesture {
            if isRetryable { editor.retry() }
        }
    }

    private var isRetryable: Bool {
        switch editor.status {
        case .failed, .offline, .waiting: true
        default: false
        }
    }
}

/// Aviso de una vez: copia en conflicto, documento recreado, sin espacio.
private struct EditorNoticeBanner: View {
    let notice: DocumentEditorModel.Notice
    let onDismiss: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: notice.systemImage)
                .foregroundStyle(.tint)
                .accessibilityHidden(true)
            Text(notice.message)
                .font(.subheadline)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button("Cerrar aviso", systemImage: "xmark", action: onDismiss)
                .labelStyle(.iconOnly)
                .buttonStyle(.plain)
                .foregroundStyle(.secondary)
        }
        .padding(12)
        .glassEffect(.regular, in: .rect(cornerRadius: 16))
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isStaticText)
        .task(id: notice) { AccessibilityNotification.Announcement(notice.message).post() }
    }
}

// MARK: Lienzo (bloques, menú «/» y barra de formato)

/// Lo común al editor de un documento y al del contenido de un desplegable.
struct EditorCanvas<Header: View>: View {
    @Bindable var editor: DocumentEditorModel
    @ViewBuilder var header: Header

    @Environment(VoiceLibrary.self) private var voiceLibrary: VoiceLibrary?
    @Environment(\.editorVoiceRecorder) private var customVoiceRecorder
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// La grabadora del entorno o, con la biblioteca de Voz, la de Voz.
    private var voiceRecorder: EditorVoiceRecorder? {
        customVoiceRecorder ?? (voiceLibrary != nil ? .voiceNotes : nil)
    }

    @State private var restoredReadingLine = false

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    header
                    blockList
                        .scrollTargetLayout()
                    // Tocar bajo el texto sigue escribiendo al final; soltar aquí deja el bloque al final.
                    EditorEndDropZone(editor: editor)
                }
                .frame(maxWidth: 700, alignment: .leading)
                .padding(.horizontal, 20)
                .padding(.top, 8)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
            // Qué se ve arriba: al terminar, el lector vuelve ahí.
            .onScrollTargetVisibilityChange(idType: UUID.self, threshold: 0.3) { ids in
                let visible = Set(ids)
                editor.topVisibleBlockID = editor.blocks.first { visible.contains($0.id) }?.id
            }
            .onAppear { restoreReadingLine(with: proxy) }
            .onChange(of: editor.activeID) { _, id in
                guard let id, let block = editor.locate(id), let top = editor.topLevel(of: block) else { return }
                if reduceMotion {
                    proxy.scrollTo(top.id)
                } else {
                    withAnimation(.smooth) { proxy.scrollTo(top.id) }
                }
            }
        }
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 8) {
                if editor.isSlashMenuVisible {
                    EditorSlashMenu(editor: editor)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
                if editor.activeID != nil {
                    EditorFormatBar(editor: editor)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
        }
        .animation(reduceMotion ? nil : .smooth(duration: 0.25), value: editor.activeID == nil)
        .animation(reduceMotion ? nil : .smooth(duration: 0.2), value: editor.isSlashMenuVisible)
        .alert(editor.linkPrompt?.isEditing == true ? "Editar enlace" : "Agregar enlace", isPresented: linkBinding, presenting: editor.linkPrompt) { prompt in
            EditorLinkAlert(editor: editor, prompt: prompt)
        } message: { _ in
            Text("Se aceptan direcciones web (https://), correos (mailto:) y teléfonos (tel:).")
        }
        .sheet(isPresented: voicePickerBinding) {
            VoiceNotePicker { reference in
                // La transcripción va debajo como cita: quien lee en la web no
                // puede escuchar un audio que vive en este dispositivo.
                editor.insertVoiceNote(reference, at: editor.voicePickerPoint, transcript: reference.transcript)
                editor.voicePickerPoint = nil
            }
        }
        .sheet(isPresented: voiceRecorderBinding) {
            if let voiceRecorder {
                voiceRecorder.makeSheet { reference in
                    editor.insertVoiceNote(reference, at: editor.voiceRecorderPoint, transcript: reference.transcript)
                    editor.voiceRecorderPoint = nil
                }
            }
        }
        .sheet(item: $editor.editingToggle) { block in
            EditorToggleContentSheet(block: block, parent: editor)
        }
        .onAppear { connectVoice() }
        .onChange(of: voiceLibrary == nil) { _, _ in connectVoice() }
        .sensoryFeedback(.selection, trigger: editor.slashSelection)
    }

    /// Abre en el párrafo que se leía en el lector (`DocsStore.readingLine`).
    private func restoreReadingLine(with proxy: ScrollViewProxy) {
        guard !restoredReadingLine else { return }
        restoredReadingLine = true
        guard let id = editor.documentID, let line = editor.docs?.readingLine(for: id), line > 2,
              let target = editor.block(atLine: line) else { return }
        Task {
            await Task.yield()
            proxy.scrollTo(target, anchor: .top)
        }
    }

    private func connectVoice() {
        editor.canPickVoice = voiceLibrary != nil
        editor.canRecordVoice = voiceRecorder != nil
        let library = voiceLibrary
        editor.voiceNoteName = { id in library?.note(id: id)?.name }
    }

    private var linkBinding: Binding<Bool> {
        Binding(get: { editor.linkPrompt != nil }, set: { if !$0 { editor.linkPrompt = nil } })
    }

    private var voicePickerBinding: Binding<Bool> {
        Binding(get: { editor.voicePickerPoint != nil }, set: { if !$0 { editor.voicePickerPoint = nil } })
    }

    private var voiceRecorderBinding: Binding<Bool> {
        Binding(get: { editor.voiceRecorderPoint != nil && voiceRecorder != nil }, set: { if !$0 { editor.voiceRecorderPoint = nil } })
    }

    private var blockList: some View {
        let numbers = editor.orderedNumbers
        let showsPlaceholder = editor.blocks.count == 1
        return VStack(alignment: .leading, spacing: 10) {
            ForEach(editor.blocks) { block in
                EditorBlockRow(
                    block: block,
                    editor: editor,
                    number: numbers[block.id],
                    alwaysShowsPlaceholder: showsPlaceholder
                )
                .id(block.id)
            }
        }
    }
}

/// Diálogo de enlace, como InsertLinkModal de la web: Agregar o, si ya es un
/// enlace, Guardar, Abrir y Quitar enlace.
private struct EditorLinkAlert: View {
    let editor: DocumentEditorModel
    let prompt: EditorLinkPrompt
    @State private var url: String

    init(editor: DocumentEditorModel, prompt: EditorLinkPrompt) {
        self.editor = editor
        self.prompt = prompt
        _url = State(initialValue: prompt.url)
    }

    @Environment(\.openURL) private var openURL

    var body: some View {
        TextField("https://ejemplo.com", text: $url)
            .textInputAutocapitalization(.never)
            .keyboardType(.URL)
            .autocorrectionDisabled()
            .accessibilityLabel("Dirección del enlace")
        if prompt.isEditing {
            Button("Abrir") {
                if let normalized = EditorLink.normalize(url), let target = URL(string: normalized) { openURL(target) }
            }
            Button("Quitar enlace", role: .destructive) { editor.removeLink(prompt) }
        }
        Button("Cancelar", role: .cancel) {}
        Button(prompt.isEditing ? "Guardar" : "Agregar") { editor.applyLink(url, prompt: prompt) }
            .disabled(EditorLink.normalize(url) == nil)
    }
}

// MARK: Menú «/»

/// El menú «/» sobre el teclado: filtra mientras escribes; las flechas, Intro,
/// Tab y Esc funcionan con un teclado físico, como en la web.
private struct EditorSlashMenu: View {
    let editor: DocumentEditorModel
    @ScaledMetric(relativeTo: .body) private var rowHeight: CGFloat = 52

    var body: some View {
        let items = editor.slashItems
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: 2) {
                    ForEach(Array(items.enumerated()), id: \.element) { index, item in
                        Button {
                            editor.choose(item)
                        } label: {
                            HStack(spacing: 12) {
                                Image(systemName: item.systemImage)
                                    .font(.body)
                                    .frame(width: 32, height: 32)
                                    .background(.fill.tertiary, in: .rect(cornerRadius: 8))
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(item.title)
                                        .font(.body.weight(.medium))
                                    Text(item.detail)
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                                Spacer(minLength: 0)
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(index == editor.slashSelection ? Color.accentColor.opacity(0.15) : .clear,
                                        in: .rect(cornerRadius: 12))
                            .contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                        .id(item)
                        .accessibilityLabel(item.title)
                        .accessibilityHint(item.detail)
                        .accessibilityAddTraits(index == editor.slashSelection ? .isSelected : [])
                    }
                }
                .padding(6)
            }
            .frame(maxHeight: min(CGFloat(items.count) * rowHeight + 12, rowHeight * 4.5))
            .onChange(of: editor.slashSelection) { _, index in
                if items.indices.contains(index) { proxy.scrollTo(items[index]) }
            }
        }
        .glassEffect(.regular, in: .rect(cornerRadius: 20))
        .padding(.horizontal, 12)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Insertar bloque")
    }
}

// MARK: Fila de un bloque

private struct EditorBlockRow: View {
    let block: EditorBlock
    let editor: DocumentEditorModel
    let number: Int?
    let alwaysShowsPlaceholder: Bool

    @ScaledMetric(relativeTo: .body) private var indent: CGFloat = 22
    @ScaledMetric(relativeTo: .body) private var markerWidth: CGFloat = 22
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var dropTargeted = false

    var body: some View {
        content
            .overlay(alignment: .top) {
                if dropTargeted {
                    Capsule()
                        .fill(.tint)
                        .frame(height: 3)
                        .offset(y: -7)
                        .accessibilityHidden(true)
                }
            }
            .dropDestination(for: EditorBlockDrag.self) { items, _ in
                guard let item = items.first else { return false }
                editor.move(item.id, before: block.id)
                return true
            } isTargeted: { dropTargeted = $0 }
            .accessibilityActions {
                if editor.canMove(block, by: -1) {
                    Button("Mover arriba") { editor.move(block, by: -1) }
                }
                if editor.canMove(block, by: 1) {
                    Button("Mover abajo") { editor.move(block, by: 1) }
                }
            }
    }

    @ViewBuilder
    private var content: some View {
        switch block.kind {
        case .divider:
            Divider()
                .padding(.vertical, 10)
                .contentShape(.rect)
                .overlay(alignment: .leading) { dragHandle(alwaysVisible: true) }
                .contextMenu { BlockActions(block: block, editor: editor) }
                .accessibilityLabel("Separador")
        case .table:
            if let table = block.table {
                EditorTableView(block: block, table: table, editor: editor)
                    .overlay(alignment: .topTrailing) { dragHandle(alwaysVisible: true).offset(x: 0, y: -4) }
            }
        case .toggle:
            if let toggle = block.toggle {
                EditorToggleView(block: block, toggle: toggle, editor: editor)
            }
        case .voiceNote(let id, let name):
            VoiceEmbedView(noteID: id, label: name)
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(.fill.quaternary, in: .rect(cornerRadius: 12))
                .contentShape(.rect(cornerRadius: 12))
                .overlay(alignment: .trailing) { dragHandle(alwaysVisible: true).padding(.trailing, 8) }
                .contextMenu { BlockActions(block: block, editor: editor) }
        case .preserved(let kind):
            PreservedBlockView(block: block, kind: kind, editor: editor)
        default:
            textRow
        }
    }

    /// Asa para arrastrar el bloque (como el asa de la web al pasar el ratón).
    @ViewBuilder
    private func dragHandle(alwaysVisible: Bool) -> some View {
        if alwaysVisible || editor.activeID == block.id {
            Image(systemName: "line.3.horizontal")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.tertiary)
                .frame(width: 28, height: 28)
                .contentShape(.rect)
                .draggable(EditorBlockDrag(id: block.id)) {
                    Label(BlockTextView.accessibilityName(block.kind), systemImage: "line.3.horizontal")
                        .padding(8)
                        .background(.regularMaterial, in: .capsule)
                }
                .accessibilityLabel("Arrastrar bloque")
                .accessibilityHint("Mantén presionado y arrastra para moverlo")
        }
    }

    private var textRow: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            marker
            field
        }
        .padding(.leading, CGFloat(block.level) * indent)
        .modifier(BlockDecoration(kind: block.kind))
        .overlay(alignment: .trailing) {
            dragHandle(alwaysVisible: false)
                .offset(x: 26)
        }
    }

    @ViewBuilder
    private var marker: some View {
        switch block.kind {
        case .bullet:
            Text(verbatim: ["•", "◦", "▪"][block.level % 3])
                .font(.body)
                .foregroundStyle(.secondary)
                .frame(width: markerWidth)
                .accessibilityHidden(true)
        case .ordered:
            Text(verbatim: "\(number ?? 1).")
                .font(.body)
                .monospacedDigit()
                .foregroundStyle(.secondary)
                .frame(minWidth: markerWidth, alignment: .trailing)
                .accessibilityHidden(true)
        case .task(let checked):
            Button {
                editor.toggleTask(block)
            } label: {
                Image(systemName: checked ? "checkmark.square.fill" : "square")
                    .font(.body)
                    .foregroundStyle(checked ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
                    .frame(width: markerWidth)
                    .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(checked ? "Tarea hecha" : "Tarea pendiente")
            .accessibilityHint("Toca dos veces para marcarla o desmarcarla")
            .sensoryFeedback(.selection, trigger: checked)
        case .callout:
            Image(systemName: "info.circle")
                .font(.body)
                .foregroundStyle(.tint)
                .accessibilityHidden(true)
        default:
            EmptyView()
        }
    }

    private var field: some View {
        let baseline = firstBaseline
        return BlockTextView(
            block: block,
            text: block.text,
            kind: block.kind,
            editor: editor,
            focusRequest: editor.focusRequest?.blockID == block.id ? editor.focusRequest : nil
        )
        // El renglón base del texto, para alinear viñetas y casillas.
        .alignmentGuide(.firstTextBaseline) { _ in baseline }
        .overlay(alignment: .topLeading) {
            if block.isEmpty, alwaysShowsPlaceholder || editor.activeID == block.id {
                Text(placeholder)
                    .font(Font(EditorStyle.font(for: block.kind, bold: false, italic: false, code: false, traits: traits)))
                    .foregroundStyle(.tertiary)
                    .fixedSize(horizontal: false, vertical: true)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
        }
    }

    private var traits: UITraitCollection {
        UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(typeSize))
    }

    private var firstBaseline: CGFloat {
        EditorStyle.font(for: block.kind, bold: false, italic: false, code: false, traits: traits).ascender
    }

    private var placeholder: String {
        switch block.kind {
        case .paragraph: alwaysShowsPlaceholder ? "Escribe aquí, o «/» para insertar un bloque." : "Escribe / para insertar…"
        case .heading(let level): "Título \(level)"
        case .bullet, .ordered: "Lista"
        case .task: "Pendiente"
        case .quote: "Cita"
        case .callout: "Escribe una nota…"
        case .code: "Código"
        default: ""
        }
    }
}

/// Fondo y borde de citas, destacados y código, como en el lector.
private struct BlockDecoration: ViewModifier {
    let kind: EditorBlockKind

    func body(content: Content) -> some View {
        switch kind {
        case .quote:
            content
                .padding(.leading, 14)
                .overlay(alignment: .leading) {
                    Capsule().fill(.tint).frame(width: 3).accessibilityHidden(true)
                }
        case .callout:
            content
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.accentColor.opacity(0.1), in: .rect(cornerRadius: 12))
        case .code(let language):
            VStack(alignment: .leading, spacing: 6) {
                if !language.isEmpty {
                    Text(verbatim: language)
                        .font(.caption.monospaced())
                        .foregroundStyle(.secondary)
                        .accessibilityHidden(true)
                }
                content
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.fill.tertiary, in: .rect(cornerRadius: 12))
        case .heading(let level):
            content.padding(.top, level == 1 ? 12 : 6)
        default:
            content
        }
    }
}

/// Una tabla gigante o una cita con listas dentro: se ve como en el lector y
/// se guarda tal cual. Desde su menú se mueve o se quita.
private struct PreservedBlockView: View {
    let block: EditorBlock
    let kind: PreservedBlock
    let editor: DocumentEditorModel

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            MarkdownView(markdown: block.source ?? "")
            Label(kind.caption, systemImage: "lock")
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay {
            RoundedRectangle(cornerRadius: 12).strokeBorder(.quaternary, style: StrokeStyle(lineWidth: 1, dash: [4, 3]))
        }
        .contentShape(.rect(cornerRadius: 12))
        .contextMenu { BlockActions(block: block, editor: editor) }
    }
}

/// Mover y quitar un bloque.
private struct BlockActions: View {
    let block: EditorBlock
    let editor: DocumentEditorModel

    var body: some View {
        Button("Mover arriba", systemImage: "arrow.up") { editor.move(block, by: -1) }
            .disabled(!editor.canMove(block, by: -1))
        Button("Mover abajo", systemImage: "arrow.down") { editor.move(block, by: 1) }
            .disabled(!editor.canMove(block, by: 1))
        Button("Quitar", systemImage: "trash", role: .destructive) { editor.remove(block) }
    }
}

// MARK: Arrastrar bloques

/// Lo que viaja al arrastrar un bloque dentro del editor.
struct EditorBlockDrag: Transferable, Equatable {
    let id: UUID

    static let prefix = "bardo-block:"

    static var transferRepresentation: some TransferRepresentation {
        ProxyRepresentation(exporting: { "\(prefix)\($0.id.uuidString)" }, importing: { (text: String) in
            guard text.hasPrefix(prefix), let id = UUID(uuidString: String(text.dropFirst(prefix.count))) else {
                throw CocoaError(.coderReadCorrupt)
            }
            return EditorBlockDrag(id: id)
        })
    }
}

/// Espacio bajo el último bloque: tocar sigue escribiendo; soltar deja el bloque al final.
private struct EditorEndDropZone: View {
    let editor: DocumentEditorModel
    @State private var targeted = false

    var body: some View {
        Color.clear
            .frame(maxWidth: .infinity, minHeight: 220)
            .contentShape(.rect)
            .overlay(alignment: .top) {
                if targeted {
                    Capsule().fill(.tint).frame(height: 3).accessibilityHidden(true)
                }
            }
            .onTapGesture { editor.focusEnd() }
            .dropDestination(for: EditorBlockDrag.self) { items, _ in
                guard let item = items.first else { return false }
                editor.move(item.id, before: nil)
                return true
            } isTargeted: { targeted = $0 }
            .accessibilityHidden(true)
    }
}

/// «Reordenar bloques»: la lista nativa con asas, también para VoiceOver.
private struct EditorReorderSheet: View {
    let editor: DocumentEditorModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                ForEach(editor.blocks) { block in
                    Label {
                        Text(summary(block))
                            .lineLimit(2)
                    } icon: {
                        Image(systemName: symbol(block))
                    }
                }
                .onMove { offsets, destination in
                    editor.moveBlocks(from: offsets, to: destination)
                }
            }
            .environment(\.editMode, .constant(.active))
            .navigationTitle("Reordenar bloques")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Listo", systemImage: "checkmark", role: .confirm) { dismiss() }
                }
            }
        }
        .sensoryFeedback(.selection, trigger: editor.blocks.map(\.id))
    }

    private func summary(_ block: EditorBlock) -> String {
        switch block.kind {
        case .divider: return "Separador"
        case .table: return "Tabla · \(block.table?.rows.count ?? 0) filas"
        case .toggle: return "Desplegable · \(block.toggle?.displaySummary ?? "")"
        case .voiceNote(_, let name): return "Nota de voz · \(name)"
        case .preserved: return "Bloque conservado"
        default:
            let text = block.text.string.trimmingCharacters(in: .whitespacesAndNewlines)
            return text.isEmpty ? (EditorBlockChoice(block.kind)?.title ?? "Texto") + " vacío" : text
        }
    }

    private func symbol(_ block: EditorBlock) -> String {
        switch block.kind {
        case .divider: "minus"
        case .table: "tablecells"
        case .toggle: "chevron.right.circle"
        case .voiceNote: "waveform"
        case .preserved: "lock"
        default: EditorBlockChoice(block.kind)?.systemImage ?? "text.alignleft"
        }
    }
}

// MARK: Barra de formato

/// Sobre el teclado: tipo de bloque, insertar, formato, sangría, deshacer y cerrar el teclado.
private struct EditorFormatBar: View {
    let editor: DocumentEditorModel

    var body: some View {
        let block = editor.activeBlock
        let canFormat = block?.kind.allowsInlineFormat == true
        HStack(spacing: 2) {
            if let block {
                if let cell = editor.activeCell {
                    tableMenu(cell.block, table: cell.table)
                } else {
                    blockMenu(block)
                }
            }
            Divider().frame(height: 22).padding(.horizontal, 4)
            ScrollView(.horizontal) {
                HStack(spacing: 2) {
                    ForEach(InlineMark.allCases, id: \.self) { mark in
                        barButton(mark.title, systemImage: mark.systemImage, isOn: editor.activeMarks.contains(mark)) {
                            editor.toggle(mark)
                        }
                        .disabled(!canFormat)
                    }
                    barButton("Enlace", systemImage: "link") { editor.requestLink() }
                        .disabled(!canFormat)
                    barButton("Quitar formato", systemImage: "eraser") { editor.clearFormatting() }
                        .disabled(!canFormat)
                    if let block, block.kind.isList, !block.isCell {
                        barButton("Quitar sangría", systemImage: "decrease.indent") { editor.indent(block, by: -1) }
                            .disabled(block.level == 0)
                        barButton("Agregar sangría", systemImage: "increase.indent") { editor.indent(block, by: 1) }
                    }
                    barButton("Deshacer", systemImage: "arrow.uturn.backward") { editor.undo() }
                        .disabled(!editor.canUndo)
                    barButton("Rehacer", systemImage: "arrow.uturn.forward") { editor.redo() }
                        .disabled(!editor.canRedo)
                }
            }
            .scrollIndicators(.hidden)
            .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
            barButton("Cerrar teclado", systemImage: "keyboard.chevron.compact.down") { editor.hideKeyboard() }
        }
        .padding(.horizontal, 8)
        .frame(height: 50)
        .glassEffect(.regular, in: .capsule)
        .padding(.horizontal, 12)
        .padding(.bottom, 6)
    }

    private func blockMenu(_ block: EditorBlock) -> some View {
        Menu {
            Picker("Tipo de bloque", selection: Binding(
                get: { EditorBlockChoice(block.kind) ?? .text },
                set: { editor.setKind($0, for: block) }
            )) {
                ForEach(EditorBlockChoice.allCases, id: \.self) { choice in
                    Label(choice.title, systemImage: choice.systemImage).tag(choice)
                }
            }
            .pickerStyle(.inline)
            Section("Insertar") {
                Button("Tabla", systemImage: "tablecells") { editor.insertTable(at: editor.currentInsertionPoint) }
                Button("Desplegable", systemImage: "chevron.right.circle") { editor.insertToggle(at: editor.currentInsertionPoint) }
                Button("Separador", systemImage: "minus") { editor.insertDivider(after: block) }
                if editor.canPickVoice {
                    Button("Insertar nota de voz", systemImage: "waveform") { editor.voicePickerPoint = editor.currentInsertionPoint }
                }
                if editor.canRecordVoice {
                    Button("Grabar nota de voz", systemImage: "mic") { editor.voiceRecorderPoint = editor.currentInsertionPoint }
                }
            }
            Section {
                BlockActions(block: block, editor: editor)
            }
        } label: {
            Image(systemName: "textformat")
                .font(.body.weight(.medium))
                .frame(width: 44, height: 44)
                .contentShape(.rect)
        }
        .accessibilityLabel("Tipo de bloque")
        .accessibilityValue(EditorBlockChoice(block.kind)?.title ?? "")
    }

    /// «Opciones de tabla» (como la barra de la web cuando el cursor está en una tabla).
    private func tableMenu(_ cell: EditorBlock, table: EditorTable) -> some View {
        Menu {
            TableActions(cell: cell, table: table, editor: editor)
        } label: {
            Image(systemName: "tablecells.badge.ellipsis")
                .font(.body.weight(.medium))
                .frame(width: 44, height: 44)
                .contentShape(.rect)
        }
        .accessibilityLabel("Opciones de tabla")
    }

    private func barButton(_ title: String, systemImage: String, isOn: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .font(.body.weight(isOn ? .semibold : .regular))
                .foregroundStyle(isOn ? AnyShapeStyle(.tint) : AnyShapeStyle(.primary))
                .frame(width: 40, height: 40)
                .background(isOn ? Color.accentColor.opacity(0.15) : .clear, in: .circle)
                .contentShape(.circle)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityAddTraits(isOn ? .isSelected : [])
    }
}

// MARK: Documento nuevo

/// Un documento nuevo: se crea en Bardo cuando escribes algo; vacío, no deja
/// rastro. Si quedó un borrador sin terminar en este espacio, pregunta si
/// continuarlo, como NewDocChoiceDialog de la web.
struct NewDocumentView: View {
    let personal: Bool
    /// Título con el que empieza (enlaces «new-doc:<título>» de Discord).
    var initialTitle: String? = nil

    @Environment(DocsStore.self) private var docs
    @Environment(ChannelSpace.self) private var space: ChannelSpace?
    @Environment(SessionStore.self) private var session: SessionStore?
    @Environment(\.dismiss) private var dismiss
    @State private var editor: DocumentEditorModel?
    @State private var createdID: String?
    @State private var pendingDraft: DocsOutboxEntry?

    private let outbox = DocsOutbox.shared

    var body: some View {
        Group {
            if let createdID {
                DocumentReaderView(documentID: createdID)
            } else if let editor {
                DocumentEditorView(editor: editor) { document in
                    if let document {
                        createdID = document.id
                    } else {
                        dismiss()
                    }
                }
            } else {
                Color.clear
            }
        }
        .onAppear(perform: start)
        .alert("Tienes un borrador sin terminar", isPresented: Binding(
            get: { pendingDraft != nil && editor == nil },
            set: { if !$0 { pendingDraft = nil } }
        ), presenting: pendingDraft) { draft in
            Button("Empezar otro", role: .destructive) {
                if let scope { outbox.remove(draft.id, in: scope) }
                editor = freshEditor()
            }
            Button("Continuar") {
                editor = DocumentEditorModel(draft: draft, docs: docs)
            }
        } message: { draft in
            Text("Si empiezas uno nuevo, se descartará «\(draft.displayTitle)».")
        }
    }

    private var scope: String? {
        space.map { DocsOutbox.scope(userID: session?.user?.id, channel: $0.channel) }
    }

    private func freshEditor() -> DocumentEditorModel {
        let model = DocumentEditorModel(newIn: docs, personal: personal)
        if let title = initialTitle?.trimmingCharacters(in: .whitespacesAndNewlines), !title.isEmpty {
            model.title = title
            // Como la web: el documento se crea con ese título aunque no se escriba más.
            model.didEdit()
        }
        return model
    }

    private func start() {
        guard editor == nil, pendingDraft == nil else { return }
        guard let scope else {
            editor = freshEditor()
            return
        }
        let drafts = outbox.drafts(in: scope, personal: personal)
        if let requested = outbox.requestedDraftID, let draft = outbox.entry(requested, in: scope), draft.isNew {
            outbox.requestedDraftID = nil
            editor = DocumentEditorModel(draft: draft, docs: docs)
        } else if let draft = drafts.first {
            pendingDraft = draft
        } else {
            editor = freshEditor()
        }
    }
}

// MARK: Grabar nota de voz (punto de integración)

/// La grabadora de notas de voz que ofrece el módulo de Voz. Si está en el
/// entorno, el menú «/» muestra «Grabar nota de voz» (como la web, que solo lo
/// muestra si hay grabadora). Devuelve la nota guardada para insertarla.
struct EditorVoiceRecorder {
    let makeSheet: (_ onSaved: @escaping (VoiceNoteReference) -> Void) -> AnyView

    /// La grabadora del módulo de Voz: `VoiceNotePicker` que empieza grabando.
    static let voiceNotes = EditorVoiceRecorder { onSaved in
        AnyView(VoiceNotePicker(startsRecording: true, onPick: onSaved))
    }
}

extension EnvironmentValues {
    /// Sin valor, el editor usa `EditorVoiceRecorder.voiceNotes` si hay biblioteca de Voz.
    @Entry var editorVoiceRecorder: EditorVoiceRecorder? = nil
}

#if DEBUG
#Preview("Editor de documento") {
    ChannelPreview(root: false) { NewDocumentView(personal: false) }
}
#endif

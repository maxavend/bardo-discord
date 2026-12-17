import SwiftUI

/// Biblioteca de documentos: los del canal y los personales, activos o
/// archivados, con búsqueda en el servidor y el historial por páginas. Mismos
/// textos y reglas que la web (App.jsx `Library`, use-document-history.js):
/// de lo más reciente a lo más antiguo, 25 por página.
struct DocsLibraryView: View {
    @Environment(ChannelSpace.self) private var space
    @Environment(DocsStore.self) private var docs
    @Environment(SessionStore.self) private var session
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @State private var query = ""
    @State private var scope: DocsLibraryScope = .all
    @State private var tab: DocsLibraryTab = .active
    @State private var actions = DocsActionCenter()
    @State private var showsImport = false
    @State private var draftChoice: DocsDraftSummary?
    /// Al pedir más con el botón, el foco de VoiceOver va a la primera fila nueva.
    @AccessibilityFocusState private var focusedRow: String?
    @State private var idsBeforeMore: Set<String>?

    private var page: DocsHistoryPage {
        docs.page(space: scope.space, archived: tab == .archived, query: query)
    }

    private var trimmedQuery: String { DocsPageKey.normalizedQuery(query) }

    var body: some View {
        let page = page
        let now = Date.now
        List {
            // El selector va dentro de la lista: en una barra superior, su efecto de
            // borde desenfocaba el título grande.
            Section {
                Picker("Espacio de documentos", selection: $scope) {
                    ForEach(DocsLibraryScope.allCases, id: \.self) { option in
                        Text(scopeTitle(option)).tag(option)
                    }
                }
                .pickerStyle(.segmented)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            } footer: {
                if scope == .personal && tab == .active && trimmedQuery.isEmpty && (activeCount ?? 0) > 0 {
                    Text("Solo tú los ves, desde cualquier servidor. Comparte su enlace cuando quieras.")
                }
            }

            if trimmedQuery.isEmpty && tab == .active {
                // «Borrador sin terminar» y «N cambios sin enviar» (diario del dispositivo).
                DocsDraftsListSection(personal: scope.personalFilter)
                continueSections
            }

            results(page, now: now)
        }
        .animation(reduceMotion ? nil : .smooth, value: page.rows.map(\.id))
        .overlay { stateOverlay(page) }
        .navigationTitle("Documentos")
        .navigationSubtitle(tab == .archived ? "Archivados" : "")
        .searchable(text: $query, prompt: Text(searchPrompt))
        .searchScopes($tab, activation: .onSearchPresentation) {
            ForEach(DocsLibraryTab.allCases, id: \.self) { option in
                Text(tabTitle(option)).tag(option)
            }
        }
        .toolbar { toolbar }
        .task(id: TaskKey(key: page.key, stale: page.isStale)) {
            docs.configure(guildID: space.channel.guildId, channelID: space.channel.channelId, userID: session.user?.id)
            // Como la web: la búsqueda espera 250 ms; una respuesta vieja no llena la nueva.
            if !page.key.query.isEmpty {
                try? await Task.sleep(for: .milliseconds(250))
                guard !Task.isCancelled else { return }
            }
            if !page.hasLoaded || page.isStale {
                await docs.loadFirstPage(page)
            }
            // «Todos» no trae conteos: se piden los de cada espacio una vez.
            if page.key.space == .all { await docs.loadCounts() }
        }
        .onChange(of: query) { _, value in
            if value.count > DocsPageRequest.maxQueryLength {
                query = String(value.prefix(DocsPageRequest.maxQueryLength))
            }
        }
        .refreshable {
            // La lista visible se pide una sola vez; las demás quedan para cuando se vean.
            await docs.refresh(page)
            if page.key.space == .all { await docs.loadCounts(force: true) }
        }
        .onChange(of: page.state) { _, state in
            guard state == .ready, let before = idsBeforeMore else { return }
            idsBeforeMore = nil
            focusedRow = page.rows.first { !before.contains($0.id) }?.id
        }
        .sensoryFeedback(.selection, trigger: scope)
        .sensoryFeedback(.selection, trigger: tab)
        .sheet(isPresented: $showsImport) {
            DocumentImportView(personal: scope == .personal) { document in
                showsImport = false
                imported(document)
            }
        }
        .confirmationDialog(
            "Tienes un borrador sin terminar",
            isPresented: Binding(get: { draftChoice != nil }, set: { if !$0 { draftChoice = nil } }),
            titleVisibility: .visible,
            presenting: draftChoice
        ) { draft in
            Button("Continuar") {
                actions.opened = .newDocument(personal: draft.personal)
            }
            Button("Empezar otro", role: .destructive) {
                docs.discardDraft?()
                docs.unfinishedDraft = nil
                docs.showToast("Borrador descartado", style: .success, systemImage: "trash.circle.fill")
                actions.opened = .newDocument(personal: scope == .personal)
            }
            Button("Cancelar", role: .cancel) {}
        } message: { draft in
            Text("Si empiezas uno nuevo, se descartará «\(draft.title.isEmpty ? "Sin título" : draft.title)».")
        }
        // Soltar un archivo crea un documento; los PDF y Word subidos desde
        // Discord se convierten mientras la biblioteca está a la vista.
        .documentImportDropDestination(personal: scope == .personal) { document in imported(document) }
        .normalizesPendingImports()
        .onChange(of: docs.requestedLibraryScope, initial: true) { _, requested in
            // Inicio pidió un espacio («Personal (n)»).
            guard let requested else { return }
            scope = requested
            tab = .active
            docs.requestedLibraryScope = nil
        }
        .docsActions(actions)
        .toastHost()
    }

    // MARK: Barra

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .topBarTrailing) {
            Menu {
                Picker("Mostrar documentos", selection: $tab) {
                    ForEach(DocsLibraryTab.allCases, id: \.self) { option in
                        Label(tabTitle(option), systemImage: option.systemImage).tag(option)
                    }
                }
                .pickerStyle(.inline)
            } label: {
                Label("Mostrar documentos", systemImage: tab == .archived ? "archivebox.fill" : "line.3.horizontal.decrease")
            }
        }
        ToolbarItem(placement: .topBarTrailing) {
            Button("Importar", systemImage: "square.and.arrow.down") { showsImport = true }
        }
        ToolbarSpacer(.fixed, placement: .topBarTrailing)
        ToolbarItem(placement: .topBarTrailing) {
            Button("Nuevo documento", systemImage: "square.and.pencil") { startNewDocument() }
                .keyboardShortcut("n", modifiers: .command)
        }
    }

    // MARK: Seguir leyendo y borrador

    @ViewBuilder
    private var continueSections: some View {
        if let draft = docs.unfinishedDraft, scope.includes(personal: draft.personal) {
            Section("Borrador sin terminar") {
                NavigationLink(value: ChannelDestination.newDocument(personal: draft.personal)) {
                    DocsContinueRow(
                        title: draft.title.isEmpty ? "Sin título" : draft.title,
                        detail: "Solo tú lo ves, en este dispositivo",
                        systemImage: "square.and.pencil"
                    )
                }
            }
        }
        if let entry = docs.lastOpened, scope.includes(personal: entry.personal), !docs.deniedIDs.contains(entry.id) {
            Section("Continuar lectura") {
                NavigationLink(value: ChannelDestination.resumeDocument(entry.id)) {
                    DocsContinueRow(
                        title: entry.title,
                        detail: DocsContinueRow.detail(entry, timeZone: space.timeZone),
                        systemImage: "book"
                    )
                }
            }
        }
    }

    // MARK: Resultados

    @ViewBuilder
    private func results(_ page: DocsHistoryPage, now: Date) -> some View {
        if page.isWaitingForFirstPage {
            let provisional = provisionalMatches
            if !provisional.isEmpty {
                // Mientras responde el servidor, lo que ya está en el dispositivo.
                Section {
                    rows(provisional, page: page, now: now)
                } header: {
                    Text("Buscando…")
                }
            } else {
                Section {
                    ForEach(0..<6, id: \.self) { index in
                        LibraryDocumentRow(document: .docsPlaceholder, now: now, timeZone: space.timeZone, importFailed: false)
                            .skeleton(label: "Cargando documentos…")
                            .accessibilityHidden(index > 0)
                    }
                }
            }
        } else if !page.rows.isEmpty {
            Section {
                rows(page.rows, page: page, now: now)
            } header: {
                if !trimmedQuery.isEmpty && page.state == .ready {
                    let count = page.rows.count
                    let more = page.nextCursor != nil ? "+" : ""
                    Text(verbatim: "\(count)\(more) \(count == 1 ? "resultado" : "resultados")")
                }
            } footer: {
                pageFooter(page)
            }
        }
    }

    private func rows(_ documents: [BardoDocument], page: DocsHistoryPage, now: Date) -> some View {
        ForEach(documents) { document in
            NavigationLink(value: ChannelDestination.document(document.id)) {
                LibraryDocumentRow(document: document, now: now, timeZone: space.timeZone, importFailed: docs.importFailure(for: document.id) != nil)
            }
            .accessibilityFocused($focusedRow, equals: document.id)
            .contextMenu {
                DocsActionMenuItems(document: document, context: .row, center: actions, channel: space.channel)
            }
            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                if document.canManage {
                    if document.isArchived {
                        Button("Eliminar", systemImage: "trash", role: .destructive) {
                            actions.perform(.permanentDelete, on: document, docs: docs, channelName: space.channelName)
                        }
                        Button("Restaurar", systemImage: "arrow.uturn.backward") {
                            actions.perform(.restore, on: document, docs: docs, channelName: space.channelName)
                        }
                        .tint(.accentColor)
                    } else {
                        Button("Archivar", systemImage: "archivebox") {
                            actions.perform(.archive, on: document, docs: docs, channelName: space.channelName)
                        }
                        .tint(.orange)
                    }
                }
            }
            .onAppear {
                // Historial infinito: al ver la última fila se pide la página siguiente.
                if document.id == page.rows.last?.id, page.nextCursor != nil, page.state == .ready {
                    Task { await docs.loadNextPage(page) }
                }
            }
        }
    }

    @ViewBuilder
    private func pageFooter(_ page: DocsHistoryPage) -> some View {
        switch page.state {
        case .loading:
            HStack(spacing: 8) {
                ProgressView()
                Text("Cargando documentos…")
            }
            .frame(maxWidth: .infinity)
            .accessibilityElement(children: .combine)
        case .error(let message):
            VStack(spacing: 8) {
                Text(message)
                Button("Reintentar") { loadMore(page) }
                    .buttonStyle(.bordered)
            }
            .frame(maxWidth: .infinity)
        default:
            if page.nextCursor != nil {
                Button("Cargar más documentos") { loadMore(page) }
                    .buttonStyle(.bordered)
                    .frame(maxWidth: .infinity)
            }
        }
    }

    private func loadMore(_ page: DocsHistoryPage) {
        idsBeforeMore = Set(page.rows.map(\.id))
        Task { await docs.loadNextPage(page) }
    }

    /// Coincidencias locales (título y descripción) mientras llega la búsqueda.
    private var provisionalMatches: [BardoDocument] {
        let terms = DocsFormat.searchTerms(trimmedQuery)
        guard !terms.isEmpty, tab == .active else { return [] }
        return (docs.documents.value ?? []).filter { document in
            scope.includes(personal: document.isPersonal) && DocsFormat.matches(document, terms: terms)
        }
    }

    // MARK: Estados

    @ViewBuilder
    private func stateOverlay(_ page: DocsHistoryPage) -> some View {
        if page.rows.isEmpty && !page.isWaitingForFirstPage {
            switch page.state {
            case .denied(let message):
                ContentUnavailableView {
                    Label("Sin acceso a este canal", systemImage: "lock")
                } description: {
                    Text(message)
                } actions: {
                    if scope != .personal {
                        Button("Ver Personal") { scope = .personal }
                    }
                }
            case .error(let message):
                ContentUnavailableView {
                    Label("No pudimos cargar Documentos", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(message)
                } actions: {
                    Button("Reintentar") { Task { await docs.loadFirstPage(page) } }
                        .buttonStyle(.glassProminent)
                }
            case .ready:
                emptyState
            case .idle, .loading:
                EmptyView()
            }
        }
    }

    /// EmptyState de la web, según búsqueda, pestaña y espacio.
    @ViewBuilder
    private var emptyState: some View {
        let archived = tab == .archived
        let archivedTotal = archivedCount ?? 0
        if !trimmedQuery.isEmpty {
            ContentUnavailableView {
                Label("Sin resultados", systemImage: "magnifyingglass")
            } description: {
                Text(!archived && archivedTotal > 0
                     ? "Ningún documento activo coincide con «\(trimmedQuery)»."
                     : "Ningún documento coincide con «\(trimmedQuery)».")
            } actions: {
                Button("Limpiar búsqueda") { query = "" }
                    .buttonStyle(.bordered)
                if !archived && archivedTotal > 0 {
                    Button("Buscar en Archivados") { tab = .archived }
                }
            }
        } else if archived {
            ContentUnavailableView("No hay documentos archivados", systemImage: "archivebox")
        } else {
            ContentUnavailableView {
                Label(scope == .personal ? "Tu espacio personal está vacío" : "Todavía no hay documentos",
                      systemImage: scope == .personal ? "lock" : "doc.text")
            } description: {
                Text(scope == .personal
                     ? "Lo que guardes aquí es solo tuyo y lo ves desde cualquier servidor. Puedes compartir su enlace cuando quieras."
                     : "Crea uno o sube un archivo Word, PDF o de texto.")
            } actions: {
                Button("Nuevo documento", systemImage: "plus") { startNewDocument() }
                    .buttonStyle(.glassProminent)
                Button("Subir archivo", systemImage: "doc") { showsImport = true }
                    .buttonStyle(.bordered)
            }
        }
    }

    // MARK: Conteos y textos

    private var counts: DocsCounts? {
        switch scope {
        case .channel: return docs.spaceCounts[.channel]
        case .personal: return docs.spaceCounts[.personal]
        case .all:
            guard let channel = docs.spaceCounts[.channel], let personal = docs.spaceCounts[.personal] else { return nil }
            return DocsCounts(active: channel.active + personal.active, archived: channel.archived + personal.archived)
        }
    }

    private var activeCount: Int? { counts?.active }
    private var archivedCount: Int? { counts?.archived }

    private func scopeTitle(_ option: DocsLibraryScope) -> String {
        guard let space = option.countedSpace, let count = docs.spaceCounts[space]?.active else { return option.title }
        return "\(option.title) \(count)"
    }

    private func tabTitle(_ option: DocsLibraryTab) -> String {
        let count = option == .active ? activeCount : archivedCount
        return count.map { "\(option.title) (\($0))" } ?? option.title
    }

    private var searchPrompt: String {
        if tab == .archived { return "Buscar en archivados…" }
        return scope == .personal ? "Buscar en Personal…" : "Buscar documentos…"
    }

    // MARK: Acciones

    private func startNewDocument() {
        if let draft = docs.unfinishedDraft {
            draftChoice = draft
        } else {
            actions.opened = .newDocument(personal: scope == .personal)
        }
    }

    private func imported(_ document: BardoDocument) {
        docs.upsert(document)
        if !document.isPersonal { docs.offerSharing(document.id) }
        docs.showToast(document.isPersonal ? "Documento personal creado a partir del archivo" : "Documento creado a partir del archivo", style: .success)
        actions.opened = .document(document.id)
    }

    private struct TaskKey: Hashable {
        let key: DocsPageKey
        let stale: Bool
    }
}

/// Espacios de la biblioteca: los mismos que el selector de la web, más «Todos».
enum DocsLibraryScope: CaseIterable, Hashable {
    case all, channel, personal

    var title: String {
        switch self {
        case .all: "Todos"
        case .channel: "Este canal"
        case .personal: "Personal"
        }
    }

    var space: DocsSpace {
        switch self {
        case .all: .all
        case .channel: .channel
        case .personal: .personal
        }
    }

    /// Espacio cuyo conteo manda el servidor («Todos» no tiene conteo propio).
    var countedSpace: DocsSpace? { self == .all ? nil : space }

    /// Filtro de los borradores: nil en «Todos».
    var personalFilter: Bool? {
        switch self {
        case .all: nil
        case .channel: false
        case .personal: true
        }
    }

    func includes(personal: Bool) -> Bool {
        switch self {
        case .all: true
        case .channel: !personal
        case .personal: personal
        }
    }
}

/// Activos o archivados (las pestañas de la web).
enum DocsLibraryTab: CaseIterable, Hashable {
    case active, archived

    var title: String { self == .active ? "Activos" : "Archivados" }
    var systemImage: String { self == .active ? "doc.text" : "archivebox" }
}

// MARK: Filas

/// Fila de la biblioteca: ícono según el estado y el espacio, título,
/// descripción y «origen o nota · autor · tiempo», como la fila de la web.
private struct LibraryDocumentRow: View {
    let document: BardoDocument
    let now: Date
    let timeZone: TimeZone
    let importFailed: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    private var symbol: String {
        if document.isArchived { return "archivebox" }
        if importFailed || document.importStatus == "failed" { return "exclamationmark.triangle" }
        if document.importStatus == "pending" { return "hourglass" }
        if document.isSharedWithMe { return "person.2" }
        return document.isPersonal ? "lock" : "doc.text"
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            // Con texto de accesibilidad el ícono cede su espacio al título:
            // la nota de la fila ya dice lo mismo.
            if !typeSize.isAccessibilitySize {
                Image(systemName: symbol)
                    .foregroundStyle(importFailed ? AnyShapeStyle(.red) : AnyShapeStyle(.secondary))
                    .frame(width: 28)
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 3) {
                Text(document.displayTitle)
                    .font(.body)
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                if let description = DocsFormat.description(document) {
                    Text(description)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(typeSize.isAccessibilitySize ? 4 : 2)
                }
                Text(DocsFormat.rowMeta(document, now: now, timeZone: timeZone, importFailed: importFailed))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 2)
        .opacity(document.isArchived ? 0.85 : 1)
        .accessibilityElement(children: .combine)
    }
}

/// Fila de «Continuar lectura» o «Borrador sin terminar».
struct DocsContinueRow: View {
    let title: String
    let detail: String
    let systemImage: String

    var body: some View {
        HStack(spacing: 12) {
            Capsule()
                .fill(.tint)
                .frame(width: 3)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .font(.body.weight(.semibold))
                    .lineLimit(2)
                Text(detail)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }

    /// «Creado en Bardo · Camila · hace 2 horas».
    static func detail(_ entry: DocsLastOpened, timeZone: TimeZone, now: Date = .now) -> String {
        [entry.origin, entry.author, BardoDates.parseISO(entry.updatedAt).map { DocsFormat.relative($0, now: now, timeZone: timeZone) }]
            .compactMap { $0 }
            .joined(separator: " · ")
    }
}

extension BardoDocument {
    static let docsPlaceholder = BardoDocument(
        id: "p", space: "channel", role: "channel", linkAccess: nil,
        title: "Título de un documento del canal", updatedAt: nil, createdAt: nil, archived: false,
        description: "Una línea que resume el documento"
    )
}

#if DEBUG
#Preview("Documentos") {
    ChannelPreview { DocsLibraryView() }
}

#Preview("Documentos · vacío") {
    ChannelPreview(PreviewData.anuncios) { DocsLibraryView() }
}
#endif

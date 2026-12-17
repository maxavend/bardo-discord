import SwiftUI

/// Tablero de Tareas del canal: una sección por columna, en el orden del
/// tablero. Mismos filtros, textos y reglas que la web (activity-app/src/kanban):
/// cambios optimistas que se guardan solos, arrastrar para ordenar, columnas,
/// etiquetas, proyectos y archivadas.
struct TasksBoardView: View {
    @Environment(ChannelSpace.self) private var space
    @Environment(TasksStore.self) private var tasks
    @Environment(SessionStore.self) private var session
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(ChannelRouter.self) private var router: ChannelRouter?

    @State private var filter: KanbanEngine.Filter.Show = .all
    @State private var tagFilter: String?
    @State private var projectFilter: KanbanEngine.Filter.Project?
    @State private var query = ""
    @State private var newTask: NewTaskTarget?
    @State private var quickAdd: String?
    @State private var quickTitle = ""
    @State private var moving: KanbanCard?
    @State private var sheet: BoardSheet?
    @State private var columnName: ColumnNameEdit?
    @State private var columnNameText = ""
    @State private var deletingColumn: KanbanColumn?
    @State private var completed = 0
    @State private var moved = 0
    @State private var openedCard: String?
    @FocusState private var quickFocused: Bool

    var body: some View {
        board
            // ⌘⇧T, el acceso rápido, el Atajo y bardo-ios://new/task: «Nueva tarea».
            .onChange(of: router?.requestedAction, initial: true) { _, action in
                guard action == .newTask, let router else { return }
                router.requestedAction = nil
                newTask = NewTaskTarget(columnID: tasks.board?.defaultColumnID, projectID: filteredProjectID)
            }
    }

    private var board: some View {
        content
            .loadingTransition(tasks.loaded)
            .navigationTitle("Tareas")
            .navigationSubtitle(statusText ?? "")
            .toolbar { toolbarContent }
            .searchable(text: $query, prompt: "Buscar por título, número o persona")
            .sheet(item: $newTask) { target in
                NewTaskSheet(columnID: target.columnID, projectID: target.projectID)
            }
            .sheet(item: $sheet) { sheet in
                switch sheet {
                case .labels(let kind): KanbanLabelsView(kind: kind)
                case .archived: ArchivedTasksView()
                }
            }
            .confirmationDialog("Mover a", isPresented: movingShown, titleVisibility: .visible, presenting: moving) { card in
                ForEach(columns.filter { $0.id != card.columnId }) { column in
                    Button(column.name) { moveToEnd(card, column) }
                }
            }
            .alert(columnName?.title ?? "", isPresented: columnNameShown, presenting: columnName) { edit in
                TextField("Nombre de la columna", text: $columnNameText)
                Button(edit.columnID == nil ? "Agregar columna" : "Guardar") { saveColumnName(edit) }
                    .disabled(columnNameText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                Button("Cancelar", role: .cancel) {}
            } message: { _ in
                Text("Hasta \(KanbanLimits.columnName) caracteres.")
            }
            .confirmationDialog(deletingColumn.map { "¿Eliminar la columna «\($0.name)»?" } ?? "", isPresented: deletingShown,
                                titleVisibility: .visible, presenting: deletingColumn) { column in
                deleteColumnActions(column)
            } message: { column in
                Text(deleteColumnMessage(column))
            }
            .toastHost()
            // «Ver» en un aviso de conflicto abre esa tarea.
            .onChange(of: tasks.requestedCardID) { _, id in
                guard let id else { return }
                tasks.requestedCardID = nil
                openedCard = id
            }
            .navigationDestination(item: $openedCard) { id in TaskDetailView(cardID: id) }
            .kanbanLive(tasks, userID: session.user?.id)
            .task { await PeopleDirectory.for(space).load() }
            .onChange(of: tasks.board) { _, board in resetStaleFilters(board) }
            .sensoryFeedback(.success, trigger: completed)
            .sensoryFeedback(.selection, trigger: moved)
            .sensoryFeedback(.selection, trigger: filter)
    }

    // MARK: Estados

    @ViewBuilder
    private var content: some View {
        switch tasks.kanban {
        case .loading:
            placeholderList
        case .failed(let error):
            errorView(error)
        case .loaded(let response):
            if let board = response.board {
                boardList(board: board)
            } else {
                ContentUnavailableView {
                    Label("Todavía no hay tareas", systemImage: ChannelTab.tasks.symbol)
                } description: {
                    Text("Crea la primera con /tarea en Discord.")
                }
            }
        }
    }

    private var statusText: String? {
        if let text = tasks.status.text {
            return tasks.status == .offline && tasks.pendingCount > 0
                ? "Sin conexión · \(tasks.pendingCount == 1 ? "1 cambio pendiente" : "\(tasks.pendingCount) cambios pendientes")"
                : text
        }
        if tasks.loadError != nil && tasks.loaded { return "Sin conexión · mostrando lo último guardado" }
        return nil
    }

    private var placeholderList: some View {
        List {
            ForEach(["Por hacer", "En curso"], id: \.self) { name in
                Section {
                    ForEach(0..<2, id: \.self) { index in
                        KanbanCardRow(card: .tasksPlaceholder, board: nil, today: "")
                            .skeleton(label: "Cargando tareas…")
                            .accessibilityHidden(name != "Por hacer" || index > 0)
                    }
                } header: {
                    Text(name).skeleton().accessibilityHidden(true)
                }
            }
        }
        .scrollDisabled(true)
    }

    private func errorView(_ error: BardoError) -> some View {
        let sessionEnded = error == .sessionEnded || error.status == 401
        let denied = error.status == 403
        return ContentUnavailableView {
            Label(sessionEnded ? "Tu sesión de Bardo terminó" : denied ? "No tienes acceso a este canal" : "No se pudieron cargar las tareas",
                  systemImage: sessionEnded ? "person.crop.circle.badge.exclamationmark" : denied ? "lock" : "exclamationmark.triangle")
        } description: {
            Text(sessionEnded
                 // «Volver a entrar» cierra la sesión y borra la copia local (dispositivo
                 // compartido): no se promete enviar lo pendiente, se avisa que se pierde.
                 ? (tasks.hasPendingChanges
                    ? (tasks.pendingCount == 1
                       ? "Vuelve a entrar para ver las tareas. Hay 1 cambio que no alcanzó a guardarse y se descartará al salir."
                       : "Vuelve a entrar para ver las tareas. Hay \(tasks.pendingCount) cambios que no alcanzaron a guardarse y se descartarán al salir.")
                    : "Vuelve a entrar para ver las tareas.")
                 : denied ? (error.message ?? "No tienes acceso a este canal en Discord.") : "Revisa tu conexión e inténtalo de nuevo.")
        } actions: {
            if sessionEnded {
                Button("Volver a entrar") { Task { await session.signOut() } }
                    .buttonStyle(.glassProminent)
            } else if !denied {
                Button("Reintentar") { Task { await tasks.reload() } }
                    .buttonStyle(.glassProminent)
            }
        }
    }

    // MARK: Tablero

    private var columns: [KanbanColumn] {
        tasks.board.map(TasksBoardLogic.columns) ?? []
    }

    private var currentFilter: KanbanEngine.Filter {
        KanbanEngine.Filter(show: filter, userID: session.user?.id, tagID: tagFilter, project: projectFilter,
                            query: query, today: space.today(), doneID: tasks.board?.doneColumnID)
    }

    private var isFiltered: Bool {
        filter != .all || tagFilter != nil || projectFilter != nil || !query.trimmingCharacters(in: .whitespaces).isEmpty
    }

    private func boardList(board: KanbanBoard) -> some View {
        let today = space.today()
        let columns = TasksBoardLogic.columns(board)
        let filter = currentFilter
        let directory = PeopleDirectory.for(space)
        return List {
            // Filtros como primera fila: en una barra superior, su efecto de borde
            // desenfocaba el título grande.
            Section {
                filterBar(board: board)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
            }
            ForEach(columns) { column in
                let all = tasks.cards(in: column.id)
                let shown = all.filter { KanbanEngine.matches($0, filter) }
                Section {
                    if shown.isEmpty {
                        Text(emptyText(column: column, total: all.count))
                            .foregroundStyle(.secondary)
                            .dropDestination(for: String.self) { items, _ in
                                drop(items, into: column, list: shown, at: 0)
                            }
                    }
                    ForEach(shown) { card in
                        cardRow(card, column: column, list: shown, board: board, columns: columns, today: today,
                                avatar: directory.avatarURL(card.assignee?.id))
                    }
                    .dropDestination(for: String.self) { items, index in
                        _ = drop(items, into: column, list: shown, at: index)
                    }
                    quickAddRow(column)
                } header: {
                    columnHeader(column, count: all.count, columns: columns)
                }
            }
            if columns.count < KanbanLimits.columns {
                Section {
                    Button("Nueva columna", systemImage: "rectangle.stack.badge.plus") { editColumnName(nil) }
                }
            }
        }
        .animation(reduceMotion ? nil : .default, value: tasks.view)
        .refreshable { await tasks.reload() }
        .overlay {
            if isFiltered, !query.isEmpty, !columns.contains(where: { column in tasks.cards(in: column.id).contains { KanbanEngine.matches($0, filter) } }) {
                ContentUnavailableView.search(text: query)
            }
        }
    }

    private func cardRow(_ card: KanbanCard, column: KanbanColumn, list: [KanbanCard], board: KanbanBoard,
                         columns: [KanbanColumn], today: String, avatar: URL?) -> some View {
        let index = list.firstIndex { $0.id == card.id } ?? 0
        let columnIndex = columns.firstIndex { $0.id == column.id } ?? 0
        let next = columnIndex + 1 < columns.count ? columns[columnIndex + 1] : nil
        return NavigationLink(value: ChannelDestination.task(card.id)) {
            KanbanCardRow(card: card, board: board, today: today, avatarURL: avatar)
        }
        .draggable(TasksBoardLogic.dragPayload(card.id)) {
            KanbanCardRow(card: card, board: board, today: today, avatarURL: avatar)
                .padding(12)
                .frame(width: 300)
                .glassEffect(.regular, in: .rect(cornerRadius: 16))
        }
        .swipeActions(edge: .leading, allowsFullSwipe: true) {
            if let next {
                Button {
                    moveToEnd(card, next)
                } label: {
                    if next.isDone == true {
                        Label("Hecho", systemImage: "checkmark")
                    } else {
                        Label(next.name, systemImage: "arrow.right")
                    }
                }
                .tint(next.isDone == true ? Color.green : Color.accentColor)
            }
        }
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            Button {
                archive(card)
            } label: {
                Label("Archivar", systemImage: "archivebox")
            }
            .tint(.red)
            Button {
                moving = card
            } label: {
                Label("Mover a…", systemImage: "arrow.left.arrow.right")
            }
            .tint(.gray)
        }
        .contextMenu {
            Menu("Mover a", systemImage: "arrow.left.arrow.right") {
                ForEach(columns.filter { $0.id != card.columnId }) { target in
                    Button(target.name) { moveToEnd(card, target) }
                }
            }
            if index > 0 {
                Button("Mover al inicio", systemImage: "arrow.up.to.line") { reorder(card, in: column, list: list, to: 0) }
                Button("Subir", systemImage: "arrow.up") { reorder(card, in: column, list: list, to: index - 1) }
            }
            if index + 1 < list.count {
                Button("Bajar", systemImage: "arrow.down") { reorder(card, in: column, list: list, to: index + 1) }
            }
            ShareLink(item: TasksRoute.shareURL(card: card, channel: space.channel),
                      message: Text(TasksRoute.shareMessage(card))) {
                Label("Compartir enlace", systemImage: "square.and.arrow.up")
            }
            Divider()
            Button("Archivar tarea", systemImage: "archivebox", role: .destructive) {
                archive(card)
            }
        }
        .accessibilityAction(named: "Subir") {
            if index > 0 { reorder(card, in: column, list: list, to: index - 1) }
        }
        .accessibilityAction(named: "Bajar") {
            if index + 1 < list.count { reorder(card, in: column, list: list, to: index + 1) }
        }
        .accessibilityAction(named: "Mover al inicio") {
            if index > 0 { reorder(card, in: column, list: list, to: 0) }
        }
        .accessibilityActions {
            ForEach(columns.filter { $0.id != card.columnId }) { target in
                Button("Mover a «\(target.name)»") { moveToEnd(card, target) }
            }
            Button("Archivar") { archive(card) }
        }
    }

    @ViewBuilder
    private func quickAddRow(_ column: KanbanColumn) -> some View {
        if quickAdd == column.id {
            HStack {
                TextField("¿Qué hay que hacer?", text: $quickTitle)
                    .focused($quickFocused)
                    .submitLabel(.done)
                    .onSubmit { submitQuickAdd(column) }
                    .accessibilityLabel("Nueva tarea en \(column.name)")
                    .onChange(of: quickTitle) {
                        if KanbanText.exceeds(quickTitle, KanbanLimits.title) { quickTitle = KanbanText.clip(quickTitle, KanbanLimits.title) }
                    }
                Button("Agregar tarea") { submitQuickAdd(column) }
                    .buttonStyle(.borderless)
                    .disabled(quickTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                Button("Cancelar", systemImage: "xmark.circle.fill") {
                    quickAdd = nil
                    quickTitle = ""
                }
                .labelStyle(.iconOnly)
                .buttonStyle(.borderless)
                .foregroundStyle(.secondary)
            }
        } else if column.isDone != true {
            Button {
                quickTitle = ""
                quickAdd = column.id
                quickFocused = true
            } label: {
                Label("Agregar tarea", systemImage: "plus")
            }
            .accessibilityLabel("Agregar tarea en \(column.name)")
        }
    }

    private func columnHeader(_ column: KanbanColumn, count: Int, columns: [KanbanColumn]) -> some View {
        let index = columns.firstIndex { $0.id == column.id } ?? 0
        return HStack {
            TaskColumnHeader(column: column, count: count)
            Spacer()
            Menu {
                Button("Renombrar", systemImage: "pencil") { editColumnName(column) }
                if column.isDone != true {
                    Button("Usar como columna «Hecho»", systemImage: "checkmark.circle") {
                        tasks.setDoneColumn(column.id)
                        tasks.notify("Las tareas que lleguen a esta columna cuentan como terminadas.", style: .info)
                    }
                }
                Divider()
                Button("Mover a la izquierda", systemImage: "arrow.up") { tasks.moveColumn(column.id, by: -1) }
                    .disabled(index == 0)
                Button("Mover a la derecha", systemImage: "arrow.down") { tasks.moveColumn(column.id, by: 1) }
                    .disabled(index + 1 >= columns.count)
                Divider()
                if column.isDone == true {
                    Text("La columna «Hecho» no se puede eliminar")
                } else {
                    Button("Eliminar columna", systemImage: "trash", role: .destructive) { deletingColumn = column }
                        .disabled(columns.count <= 1)
                }
            } label: {
                Image(systemName: "ellipsis.circle")
                    .imageScale(.large)
                    .frame(minWidth: 44, minHeight: 32)
                    .contentShape(.rect)
            }
            .accessibilityLabel("Opciones de la columna \(column.name)")
            .textCase(nil)
        }
    }

    private func emptyText(column: KanbanColumn, total: Int) -> String {
        if isFiltered && total > 0 { return "Ninguna tarea coincide con el filtro." }
        return column.isDone == true ? "Arrastra aquí las tareas terminadas." : "Sin tareas por ahora."
    }

    // MARK: Filtros

    private func resetStaleFilters(_ board: KanbanBoard?) {
        guard let board else { return }
        if let tagFilter, board.tag(tagFilter) == nil { self.tagFilter = nil }
        if case .project(let id)? = projectFilter, board.project(id) == nil { projectFilter = nil }
        if let quickAdd, !board.columns.contains(where: { $0.id == quickAdd }) { self.quickAdd = nil }
    }

    /// Igual que la barra de filtro activo de la web: qué se ve y por qué.
    private func activeFilterText(board: KanbanBoard) -> String? {
        guard filter != .all || tagFilter != nil || projectFilter != nil else { return nil }
        var parts: [String] = []
        switch filter {
        case .mine: parts.append("Solo tus tareas")
        case .overdue: parts.append("Solo tareas vencidas")
        case .all: parts.append(tagFilter != nil ? "Filtrado por etiqueta" : "Filtrado por proyecto")
        }
        switch projectFilter {
        case .project(let id)?: parts.append(board.project(id)?.name ?? "Proyecto")
        case .unassigned?: parts.append("Sin proyecto")
        case .none: break
        }
        if let tag = tagFilter.flatMap({ board.tag($0) }) { parts.append(tag.name) }
        return parts.joined(separator: " · ")
    }

    private func clearFilters() {
        filter = .all
        tagFilter = nil
        projectFilter = nil
        query = ""
    }

    private func filterBar(board: KanbanBoard) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            filterPicker
            if let text = activeFilterText(board: board) {
                let layout = typeSize.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
                    : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
                layout {
                    Text(text)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                    if !typeSize.isAccessibilitySize { Spacer(minLength: 0) }
                    Button("Quitar filtros", action: clearFilters)
                        .font(.footnote.weight(.semibold))
                        .buttonStyle(.borderless)
                }
            }
        }
    }

    @ViewBuilder
    private var filterPicker: some View {
        // Con texto de accesibilidad el segmentado cortaría las palabras: pasa a menú.
        if typeSize.isAccessibilitySize {
            Picker("Mostrar", selection: $filter) {
                ForEach(KanbanEngine.Filter.Show.allCases, id: \.self) { Text(TasksBoardLogic.label($0)).tag($0) }
            }
            .pickerStyle(.menu)
        } else {
            Picker("Mostrar", selection: $filter) {
                ForEach(KanbanEngine.Filter.Show.allCases, id: \.self) { Text(TasksBoardLogic.label($0)).tag($0) }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
        }
    }

    // MARK: Barra

    @ToolbarContentBuilder
    private var toolbarContent: some ToolbarContent {
        // «Grabar audio», el disparador global de la web.
        ToolbarItem(placement: .topBarTrailing) {
            VoiceRecordButton()
        }
        ToolbarItem(placement: .topBarTrailing) {
            boardMenu
        }
        ToolbarSpacer(.fixed, placement: .topBarTrailing)
        ToolbarItem(placement: .topBarTrailing) {
            Button("Nueva tarea", systemImage: "plus") {
                // Como en la web: va a la primera columna abierta y hereda el proyecto filtrado.
                newTask = NewTaskTarget(columnID: tasks.board?.defaultColumnID, projectID: filteredProjectID)
            }
            .buttonStyle(.glassProminent)
            .disabled(tasks.board == nil)
        }
    }

    private var filteredProjectID: String? {
        if case .project(let id)? = projectFilter { return id }
        return nil
    }

    private var boardMenu: some View {
        let tags = tasks.board?.tags ?? []
        let projects = tasks.board?.projects ?? []
        return Menu("Más opciones del tablero", systemImage: "ellipsis") {
            if !projects.isEmpty {
                Picker(selection: $projectFilter) {
                    Text("Todos los proyectos").tag(KanbanEngine.Filter.Project?.none)
                    ForEach(projects) { project in
                        Text(project.name).tag(KanbanEngine.Filter.Project?.some(.project(project.id)))
                    }
                    Text("Sin proyecto").tag(KanbanEngine.Filter.Project?.some(.unassigned))
                } label: {
                    Label("Filtrar por proyecto", systemImage: "folder")
                }
                .pickerStyle(.menu)
            }
            if !tags.isEmpty {
                Menu("Filtrar por etiqueta", systemImage: "tag") {
                    ForEach(tags) { tag in
                        Toggle(tag.name, isOn: Binding(
                            get: { tagFilter == tag.id },
                            set: { tagFilter = $0 ? tag.id : nil }
                        ))
                    }
                }
            }
            if isFiltered {
                Button("Quitar filtros", systemImage: "line.3.horizontal.decrease.circle", action: clearFilters)
            }
            Divider()
            Button("Proyectos…", systemImage: "folder") { sheet = .labels(.projects) }
            Button("Etiquetas…", systemImage: "tag") { sheet = .labels(.tags) }
            if columns.count < KanbanLimits.columns {
                Button("Nueva columna", systemImage: "rectangle.stack.badge.plus") { editColumnName(nil) }
            } else {
                Text("El tablero ya tiene el máximo de \(KanbanLimits.columns) columnas")
            }
            Divider()
            Button("Tareas archivadas", systemImage: "archivebox") { sheet = .archived }
        }
        .disabled(tasks.board == nil)
    }

    // MARK: Columnas

    private var columnNameShown: Binding<Bool> {
        Binding(get: { columnName != nil }, set: { if !$0 { columnName = nil } })
    }

    private var deletingShown: Binding<Bool> {
        Binding(get: { deletingColumn != nil }, set: { if !$0 { deletingColumn = nil } })
    }

    private func editColumnName(_ column: KanbanColumn?) {
        columnNameText = column?.name ?? ""
        columnName = ColumnNameEdit(columnID: column?.id)
    }

    private func saveColumnName(_ edit: ColumnNameEdit) {
        let name = String(columnNameText.trimmingCharacters(in: .whitespacesAndNewlines).prefix(KanbanLimits.columnName))
        guard !name.isEmpty else { return }
        if let id = edit.columnID {
            tasks.renameColumn(id, name: name)
        } else if tasks.addColumn(name: name) == nil {
            tasks.notify("El tablero ya tiene el máximo de \(KanbanLimits.columns) columnas", style: .warning)
        }
    }

    private func deleteColumnMessage(_ column: KanbanColumn) -> String {
        let count = tasks.cards(in: column.id).count
        if count == 0 { return "La columna está vacía, así que no se mueve ninguna tarea." }
        return count == 1 ? "Su tarea se moverá a la columna que elijas." : "Sus \(count) tareas se moverán a la columna que elijas."
    }

    @ViewBuilder
    private func deleteColumnActions(_ column: KanbanColumn) -> some View {
        if tasks.cards(in: column.id).isEmpty {
            Button("Eliminar columna", role: .destructive) { tasks.deleteColumn(column.id, moveTo: nil) }
        } else {
            ForEach(columns.filter { $0.id != column.id }) { target in
                Button("Mover a «\(target.name)» y eliminar", role: .destructive) {
                    tasks.deleteColumn(column.id, moveTo: target.id)
                }
            }
        }
        Button("Cancelar", role: .cancel) {}
    }

    // MARK: Acciones

    private var movingShown: Binding<Bool> {
        Binding(get: { moving != nil }, set: { if !$0 { moving = nil } })
    }

    private func submitQuickAdd(_ column: KanbanColumn) {
        let title = quickTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { return }
        let last = tasks.cards(in: column.id).last
        Task {
            let card = await tasks.createCard(KanbanCardDraft(
                title: title, columnId: column.id, description: "", priority: KanbanPriority.normal.rawValue,
                dueDate: nil, assigneeId: nil, assigneeName: nil,
                id: KanbanEngine.newID(), afterId: last?.id, projectId: filteredProjectID
            ))
            if card != nil {
                moved += 1
                AccessibilityNotification.Announcement("Tarea agregada en «\(column.name)».").post()
            }
        }
        // Como la web: el campo queda listo para otra.
        quickTitle = ""
        quickFocused = true
    }

    private func moveToEnd(_ card: KanbanCard, _ column: KanbanColumn) {
        let last = tasks.cards(in: column.id).filter { $0.id != card.id }.last
        tasks.moveCard(card.id, toColumn: column.id, afterId: last?.id, beforeId: nil)
        announceMove(card, column)
    }

    /// Reordenar dentro de la columna visible (acciones de accesibilidad y menú).
    private func reorder(_ card: KanbanCard, in column: KanbanColumn, list: [KanbanCard], to index: Int) {
        let neighbors = KanbanEngine.neighbors(in: list, at: index, moving: card.id)
        tasks.moveCard(card.id, toColumn: column.id, afterId: neighbors.afterId, beforeId: neighbors.beforeId)
        moved += 1
        AccessibilityNotification.Announcement("Tarea #\(card.number.map(String.init) ?? "") en la posición \(index + 1) de \(list.count).").post()
    }

    /// Soltar una tarjeta arrastrada en `index` de la lista visible de `column`.
    private func drop(_ items: [String], into column: KanbanColumn, list: [KanbanCard], at index: Int) -> Bool {
        guard let id = items.lazy.compactMap(TasksBoardLogic.cardID(fromDrag:)).first, let card = tasks.card(id) else { return false }
        var target = index
        if let source = list.firstIndex(where: { $0.id == id }) {
            if source < index { target -= 1 }
            if source == target { return false }
        }
        let neighbors = KanbanEngine.neighbors(in: list, at: target, moving: id)
        tasks.moveCard(id, toColumn: column.id, afterId: neighbors.afterId, beforeId: neighbors.beforeId)
        if card.columnId != column.id {
            announceMove(card, column, dropped: true)
        } else {
            moved += 1
        }
        return true
    }

    private func announceMove(_ card: KanbanCard, _ column: KanbanColumn, dropped: Bool = false) {
        moved += 1
        if column.isDone == true && card.columnId != column.id { completed += 1 }
        let number = card.number.map { "#\($0) " } ?? ""
        let message = dropped
            ? "Soltaste la tarea \(number)«\(card.displayTitle)» en la columna «\(column.name)»."
            : "Movida a «\(column.name)»."
        AccessibilityNotification.Announcement(message).post()
    }

    private func archive(_ card: KanbanCard) {
        Task { await tasks.archiveCard(id: card.id) }
    }
}

// MARK: Tipos del tablero

private struct NewTaskTarget: Identifiable {
    let id = UUID()
    let columnID: String?
    var projectID: String? = nil
}

private enum BoardSheet: Identifiable {
    case labels(KanbanLabelKind)
    case archived

    var id: String {
        switch self {
        case .labels(let kind): "labels-\(kind.rawValue)"
        case .archived: "archived"
        }
    }
}

private struct ColumnNameEdit: Identifiable {
    let id = UUID()
    let columnID: String?
    var title: String { columnID == nil ? "Nueva columna" : "Renombrar columna" }
}

/// Reglas del tablero que comparten la lista y el detalle.
enum TasksBoardLogic {
    /// Columnas en el orden del tablero (position; si falta, el del servidor).
    static func columns(_ board: KanbanBoard) -> [KanbanColumn] {
        board.columns.enumerated()
            .sorted { a, b in
                let pa = a.element.position ?? a.offset, pb = b.element.position ?? b.offset
                return pa != pb ? pa < pb : a.offset < b.offset
            }
            .map { $0.element }
    }

    /// Como la web: por rank y luego id.
    static func ordered(_ cards: [KanbanCard]) -> [KanbanCard] {
        cards.sorted(by: KanbanOrder.precedes)
    }

    static func isDone(_ card: KanbanCard, board: KanbanBoard?) -> Bool {
        guard let done = board?.doneColumnID else { return false }
        return card.columnId == done
    }

    /// Vencida: la fecha ya pasó y la tarea no está en «Hecho».
    static func isOverdue(_ card: KanbanCard, board: KanbanBoard?, today: String) -> Bool {
        guard let due = TasksDue.valid(card.dueDate) else { return false }
        return due < today && !isDone(card, board: board)
    }

    static func label(_ show: KanbanEngine.Filter.Show) -> String {
        switch show {
        case .all: "Todas"
        case .mine: "Mías"
        case .overdue: "Vencidas"
        }
    }

    /// Lo que viaja al arrastrar una tarjeta (texto con prefijo propio).
    static let dragPrefix = "bardo-kanban-card:"
    static func dragPayload(_ id: String) -> String { dragPrefix + id }
    static func cardID(fromDrag text: String) -> String? {
        guard text.hasPrefix(dragPrefix) else { return nil }
        let id = String(text.dropFirst(dragPrefix.count))
        return id.isEmpty ? nil : id
    }
}

/// Fechas límite como la web (formatDueDate): «Hoy», «Mañana», «Ayer» o «12 dic».
enum TasksDue {
    static func valid(_ iso: String?) -> String? {
        KanbanDates.isISODate(iso) ? iso : nil
    }

    /// El día civil como fecha local (al mediodía, para no saltar de día).
    static func date(_ iso: String) -> Date? {
        let parts = iso.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return Calendar.current.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12))
    }

    /// Día civil elegido en un selector (que usa el calendario del dispositivo).
    static func iso(_ date: Date) -> String {
        let parts = Calendar.current.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 1970, parts.month ?? 1, parts.day ?? 1)
    }

    /// «12 dic», o «12 dic 2027» si es de otro año.
    static func day(_ iso: String, today: String) -> String {
        guard let date = date(iso) else { return iso }
        return iso.prefix(4) == today.prefix(4) || today.isEmpty ? BardoDates.shortDay(date) : BardoDates.dayMonthYear(date)
    }

    static func relative(_ iso: String, today: String) -> String {
        if iso == today { return "Hoy" }
        if iso == BardoDates.addDays(today, 1) { return "Mañana" }
        if iso == BardoDates.addDays(today, -1) { return "Ayer" }
        return day(iso, today: today)
    }
}

// MARK: Fila de tarjeta

/// Resumen de una tarea en su columna, con la misma información que la tarjeta de la web.
struct KanbanCardRow: View {
    let card: KanbanCard
    let board: KanbanBoard?
    let today: String
    var avatarURL: URL? = nil

    @Environment(\.dynamicTypeSize) private var typeSize

    private var isDone: Bool { TasksBoardLogic.isDone(card, board: board) }
    private var tags: [KanbanTag] { (card.tagIds ?? []).compactMap { board?.tag($0) } }

    var body: some View {
        let flow = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(alignment: .center, spacing: 8))
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 6) {
                if let project = board?.project(card.projectId) {
                    TaskProjectChip(project: project)
                }
                if !tags.isEmpty {
                    flow {
                        ForEach(tags.prefix(3)) { TaskTagChip(tag: $0) }
                        if tags.count > 3 {
                            Text("+\(tags.count - 3)")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .accessibilityLabel("\(tags.count - 3) etiquetas más")
                        }
                    }
                }
                Text(card.displayTitle)
                    .font(.body.weight(.medium))
                    .foregroundStyle(isDone ? Color.secondary : Color.primary)
                    // Como la web, hasta 3 líneas; con texto de accesibilidad, completo.
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 3)
                flow {
                    meta
                    // Con texto de accesibilidad el avatar baja aquí: a un costado
                    // angostaba el título hasta cortar las palabras.
                    if typeSize.isAccessibilitySize, let assignee = card.assignee {
                        TaskAssigneeAvatar(id: assignee.id, name: assignee.name, url: avatarURL)
                    }
                }
            }
            Spacer(minLength: 0)
            if !typeSize.isAccessibilitySize, let assignee = card.assignee {
                TaskAssigneeAvatar(id: assignee.id, name: assignee.name, url: avatarURL)
            }
        }
        .padding(.vertical, 2)
        .opacity(card.number == nil ? 0.75 : 1)
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private var meta: some View {
        if let number = card.number {
            Text("#\(number)")
                .font(.subheadline)
                .monospacedDigit()
                .foregroundStyle(.secondary)
        } else {
            // Alta que aún no llega al servidor.
            Image(systemName: "icloud.and.arrow.up")
                .font(.caption)
                .foregroundStyle(.secondary)
                .accessibilityLabel("Sin guardar todavía")
        }
        if card.priorityLevel == .high || card.priorityLevel == .urgent {
            TaskPriorityBadge(priority: card.priorityLevel)
        }
        if let due = TasksDue.valid(card.dueDate) {
            dueChip(due)
        }
        if let progress = card.subtaskProgress {
            HStack(spacing: 3) {
                Image(systemName: "checklist")
                    .accessibilityHidden(true)
                Text("\(progress.done)/\(progress.total)")
                    .monospacedDigit()
            }
            .font(.caption)
            .foregroundStyle(progress.done == progress.total ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Subtareas: \(progress.done) de \(progress.total)")
        }
        if let count = card.docIds?.count, count > 0 {
            Image(systemName: "doc.text")
                .font(.caption)
                .foregroundStyle(.secondary)
                .accessibilityLabel(count == 1 ? "1 documento enlazado" : "\(count) documentos enlazados")
        }
        if card.threadId != nil {
            Image(systemName: "bubble.left.and.bubble.right")
                .font(.caption)
                .foregroundStyle(.secondary)
                .accessibilityLabel("Tiene hilo en Discord")
        }
    }

    private func dueChip(_ due: String) -> some View {
        let overdue = !isDone && !today.isEmpty && due < today
        let dueToday = !isDone && due == today
        let color: Color = overdue ? .red : dueToday ? .orange : .secondary
        let text = TasksDue.relative(due, today: today)
        return HStack(spacing: 3) {
            Image(systemName: "calendar")
                .accessibilityHidden(true)
            Text(text)
        }
        .font(.caption.weight(overdue || dueToday ? .semibold : .regular))
        .foregroundStyle(color)
        .padding(.horizontal, overdue || dueToday ? 6 : 0)
        .padding(.vertical, overdue || dueToday ? 2 : 0)
        .background(overdue || dueToday ? color.opacity(0.14) : .clear, in: .capsule)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(overdue ? "Vencida: \(text)" : "Vence: \(text)")
    }
}

/// Cabecera de columna: nombre y total sin filtrar, con el check en «Hecho».
private struct TaskColumnHeader: View {
    let column: KanbanColumn
    let count: Int

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            if column.isDone == true {
                Image(systemName: "checkmark.circle")
                    .foregroundStyle(.secondary)
            }
            Text(column.name)
            Text("\(count)")
                .monospacedDigit()
                .foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(column.isDone == true ? "Columna «Hecho», " : "")\(column.name), \(count == 1 ? "1 tarea" : "\(count) tareas")")
        .accessibilityAddTraits(.isHeader)
    }
}

// MARK: Piezas compartidas con el detalle

/// Etiqueta del tablero: punto de color y nombre, con borde redondeado.
struct TaskTagChip: View {
    let tag: KanbanTag
    @ScaledMetric(relativeTo: .caption) private var dot: CGFloat = 7

    var body: some View {
        HStack(spacing: 4) {
            Circle()
                .fill(Color(tasksHex: tag.color) ?? Color.secondary)
                .frame(width: dot, height: dot)
                .accessibilityHidden(true)
            Text(tag.name)
                .lineLimit(1)
        }
        .font(.caption)
        .foregroundStyle(.secondary)
        .padding(.horizontal, 7)
        .padding(.vertical, 2)
        .overlay(Capsule().strokeBorder(.separator))
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Etiqueta \(tag.name)")
    }
}

/// Proyecto de la tarea: carpeta en su color y nombre, sin borde.
struct TaskProjectChip: View {
    let project: KanbanProject

    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: "folder.fill")
                .foregroundStyle(Color(tasksHex: project.color) ?? Color.secondary)
                .accessibilityHidden(true)
            Text(project.name)
                .lineLimit(1)
        }
        .font(.caption.weight(.medium))
        .foregroundStyle(.secondary)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Proyecto \(project.name)")
    }
}

/// «Alta» en naranja y «Urgente» en rojo; Baja y Normal no se marcan en la tarjeta.
struct TaskPriorityBadge: View {
    let priority: KanbanPriority

    var body: some View {
        let color: Color = priority == .urgent ? .red : priority == .high ? .orange : .secondary
        Text(priority.label)
            .font(.caption.weight(.semibold))
            .foregroundStyle(color)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(color.opacity(0.14), in: .capsule)
            .accessibilityLabel("Prioridad \(priority.label)")
    }
}

/// Foto o iniciales de la persona responsable (color por id, como la web).
struct TaskAssigneeAvatar: View {
    var id: String? = nil
    let name: String?
    var url: URL? = nil

    var body: some View {
        PersonAvatar(id: id, name: name, url: url, side: 26)
            .accessibilityHidden(false)
            .accessibilityLabel("Responsable: \(name ?? "sin nombre")")
    }
}

extension Color {
    /// Colores del tablero: hex (#5865F2) o el nombre de los 8 colores de la web.
    init?(tasksHex value: String?) {
        guard let color = KanbanColor.named(value) else {
            guard var hex = value?.trimmingCharacters(in: .whitespaces).lowercased(), !hex.isEmpty else { return nil }
            if hex.hasPrefix("#") { hex.removeFirst() }
            guard hex.count == 6, let rgb = UInt64(hex, radix: 16) else { return nil }
            self.init(red: Double((rgb >> 16) & 0xFF) / 255, green: Double((rgb >> 8) & 0xFF) / 255, blue: Double(rgb & 0xFF) / 255)
            return
        }
        let rgb = UInt64(color.hex, radix: 16) ?? 0
        self.init(red: Double((rgb >> 16) & 0xFF) / 255, green: Double((rgb >> 8) & 0xFF) / 255, blue: Double(rgb & 0xFF) / 255)
    }
}

/// Esqueleto mientras carga el tablero.
private extension KanbanCard {
    static let tasksPlaceholder = KanbanCard(id: "p", number: 12, columnId: nil, title: "Título de una tarea del canal", assignee: nil, dueDate: nil, archivedAt: nil)
}

#if DEBUG
#Preview("Tareas") {
    ChannelPreview { TasksBoardView() }
}

#Preview("Tareas · texto AX5") {
    ChannelPreview { TasksBoardView() }
        .dynamicTypeSize(.accessibility5)
}

#Preview("Tareas · vacío") {
    ChannelPreview(PreviewData.anuncios) { TasksBoardView() }
}
#endif

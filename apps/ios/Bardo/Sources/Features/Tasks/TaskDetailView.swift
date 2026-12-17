import SwiftUI

/// Detalle de una tarea, editable como el diálogo de la web (KanbanCardDialog.jsx):
/// cada cambio se ve al instante y se guarda solo (los textos, 800 ms después
/// de dejar de escribir). Lee la tarjeta viva del canal; si no está en el
/// tablero (enlace a una archivada), la pide por id.
struct TaskDetailView: View {
    let cardID: String

    @Environment(ChannelSpace.self) private var space
    @Environment(TasksStore.self) private var tasks
    @Environment(DocsStore.self) private var docs
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.openURL) private var openURL

    @State private var title = ""
    @State private var details = ""
    @State private var newSubtask = ""
    @State private var pickingDate = false
    @State private var finished = 0
    @State private var changed = 0
    @State private var remote: RemoteState = .idle
    @State private var creatingThread = false
    @State private var resending = false
    @State private var linkingDocs = false
    @State private var creatingLabel: KanbanLabelKind?
    @State private var labelName = ""
    @FocusState private var focus: Field?

    private enum Field: Hashable { case title, details, subtask }

    /// Tarjeta pedida por id cuando no está en el tablero (archivada o de otro canal).
    private enum RemoteState: Equatable {
        case idle, loading, archived(KanbanCard), missing(String), failed(BardoError)
    }

    /// La tarjeta activa, o nil si se archivó o no está en el tablero.
    private var card: KanbanCard? {
        guard let card = tasks.card(cardID), card.archivedAt == nil else { return nil }
        return card
    }

    var body: some View {
        Group {
            if let card {
                form(card)
            } else {
                unavailable
            }
        }
        .loadingTransition(card == nil)
        .navigationTitle(card?.number.map { "Tarea #\($0)" } ?? "Tarea")
        .navigationBarTitleDisplayMode(.inline)
        .navigationSubtitle(tasks.status.text ?? "")
        .kanbanLive(tasks, userID: session.user?.id)
        .toastHost()
        // Handoff: el mismo enlace que «Compartir enlace».
        .bardoHandoff(.task(cardID), title: card?.displayTitle)
        .sensoryFeedback(.success, trigger: finished)
        .sensoryFeedback(.selection, trigger: changed)
        .onDisappear { tasks.flushNow() }
        // También cuando la tarjeta desaparece del tablero mientras está abierta
        // (otra persona la archivó): así se ve «está archivada» y no «no existe».
        .task(id: LookUpKey(loaded: tasks.loaded, present: card != nil)) { await lookUpIfNeeded() }
    }

    // MARK: Sin tarjeta en el tablero

    @ViewBuilder
    private var unavailable: some View {
        switch (tasks.kanban, remote) {
        case (.loading, _), (_, .loading):
            // Esqueleto con la forma del detalle: título, estado y campos.
            SkeletonForm(sections: 3, rowsPerSection: 3, label: "Cargando tarea…")
        case (.failed(let error), _) where remote == .idle:
            ContentUnavailableView {
                Label("No se pudieron cargar las tareas", systemImage: "exclamationmark.triangle")
            } description: {
                Text(error.status == 403 ? (error.message ?? "No tienes acceso a este canal.") : "Revisa tu conexión e inténtalo de nuevo.")
            } actions: {
                Button("Reintentar") { Task { await tasks.reload() } }
                    .buttonStyle(.glassProminent)
            }
        case (_, .archived(let archived)):
            ContentUnavailableView {
                Label(archived.number.map { "La tarea #\($0) está archivada" } ?? "La tarea está archivada", systemImage: "archivebox")
            } description: {
                Text("Puedes restaurarla aquí o desde «Tareas archivadas», en el menú del tablero.")
            } actions: {
                Button("Restaurar") {
                    guard tasks.restoreCard(archived) else { return }
                    remote = .idle
                    finished += 1
                }
                .buttonStyle(.glassProminent)
            }
        case (_, .failed(let error)):
            ContentUnavailableView {
                Label("No se pudo abrir la tarea", systemImage: "exclamationmark.triangle")
            } description: {
                Text(error.errorDescription ?? "")
            } actions: {
                Button("Reintentar") { Task { await lookUp() } }
                    .buttonStyle(.glassProminent)
            }
        case (_, .missing(let message)):
            ContentUnavailableView(message, systemImage: ChannelTab.tasks.symbol)
        default:
            ContentUnavailableView("Esa tarea ya no existe en este canal.", systemImage: ChannelTab.tasks.symbol)
        }
    }

    private struct LookUpKey: Hashable {
        let loaded: Bool
        let present: Bool
    }

    private func lookUpIfNeeded() async {
        if card != nil {
            // Volvió al tablero (restaurada): si vuelve a desaparecer, se busca de nuevo.
            if remote != .idle && remote != .loading { remote = .idle }
            return
        }
        guard tasks.loaded else { return }
        // Recién archivada desde aquí mismo: la vista se cierra, no hay nada que buscar.
        if tasks.justArchivedID == cardID { return }
        guard remote == .idle else { return }
        await lookUp()
    }

    private func lookUp() async {
        remote = .loading
        do {
            let found = try await tasks.fetchCard(cardID)
            remote = found.archivedAt != nil ? .archived(found) : .idle
        } catch {
            let failure = error.asBardoError
            if failure.status == 404 {
                remote = .missing("Esa tarea ya no existe en este canal.")
            } else if failure.status == 410, let archived = failure.currentCard {
                remote = .archived(archived)
            } else {
                remote = .failed(failure)
            }
        }
    }

    // MARK: Formulario

    private func form(_ card: KanbanCard) -> some View {
        let board = tasks.board
        let today = space.today()
        let isDone = TasksBoardLogic.isDone(card, board: board)
        return Form {
            headerSection(card, board: board)

            Section("Título") {
                TextField("Título de la tarea", text: $title, axis: .vertical)
                    .font(.body.weight(.semibold))
                    .lineLimit(1...5)
                    .focused($focus, equals: .title)
                    .submitLabel(.done)
                    .accessibilityLabel("Título de la tarea")
            }

            Section {
                assigneeRow(card)
                dueRows(card, today: today, isDone: isDone)
                projectRow(card, board: board)
            }

            noticeSection(card)

            Section("Prioridad") {
                priorityPicker(card)
            }

            tagsSection(card, board: board)

            Section("Descripción") {
                TextField("Contexto, criterios de aceptación, enlaces…", text: $details, axis: .vertical)
                    .lineLimit(3...12)
                    .focused($focus, equals: .details)
                    .accessibilityLabel("Descripción")
            }

            subtasksSection(card)
            documentsSection(card)
            threadSection(card)

            if let footer = footerText(card) {
                Section {
                } footer: {
                    Text(footer)
                }
            }
        }
        .onChange(of: card.title, initial: true) {
            if focus != .title { title = card.title ?? "" }
        }
        .onChange(of: card.description, initial: true) {
            if focus != .details { details = card.description ?? "" }
        }
        .onChange(of: focus) { old, _ in
            if old == .title, title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                // Un título vacío no se guarda: vuelve al anterior.
                title = card.title ?? ""
            }
            if old == .title || old == .details { tasks.flushNow() }
        }
        .onChange(of: title) {
            // El título es de una línea, como en la web: Intro confirma.
            if title.contains("\n") {
                title = title.replacingOccurrences(of: "\n", with: " ")
                focus = nil
            }
            if KanbanText.exceeds(title, KanbanLimits.title) { title = KanbanText.clip(title, KanbanLimits.title) }
            guard focus == .title else { return }
            let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty, trimmed != card.title { tasks.patchCard(card.id, ["title": .string(trimmed)]) }
        }
        .onChange(of: details) {
            if KanbanText.exceeds(details, KanbanLimits.description) { details = KanbanText.clip(details, KanbanLimits.description) }
            guard focus == .details, details != (card.description ?? "") else { return }
            tasks.patchCard(card.id, ["description": .string(details)])
        }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                ShareLink(item: TasksRoute.shareURL(card: card, channel: space.channel),
                          message: Text(TasksRoute.shareMessage(card))) {
                    Label("Compartir enlace", systemImage: "square.and.arrow.up")
                }
                .disabled(card.number == nil)
            }
            ToolbarItem(placement: .topBarTrailing) {
                Menu("Más acciones de la tarea", systemImage: "ellipsis") {
                    if card.assignee != nil {
                        // Como el menú «⋯» de la web: volver a avisar a la persona responsable.
                        Button("Reenviar aviso", systemImage: "bell.badge") { resend(card) }
                            .disabled(resending || card.number == nil)
                    }
                    Button("Archivar tarea", systemImage: "archivebox", role: .destructive) { archive(card) }
                }
            }
        }
        .sheet(isPresented: $linkingDocs) {
            KanbanDocPicker(card: card)
        }
        .alert(creatingLabel == .projects ? "Nuevo proyecto" : "Nueva etiqueta", isPresented: creatingLabelShown) {
            TextField("Nombre", text: $labelName)
            Button(creatingLabel == .projects ? "Crear y asignar" : "Crear y aplicar") { createLabel(card) }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text("Hasta \(TasksStore.nameLimit(creatingLabel ?? .tags)) caracteres.")
        }
    }

    // MARK: Secciones

    private func headerSection(_ card: KanbanCard, board: KanbanBoard?) -> some View {
        let columns = board.map(TasksBoardLogic.columns) ?? []
        let current = board?.columnName(card.columnId) ?? ""
        let currentName = current.isEmpty ? "Sin columna" : current
        return Section {
            LabeledContent {
                Menu {
                    Section("Mover a") {
                        ForEach(columns) { column in
                            Button {
                                move(card, to: column)
                            } label: {
                                if column.id == card.columnId {
                                    Label(column.name, systemImage: "checkmark")
                                } else {
                                    Text(column.name)
                                }
                            }
                            .disabled(column.id == card.columnId)
                        }
                    }
                } label: {
                    HStack(spacing: 4) {
                        if TasksBoardLogic.isDone(card, board: board) {
                            Image(systemName: "checkmark.circle")
                                .accessibilityHidden(true)
                        }
                        Text(currentName)
                        Image(systemName: "chevron.up.chevron.down")
                            .imageScale(.small)
                            .accessibilityHidden(true)
                    }
                }
                .accessibilityLabel("Columna: \(currentName)")
                .accessibilityHint("Mover a otra columna")
            } label: {
                if let number = card.number {
                    Text("#\(number)")
                        .font(.headline)
                        .monospacedDigit()
                } else {
                    Label("Sin guardar todavía", systemImage: "icloud.and.arrow.up")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
            }
        }
    }

    private func assigneeRow(_ card: KanbanCard) -> some View {
        let selection = Binding<[DiscordMember]>(
            get: {
                guard let assignee = card.assignee else { return [] }
                return [PeopleDirectory.for(space).member(assignee.id)
                        ?? DiscordMember(id: assignee.id, username: nil, globalName: assignee.name, tag: nil, roles: nil, avatar: nil)]
            },
            set: { people in setAssignee(people.first, card: card) }
        )
        let name = card.assignee.map { $0.id == session.user?.id ? "Tú" : ($0.name ?? "Sin nombre") } ?? "Sin responsable"
        return NavigationLink {
            PeoplePicker(title: "Responsable", selection: selection)
        } label: {
            LabeledContent {
                HStack(spacing: 8) {
                    if let assignee = card.assignee {
                        TaskAssigneeAvatar(id: assignee.id, name: assignee.name, url: PeopleDirectory.for(space).avatarURL(assignee.id))
                            .accessibilityHidden(true)
                    }
                    Text(name)
                }
            } label: {
                Text("Responsable")
            }
        }
        .accessibilityLabel("Responsable: \(name)")
    }

    @ViewBuilder
    private func dueRows(_ card: KanbanCard, today: String, isDone: Bool) -> some View {
        if let due = TasksDue.valid(card.dueDate), let date = TasksDue.date(due) {
            let overdue = !isDone && due < today
            DatePicker(selection: Binding(get: { date }, set: { setDue($0, card: card) }), displayedComponents: .date) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Fecha límite")
                    if overdue {
                        Text("Vencida · \(TasksDue.day(due, today: today))")
                            .font(.subheadline)
                            .foregroundStyle(.red)
                    } else if due == today || due == BardoDates.addDays(today, 1) {
                        Text(TasksDue.relative(due, today: today))
                            .font(.subheadline)
                            .foregroundStyle(due == today && !isDone ? Color.orange : Color.secondary)
                    }
                }
            }
            Button("Quitar fecha", role: .destructive) {
                tasks.patchCard(card.id, ["dueDate": .null])
                changed += 1
            }
        } else {
            Button {
                withAnimation { pickingDate.toggle() }
            } label: {
                LabeledContent("Fecha límite", value: "Sin fecha")
            }
            .foregroundStyle(.primary)
            .accessibilityHint("Elegir una fecha límite")
            if pickingDate {
                DatePicker("Fecha límite", selection: Binding(
                    get: { TasksDue.date(today) ?? .now },
                    set: { setDue($0, card: card) }
                ), displayedComponents: .date)
                .datePickerStyle(.graphical)
                .labelsHidden()
                Button("Hoy") {
                    if let date = TasksDue.date(today) { setDue(date, card: card) }
                }
            }
        }
    }

    private func projectRow(_ card: KanbanCard, board: KanbanBoard?) -> some View {
        let projects = board?.projects ?? []
        let canCreate = projects.count < KanbanLimits.projects
        return LabeledContent("Proyecto") {
            Menu {
                Picker("Proyecto", selection: Binding(
                    get: { card.projectId },
                    set: { id in
                        guard id != card.projectId else { return }
                        tasks.patchCard(card.id, ["projectId": id.map(KanbanJSON.string) ?? .null])
                        changed += 1
                    }
                )) {
                    Text("Sin proyecto").tag(String?.none)
                    ForEach(projects) { project in
                        Text(project.name).tag(String?.some(project.id))
                    }
                }
                Divider()
                if canCreate {
                    Button("Crear y asignar…", systemImage: "folder.badge.plus") {
                        labelName = ""
                        creatingLabel = .projects
                    }
                } else {
                    Text("Máximo \(KanbanLimits.projects) proyectos por tablero")
                }
            } label: {
                if let project = board?.project(card.projectId) {
                    TaskProjectChip(project: project)
                } else {
                    Text("Sin proyecto")
                }
            }
        }
    }

    @ViewBuilder
    private func priorityPicker(_ card: KanbanCard) -> some View {
        let selection = Binding(
            get: { card.priorityLevel },
            set: { (new: KanbanPriority) in
                guard new != card.priorityLevel else { return }
                tasks.patchCard(card.id, ["priority": .string(new.rawValue)])
                changed += 1
            }
        )
        // Con texto de accesibilidad el segmentado cortaría las palabras: pasa a menú.
        if typeSize.isAccessibilitySize {
            Picker("Prioridad", selection: selection) {
                ForEach(KanbanPriority.allCases) { Text($0.label).tag($0) }
            }
            .pickerStyle(.menu)
        } else {
            Picker("Prioridad", selection: selection) {
                ForEach(KanbanPriority.allCases) { Text($0.label).tag($0) }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
        }
    }

    private func tagsSection(_ card: KanbanCard, board: KanbanBoard?) -> some View {
        let applied = (card.tagIds ?? []).compactMap { board?.tag($0) }
        let boardTags = board?.tags ?? []
        return Section("Etiquetas") {
            ForEach(applied) { tag in
                HStack {
                    TaskTagChip(tag: tag)
                    Spacer(minLength: 8)
                    Button {
                        toggleTag(tag.id, card: card)
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.borderless)
                    .accessibilityLabel("Quitar etiqueta \(tag.name)")
                }
            }
            Menu {
                ForEach(boardTags) { tag in
                    let on = card.tagIds?.contains(tag.id) == true
                    Toggle(tag.name, isOn: Binding(
                        get: { on },
                        set: { _ in toggleTag(tag.id, card: card) }
                    ))
                    .disabled(!on && applied.count >= KanbanLimits.tags)
                }
                Divider()
                if boardTags.count < KanbanLimits.tags {
                    Button("Crear y aplicar…", systemImage: "plus") {
                        labelName = ""
                        creatingLabel = .tags
                    }
                } else {
                    Text("Máximo \(KanbanLimits.tags) etiquetas por tablero")
                }
            } label: {
                Label(boardTags.isEmpty ? "Crear etiqueta" : "Etiqueta", systemImage: "tag")
            }
        }
    }

    private func subtasksSection(_ card: KanbanCard) -> some View {
        let subtasks = card.subtasks ?? []
        let full = subtasks.count >= KanbanLimits.subtasks
        let canAdd = !newSubtask.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !full
        let placeholder: String = full ? "Máximo \(KanbanLimits.subtasks) subtareas" : "Agregar subtarea"
        return Section {
            ForEach(subtasks) { subtask in
                Button {
                    toggleSubtask(subtask.id, card: card)
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: subtask.done ? "checkmark.circle.fill" : "circle")
                            .font(.title3)
                            .foregroundStyle(subtask.done ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
                            .accessibilityHidden(true)
                        Text(subtask.text)
                            .strikethrough(subtask.done)
                            .foregroundStyle(subtask.done ? Color.secondary : Color.primary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                .accessibilityLabel(subtask.text)
                .accessibilityValue(subtask.done ? "Hecha" : "Pendiente")
                .accessibilityAddTraits(.isToggle)
            }
            .onDelete { offsets in
                var next = subtasks
                next.remove(atOffsets: offsets)
                setSubtasks(next, card: card)
            }
            .onMove { from, to in
                var next = subtasks
                next.move(fromOffsets: from, toOffset: to)
                setSubtasks(next, card: card)
            }

            HStack {
                TextField(placeholder, text: $newSubtask)
                    .focused($focus, equals: .subtask)
                    .submitLabel(.done)
                    .onSubmit { addSubtask(card) }
                    .disabled(full)
                Button("Agregar") { addSubtask(card) }
                    .buttonStyle(.borderless)
                    .disabled(!canAdd)
            }
        } header: {
            HStack {
                Text("Subtareas")
                Spacer()
                if let progress = card.subtaskProgress {
                    Text("\(progress.done) de \(progress.total)")
                        .monospacedDigit()
                }
            }
        }
    }

    private func documentsSection(_ card: KanbanCard) -> some View {
        let ids = card.docIds ?? []
        let documents = docs.documents.value ?? []
        return Section {
            ForEach(ids, id: \.self) { id in
                Group {
                    if let document = documents.first(where: { $0.id == id }) {
                        NavigationLink(value: ChannelDestination.document(id)) {
                            Label(document.displayTitle, systemImage: "doc.text")
                        }
                    } else {
                        Label("Documento no disponible", systemImage: "doc.text")
                            .foregroundStyle(.secondary)
                    }
                }
                .swipeActions {
                    Button("Quitar", systemImage: "link.badge.minus", role: .destructive) {
                        tasks.patchCard(card.id, ["docIds": .array(ids.filter { $0 != id }.map(KanbanJSON.string))])
                        changed += 1
                    }
                }
            }
            if ids.count >= KanbanLimits.docs {
                Text("Máximo \(KanbanLimits.docs) documentos")
                    .foregroundStyle(.secondary)
            } else {
                Button("Enlazar documento", systemImage: "link") { linkingDocs = true }
            }
        } header: {
            Text("Documentos")
        }
    }

    @ViewBuilder
    private func threadSection(_ card: KanbanCard) -> some View {
        let capabilities = tasks.capabilities
        Section {
            if let thread = card.threadId {
                if let url = URL(string: "https://discord.com/channels/\(space.channel.guildId)/\(thread)") {
                    Link(destination: url) {
                        Label("Ver hilo en Discord", systemImage: "bubble.left.and.bubble.right")
                    }
                }
            } else if capabilities?.threadsSupported == false {
                Text("Los hilos solo se pueden crear en canales de texto, no en canales de voz.")
                    .foregroundStyle(.secondary)
            } else if capabilities?.canCreateThreads == false {
                Text("Bardo necesita estos permisos en el canal: \(permissionsText(capabilities)). Pídeselos a quien administra el servidor.")
                    .foregroundStyle(.secondary)
            } else if creatingThread || card.threadPending == true {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small)
                    Text("Creando hilo…")
                }
                .accessibilityElement(children: .combine)
            } else {
                Button("Crear hilo en Discord", systemImage: "bubble.left.and.bubble.right") { openThread(card) }
                    .disabled(card.number == nil)
            }
        } header: {
            Text("Conversación")
        } footer: {
            if card.number == nil && card.threadId == nil {
                Text("Podrás crear el hilo cuando la tarea se guarde.")
            }
        }
    }

    private func permissionsText(_ capabilities: KanbanCapabilities?) -> String {
        let missing = capabilities?.missingPermissions ?? []
        return missing.isEmpty ? "Crear hilos públicos" : missing.joined(separator: ", ")
    }

    @ViewBuilder
    private func noticeSection(_ card: KanbanCard) -> some View {
        let problems = Self.noticeProblems(card)
        if !problems.isEmpty, card.assignee != nil {
            Section {
                ForEach(problems, id: \.self) { problem in
                    Label(problem, systemImage: "exclamationmark.bubble")
                        .foregroundStyle(.orange)
                }
                Button(resending ? "Reenviando el aviso…" : "Reenviar aviso", systemImage: "arrow.clockwise") { resend(card) }
                    .disabled(resending || card.number == nil)
            }
        }
    }

    private static let noticeErrors: [String: String] = [
        "missing_permissions": "Bardo no tiene permiso para enviar mensajes en este canal.",
        "dm_closed": "La persona tiene cerrados los mensajes directos.",
        "rate_limited": "Discord pidió esperar un momento.",
        "discord_unavailable": "Discord no respondió.",
        "bot_not_configured": "El bot de Bardo no está configurado.",
    ]

    /// Avisos de asignación que fallaron (KanbanCardDialog.jsx).
    static func noticeProblems(_ card: KanbanCard) -> [String] {
        var problems: [String] = []
        if let channel = card.notifications?.channel, channel.status == "failed" {
            problems.append("No se pudo avisar en el canal. \(noticeErrors[channel.errorCode ?? ""] ?? "Discord rechazó el mensaje.")")
        }
        if let dm = card.notifications?.dm, dm.status == "failed" {
            problems.append("No se pudo enviar el mensaje directo a la persona responsable. \(noticeErrors[dm.errorCode ?? ""] ?? "Discord rechazó el mensaje.")")
        }
        return problems
    }

    private func footerText(_ card: KanbanCard) -> String? {
        let parts = [
            BardoDates.parseISO(card.createdAt).map { "Creada el \(BardoDates.dayMonthYear($0))" },
            BardoDates.parseISO(card.completedAt).map { "Terminada el \(BardoDates.dayMonthYear($0))" },
        ].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    // MARK: Escrituras

    private var creatingLabelShown: Binding<Bool> {
        Binding(get: { creatingLabel != nil }, set: { if !$0 { creatingLabel = nil } })
    }

    private func createLabel(_ card: KanbanCard) {
        guard let kind = creatingLabel else { return }
        let name = labelName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        if let existing = tasks.labels(kind).first(where: { $0.name.lowercased() == name.lowercased() }) {
            apply(label: existing.id, kind: kind, card: card)
            return
        }
        let color = KanbanColor.next(after: tasks.labels(kind).map(\.color)).rawValue
        guard let id = tasks.addLabel(kind, name: name, color: color) else {
            tasks.notify(kind == .tags ? "Máximo \(KanbanLimits.tags) etiquetas por tablero" : "Máximo \(KanbanLimits.projects) proyectos por tablero", style: .warning)
            return
        }
        apply(label: id, kind: kind, card: card)
    }

    private func apply(label id: String, kind: KanbanLabelKind, card: KanbanCard) {
        if kind == .projects {
            tasks.patchCard(card.id, ["projectId": .string(id)])
        } else if card.tagIds?.contains(id) != true {
            var tags = card.tagIds ?? []
            guard tags.count < KanbanLimits.tags else { return }
            tags.append(id)
            tasks.patchCard(card.id, ["tagIds": .array(tags.map(KanbanJSON.string))])
        }
        changed += 1
    }

    private func setAssignee(_ person: DiscordMember?, card: KanbanCard) {
        guard person?.id != card.assignee?.id else { return }
        if let person {
            tasks.patchCard(card.id, ["assignee": .object([
                "id": .string(person.id),
                "name": .string(String(person.displayName.prefix(KanbanLimits.assigneeName))),
            ])])
        } else {
            tasks.patchCard(card.id, ["assignee": .null])
        }
        changed += 1
    }

    /// El selector usa el calendario del dispositivo: el día civil se toma ahí.
    private func setDue(_ date: Date, card: KanbanCard) {
        let iso = TasksDue.iso(date)
        pickingDate = false
        guard iso != card.dueDate else { return }
        tasks.patchCard(card.id, ["dueDate": .string(iso)])
        changed += 1
    }

    private func toggleTag(_ id: String, card: KanbanCard) {
        var tags = card.tagIds ?? []
        if let index = tags.firstIndex(of: id) {
            tags.remove(at: index)
        } else {
            guard tags.count < KanbanLimits.tags else { return }
            tags.append(id)
        }
        tasks.patchCard(card.id, ["tagIds": .array(tags.map(KanbanJSON.string))])
        changed += 1
    }

    private func setSubtasks(_ subtasks: [KanbanSubtask], card: KanbanCard) {
        tasks.patchCard(card.id, ["subtasks": KanbanJSON(encoding: subtasks)])
    }

    private func toggleSubtask(_ id: String, card: KanbanCard) {
        var subtasks = card.subtasks ?? []
        guard let index = subtasks.firstIndex(where: { $0.id == id }) else { return }
        subtasks[index].done.toggle()
        setSubtasks(subtasks, card: card)
        changed += 1
        if subtasks.allSatisfy(\.done) { finished += 1 }
    }

    private func addSubtask(_ card: KanbanCard) {
        let text = KanbanSubtasks.utf16Prefix(newSubtask.trimmingCharacters(in: .whitespacesAndNewlines), KanbanLimits.subtaskText)
        var subtasks = card.subtasks ?? []
        guard !text.isEmpty, subtasks.count < KanbanLimits.subtasks else { return }
        subtasks.append(KanbanSubtask(id: "st-" + KanbanEngine.newID().prefix(8), text: text, done: false))
        newSubtask = ""
        setSubtasks(subtasks, card: card)
        // Como en la web: el campo queda listo para otra.
        focus = .subtask
    }

    private func move(_ card: KanbanCard, to column: KanbanColumn) {
        let last = tasks.cards(in: column.id).filter { $0.id != card.id }.last
        tasks.moveCard(card.id, toColumn: column.id, afterId: last?.id, beforeId: nil)
        if column.isDone == true { finished += 1 } else { changed += 1 }
        AccessibilityNotification.Announcement("Movida a «\(column.name)».").post()
    }

    /// Sin confirmación, como la web: el tablero ofrece «Deshacer».
    private func archive(_ card: KanbanCard) {
        Task {
            guard await tasks.archiveCard(id: card.id) != nil else { return }
            dismiss()
        }
    }

    private func openThread(_ card: KanbanCard) {
        creatingThread = true
        Task {
            defer { creatingThread = false }
            do {
                let result = try await tasks.openThread(card.id)
                if let thread = result.card.threadId {
                    tasks.notify("Hilo creado en el canal.", style: .success)
                    // Como la web: abre el hilo recién creado en Discord.
                    if let url = URL(string: "https://discord.com/channels/\(space.channel.guildId)/\(thread)") { openURL(url) }
                } else {
                    tasks.notify("Creando el hilo…", style: .progress)
                }
            } catch {
                let failure = error.asBardoError
                let message: String
                // THREAD_ERRORS de la web; el resto (thread_forbidden, send_forbidden,
                // archived, thread_failed…) usa el texto del servidor.
                switch failure.code {
                case "threads_unsupported":
                    message = "Los hilos solo se pueden crear en canales de texto, no en canales de voz."
                case "bot_missing_permissions":
                    if let missing: [String] = failure.payloadValue("missing"), !missing.isEmpty {
                        message = "Bardo necesita estos permisos en el canal: \(missing.joined(separator: ", ")). Pídeselos a quien administra el servidor."
                    } else {
                        message = "Bardo necesita permiso para crear hilos públicos en este canal. Pídeselo a quien administra el servidor."
                    }
                case "discord_unavailable":
                    let wait = Int((failure.retryAfter ?? 0).rounded(.up))
                    message = wait > 0 ? "Discord no respondió. Inténtalo de nuevo en \(wait) segundos." : "Discord no respondió. Inténtalo de nuevo."
                default:
                    message = failure.message ?? "No se pudo crear el hilo. Inténtalo de nuevo en unos segundos."
                }
                tasks.notify(message, style: .error)
            }
        }
    }

    private func resend(_ card: KanbanCard) {
        resending = true
        Task {
            defer { resending = false }
            do {
                // 202: el servidor envía el aviso después; su estado llega con el poll.
                try await tasks.resendNotice(card.id)
                tasks.notify("Reenviando el aviso…", style: .info, cardID: nil)
            } catch {
                let failure = error.asBardoError
                tasks.notify(failure.message ?? "No se pudo reenviar el aviso. Inténtalo de nuevo en unos segundos.", style: .error)
            }
        }
    }
}

// MARK: Documentos

/// «Enlazar documento»: documentos del canal, con búsqueda; hasta 5 por tarea.
private struct KanbanDocPicker: View {
    let card: KanbanCard

    @Environment(TasksStore.self) private var tasks
    @Environment(DocsStore.self) private var docs
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    private var linked: [String] { tasks.card(card.id)?.docIds ?? card.docIds ?? [] }

    var body: some View {
        NavigationStack {
            Group {
                switch docs.documents {
                case .loading:
                    SkeletonList(rows: 6, symbol: "doc.text", label: "Cargando documentos…")
                case .failed(let error):
                    ContentUnavailableView {
                        Label("No se pudieron cargar los documentos", systemImage: "exclamationmark.triangle")
                    } description: {
                        Text(error.errorDescription ?? "")
                    } actions: {
                        Button("Reintentar") { Task { await docs.reload() } }
                            .buttonStyle(.glassProminent)
                    }
                case .loaded(let all):
                    let channelDocs = all.filter { $0.archived != true && $0.space != "personal" }
                    let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
                    let shown = text.isEmpty ? channelDocs : channelDocs.filter { $0.displayTitle.localizedStandardContains(text) }
                    if channelDocs.isEmpty {
                        ContentUnavailableView("Este canal todavía no tiene documentos.", systemImage: "doc.text")
                    } else if shown.isEmpty {
                        ContentUnavailableView("Ningún documento coincide con la búsqueda.", systemImage: "magnifyingglass")
                    } else {
                        List {
                            Section {
                                ForEach(shown) { document in row(document) }
                            } footer: {
                                Text("Máximo \(KanbanLimits.docs) documentos")
                            }
                        }
                    }
                }
            }
            .searchable(text: $query, prompt: "Buscar documento del canal…")
            .navigationTitle("Enlazar documento")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Listo", systemImage: "checkmark", role: .confirm) { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func row(_ document: BardoDocument) -> some View {
        let on = linked.contains(document.id)
        return Button {
            var ids = linked
            if on {
                ids.removeAll { $0 == document.id }
            } else {
                guard ids.count < KanbanLimits.docs else { return }
                ids.append(document.id)
            }
            tasks.patchCard(card.id, ["docIds": .array(ids.map(KanbanJSON.string))])
        } label: {
            HStack {
                Label(document.displayTitle, systemImage: "doc.text")
                    .foregroundStyle(.primary)
                Spacer()
                if on {
                    Image(systemName: "checkmark").foregroundStyle(.tint).accessibilityHidden(true)
                }
            }
        }
        .disabled(!on && linked.count >= KanbanLimits.docs)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

#if DEBUG
#Preview("Detalle de tarea") {
    ChannelPreview(root: false) { TaskDetailView(cardID: PreviewData.cardID) }
}
#endif

import SwiftUI

/// Alta de una tarea con todos sus campos. La tarjeta aparece al instante en
/// el tablero y se guarda sola (sin conexión, queda en cola).
struct NewTaskSheet: View {
    @Environment(TasksStore.self) private var tasks
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize

    @State private var title = ""
    @State private var columnID: String
    @State private var assignee: [DiscordMember] = []
    @State private var hasDueDate = false
    @State private var dueDate = Date.now
    @State private var priority: KanbanPriority = .normal
    @State private var details = ""
    @State private var tagIDs: [String] = []
    @State private var projectID: String?
    @State private var subtasks: [KanbanSubtask] = []
    @State private var newSubtask = ""
    @State private var created = 0
    /// Evita una segunda alta si se toca «Agregar tarea» dos veces antes de cerrar.
    @State private var adding = false
    @FocusState private var titleFocused: Bool

    init(columnID: String? = nil, projectID: String? = nil) {
        _columnID = State(initialValue: columnID ?? "")
        _projectID = State(initialValue: projectID)
    }

    private var columns: [KanbanColumn] { tasks.board.map(TasksBoardLogic.columns) ?? [] }
    private var trimmedTitle: String { title.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var hasChanges: Bool { !trimmedTitle.isEmpty || !details.isEmpty || !subtasks.isEmpty }
    private var boardFull: Bool { tasks.cards.count >= KanbanLimits.activeCards }

    var body: some View {
        NavigationStack {
            Form {
                Section("Título") {
                    TextField("¿Qué hay que hacer?", text: $title, axis: .vertical)
                        .lineLimit(1...4)
                        .focused($titleFocused)
                        .submitLabel(.done)
                        .accessibilityLabel("Título de la tarea")
                }

                Section {
                    if !columns.isEmpty {
                        Picker("Columna", selection: $columnID) {
                            ForEach(columns) { column in
                                Text(column.name).tag(column.id)
                            }
                        }
                    }
                    NavigationLink {
                        PeoplePicker(title: "Responsable", selection: $assignee)
                    } label: {
                        LabeledContent("Responsable", value: assigneeLabel)
                    }
                    projectPicker
                }

                Section {
                    Toggle("Fecha límite", isOn: $hasDueDate.animation())
                    if hasDueDate {
                        DatePicker("Fecha límite", selection: $dueDate, displayedComponents: .date)
                            .datePickerStyle(.graphical)
                            .labelsHidden()
                    }
                }

                Section("Prioridad") {
                    priorityPicker
                }

                tagsSection

                Section("Descripción") {
                    TextField("Contexto, criterios de aceptación, enlaces…", text: $details, axis: .vertical)
                        .lineLimit(3...8)
                        .accessibilityLabel("Descripción")
                }

                subtasksSection

                if boardFull {
                    Section {
                        Label("El tablero llegó al máximo de \(KanbanLimits.activeCards) tareas activas. Archiva las que ya no necesites para crear más.",
                              systemImage: "exclamationmark.triangle")
                            .foregroundStyle(.red)
                    }
                }
            }
            .navigationTitle(columnTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancelar", systemImage: "xmark", role: .cancel) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Agregar tarea", systemImage: "checkmark", role: .confirm) { add() }
                        .disabled(trimmedTitle.isEmpty || boardFull || adding)
                }
            }
            .onChange(of: title) {
                // Una sola línea como en la web: Intro confirma.
                if title.contains("\n") {
                    title = title.replacingOccurrences(of: "\n", with: " ")
                    titleFocused = false
                }
                if KanbanText.exceeds(title, KanbanLimits.title) { title = KanbanText.clip(title, KanbanLimits.title) }
            }
            .onChange(of: details) {
                if KanbanText.exceeds(details, KanbanLimits.description) { details = KanbanText.clip(details, KanbanLimits.description) }
            }
            .onAppear {
                if !columns.contains(where: { $0.id == columnID }) {
                    columnID = tasks.board?.defaultColumnID ?? ""
                }
                if let projectID, tasks.board?.project(projectID) == nil { self.projectID = nil }
                titleFocused = true
            }
        }
        .toastHost(.modal)
        .presentationDetents([.medium, .large])
        // Con algo escrito no se descarta deslizando: hay que elegir «Cancelar».
        .interactiveDismissDisabled(hasChanges)
        .sensoryFeedback(.success, trigger: created)
    }

    private var columnTitle: String {
        let name = tasks.board?.columnName(columnID) ?? ""
        return name.isEmpty ? "Nueva tarea" : "Nueva tarea en \(name)"
    }

    private var assigneeLabel: String {
        guard let person = assignee.first else { return "Sin responsable" }
        return person.id == session.user?.id ? "Tú" : person.displayName
    }

    @ViewBuilder
    private var projectPicker: some View {
        let projects = tasks.board?.projects ?? []
        if !projects.isEmpty {
            Picker("Proyecto", selection: $projectID) {
                Text("Sin proyecto").tag(String?.none)
                ForEach(projects) { project in
                    Text(project.name).tag(String?.some(project.id))
                }
            }
        }
    }

    @ViewBuilder
    private var tagsSection: some View {
        let boardTags = tasks.board?.tags ?? []
        if !boardTags.isEmpty {
            Section("Etiquetas") {
                let applied = tagIDs.compactMap { tasks.board?.tag($0) }
                if !applied.isEmpty {
                    FlowChips(tags: applied)
                }
                Menu {
                    ForEach(boardTags) { tag in
                        Toggle(tag.name, isOn: Binding(
                            get: { tagIDs.contains(tag.id) },
                            set: { on in
                                if on { tagIDs.append(tag.id) } else { tagIDs.removeAll { $0 == tag.id } }
                            }
                        ))
                    }
                } label: {
                    Label(applied.isEmpty ? "Agregar etiqueta" : "Cambiar etiquetas", systemImage: "tag")
                }
            }
        }
    }

    private var subtasksSection: some View {
        let full = subtasks.count >= KanbanLimits.subtasks
        return Section {
            ForEach(subtasks) { subtask in
                Label(subtask.text, systemImage: "circle")
            }
            .onDelete { subtasks.remove(atOffsets: $0) }
            HStack {
                TextField(full ? "Máximo \(KanbanLimits.subtasks) subtareas" : "Agregar subtarea", text: $newSubtask)
                    .submitLabel(.done)
                    .onSubmit(addSubtask)
                    .disabled(full)
                Button("Agregar", action: addSubtask)
                    .buttonStyle(.borderless)
                    .disabled(full || newSubtask.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        } header: {
            Text("Subtareas")
        }
    }

    @ViewBuilder
    private var priorityPicker: some View {
        if typeSize.isAccessibilitySize {
            Picker("Prioridad", selection: $priority) {
                ForEach(KanbanPriority.allCases) { Text($0.label).tag($0) }
            }
            .pickerStyle(.menu)
        } else {
            Picker("Prioridad", selection: $priority) {
                ForEach(KanbanPriority.allCases) { Text($0.label).tag($0) }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
        }
    }

    private func addSubtask() {
        let text = KanbanSubtasks.utf16Prefix(newSubtask.trimmingCharacters(in: .whitespacesAndNewlines), KanbanLimits.subtaskText)
        guard !text.isEmpty, subtasks.count < KanbanLimits.subtasks else { return }
        subtasks.append(KanbanSubtask(id: "st-" + KanbanEngine.newID().prefix(8), text: text, done: false))
        newSubtask = ""
    }

    private func add() {
        guard !trimmedTitle.isEmpty, !adding else { return }
        adding = true
        let person = assignee.first
        let note = details.trimmingCharacters(in: .whitespacesAndNewlines)
        let column = columnID.isEmpty ? nil : columnID
        let last = column.flatMap { tasks.cards(in: $0).last }
        let draft = KanbanCardDraft(
            title: trimmedTitle,
            columnId: column,
            description: note,
            priority: priority.rawValue,
            dueDate: hasDueDate ? TasksDue.iso(dueDate) : nil,
            assigneeId: person?.id,
            assigneeName: person.map { String($0.displayName.prefix(KanbanLimits.assigneeName)) },
            id: KanbanEngine.newID(),
            afterId: last?.id,
            tagIds: Array(tagIDs.prefix(KanbanLimits.tags)),
            subtasks: subtasks,
            projectId: projectID
        )
        Task {
            if await tasks.createCard(draft) != nil {
                created += 1
                AccessibilityNotification.Announcement("Tarea agregada.").post()
                dismiss()
            } else {
                adding = false
            }
        }
    }
}

/// Etiquetas en filas que se ajustan al ancho.
struct FlowChips: View {
    let tags: [KanbanTag]

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 6) { ForEach(tags) { TaskTagChip(tag: $0) } }
            VStack(alignment: .leading, spacing: 6) { ForEach(tags) { TaskTagChip(tag: $0) } }
        }
    }
}

#if DEBUG
#Preview("Nueva tarea") {
    ChannelPreview {
        TasksBoardView()
            .sheet(isPresented: .constant(true)) { NewTaskSheet() }
    }
}
#endif

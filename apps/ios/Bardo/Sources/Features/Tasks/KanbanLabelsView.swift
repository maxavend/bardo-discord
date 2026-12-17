import SwiftUI

/// «Etiquetas del tablero» y «Proyectos del tablero» (KanbanTagsDialog.jsx y
/// KanbanProjectsDialog.jsx): crear, renombrar, cambiar color y eliminar.
struct KanbanLabelsView: View {
    let kind: KanbanLabelKind

    @Environment(TasksStore.self) private var tasks
    @Environment(\.dismiss) private var dismiss

    @State private var newName = ""
    @State private var newColor: KanbanColor?
    @State private var renaming: LabelItem?
    @State private var renameText = ""
    @State private var deleting: LabelItem?
    @State private var changed = 0
    @FocusState private var newFocused: Bool

    private struct LabelItem: Identifiable, Equatable {
        let id: String
        let name: String
        let color: String?
    }

    private var items: [LabelItem] {
        tasks.labels(kind).map { LabelItem(id: $0.id, name: $0.name, color: $0.color) }
    }

    private var isTags: Bool { kind == .tags }
    private var limit: Int { TasksStore.limit(kind) }
    private var nameLimit: Int { TasksStore.nameLimit(kind) }
    private var trimmed: String { newName.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var duplicate: Bool { !trimmed.isEmpty && items.contains { $0.name.lowercased() == trimmed.lowercased() } }
    private var suggestedColor: KanbanColor { newColor ?? KanbanColor.next(after: items.map(\.color)) }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    if items.isEmpty {
                        Text(isTags ? "Todavía no hay etiquetas." : "Todavía no hay proyectos.")
                            .foregroundStyle(.secondary)
                    }
                    ForEach(items) { item in row(item) }
                } footer: {
                    Text(isTags
                         ? "Borrar una etiqueta la quita de sus tareas."
                         : "El proyecto dice a qué pertenece una tarea, y cada tarea tiene uno solo. Las etiquetas son para todo lo demás.")
                }
                Section {
                    if items.count >= limit {
                        Text(isTags ? "Máximo \(limit) etiquetas" : "Máximo \(limit) proyectos")
                            .foregroundStyle(.secondary)
                    } else {
                        HStack(spacing: 12) {
                            colorMenu(selected: suggestedColor) { newColor = $0 }
                            TextField(isTags ? "Nueva etiqueta" : "Nuevo proyecto", text: $newName)
                                .focused($newFocused)
                                .submitLabel(.done)
                                .onSubmit(add)
                                .onChange(of: newName) {
                                    if newName.count > nameLimit { newName = String(newName.prefix(nameLimit)) }
                                }
                            Button("Agregar", action: add)
                                .buttonStyle(.borderless)
                                .disabled(trimmed.isEmpty || duplicate)
                        }
                    }
                } footer: {
                    if duplicate {
                        Text(isTags ? "Ya existe una etiqueta con ese nombre." : "Ya existe un proyecto con ese nombre.")
                            .foregroundStyle(.red)
                    }
                }
            }
            .navigationTitle(isTags ? "Etiquetas del tablero" : "Proyectos del tablero")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Listo", systemImage: "checkmark", role: .confirm) { dismiss() }
                }
            }
            .alert(isTags ? "Renombrar etiqueta" : "Renombrar proyecto", isPresented: renamingShown, presenting: renaming) { item in
                TextField("Nombre", text: $renameText)
                Button("Guardar") { rename(item) }
                Button("Cancelar", role: .cancel) {}
            } message: { _ in
                Text("Hasta \(nameLimit) caracteres.")
            }
            .confirmationDialog(deleteTitle, isPresented: deletingShown, titleVisibility: .visible, presenting: deleting) { item in
                Button("Eliminar", role: .destructive) {
                    tasks.deleteLabel(kind, id: item.id)
                    changed += 1
                }
                Button("Cancelar", role: .cancel) {}
            } message: { item in
                Text(deleteMessage(item))
            }
            .sensoryFeedback(.selection, trigger: changed)
            .toastHost(.modal)
        }
        .presentationDetents([.medium, .large])
    }

    private func row(_ item: LabelItem) -> some View {
        HStack(spacing: 12) {
            colorMenu(selected: KanbanColor.named(item.color) ?? .gray) { color in
                tasks.updateLabel(kind, id: item.id, color: color.rawValue)
                changed += 1
            }
            Text(item.name)
                .frame(maxWidth: .infinity, alignment: .leading)
            let count = usage(item)
            if count > 0 {
                Text("\(count)")
                    .monospacedDigit()
                    .foregroundStyle(.secondary)
                    .accessibilityLabel(count == 1 ? "1 tarea" : "\(count) tareas")
            }
        }
        .swipeActions {
            Button("Eliminar", systemImage: "trash", role: .destructive) { deleting = item }
            Button("Renombrar", systemImage: "pencil") {
                renameText = item.name
                renaming = item
            }
            .tint(.gray)
        }
        .contextMenu {
            Button("Renombrar", systemImage: "pencil") {
                renameText = item.name
                renaming = item
            }
            Button("Eliminar", systemImage: "trash", role: .destructive) { deleting = item }
        }
        .accessibilityElement(children: .combine)
        .accessibilityActions {
            Button("Renombrar") {
                renameText = item.name
                renaming = item
            }
            Button("Eliminar") { deleting = item }
        }
    }

    private func colorMenu(selected: KanbanColor, onPick: @escaping (KanbanColor) -> Void) -> some View {
        Menu {
            ForEach(KanbanColor.allCases) { color in
                Button {
                    onPick(color)
                } label: {
                    Label {
                        Text(color == selected ? "\(color.label) (actual)" : color.label)
                    } icon: {
                        Image(systemName: color == selected ? "checkmark.circle.fill" : (isTags ? "circle.fill" : "folder.fill"))
                            .foregroundStyle(Color(tasksHex: color.rawValue) ?? .gray)
                    }
                }
            }
        } label: {
            Image(systemName: isTags ? "circle.fill" : "folder.fill")
                .foregroundStyle(Color(tasksHex: selected.rawValue) ?? .gray)
                .frame(minWidth: 32, minHeight: 32)
                .contentShape(.rect)
        }
        .accessibilityLabel("Color: \(selected.label)")
    }

    private func usage(_ item: LabelItem) -> Int {
        tasks.cards.filter { isTags ? ($0.tagIds?.contains(item.id) == true) : $0.projectId == item.id }.count
    }

    private var deleteTitle: String {
        guard let deleting else { return "" }
        return isTags ? "¿Eliminar la etiqueta «\(deleting.name)»?" : "¿Eliminar el proyecto «\(deleting.name)»?"
    }

    private func deleteMessage(_ item: LabelItem) -> String {
        let count = usage(item)
        if isTags {
            if count == 0 { return "Ninguna tarea activa la usa. No se puede deshacer." }
            return count == 1 ? "Se quitará de 1 tarea. No se puede deshacer." : "Se quitará de \(count) tareas. No se puede deshacer."
        }
        if count == 0 { return "Ninguna tarea activa lo usa. No se puede deshacer." }
        return count == 1
            ? "Su tarea no se borra: quedará sin proyecto. No se puede deshacer."
            : "Sus \(count) tareas no se borran: quedarán sin proyecto. No se puede deshacer."
    }

    private var renamingShown: Binding<Bool> {
        Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })
    }

    private var deletingShown: Binding<Bool> {
        Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } })
    }

    private func add() {
        guard !trimmed.isEmpty, !duplicate else { return }
        if tasks.addLabel(kind, name: trimmed, color: suggestedColor.rawValue) != nil {
            newName = ""
            newColor = nil
            changed += 1
            newFocused = true
        }
    }

    private func rename(_ item: LabelItem) {
        let name = renameText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, name != item.name else { return }
        if items.contains(where: { $0.id != item.id && $0.name.lowercased() == name.lowercased() }) {
            tasks.notify(isTags ? "Ya existe una etiqueta con ese nombre." : "Ya existe un proyecto con ese nombre.", style: .warning)
            return
        }
        tasks.updateLabel(kind, id: item.id, name: name)
        changed += 1
    }
}

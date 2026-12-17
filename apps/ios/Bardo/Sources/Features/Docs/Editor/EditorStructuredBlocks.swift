import SwiftUI

// MARK: Tablas

/// Una tabla editable: cada celda es un campo de texto con el mismo formato
/// que un párrafo. Las filas y columnas se agregan o quitan desde el menú de
/// cada celda o desde «Opciones de tabla» en la barra.
struct EditorTableView: View {
    let block: EditorBlock
    let table: EditorTable
    let editor: DocumentEditorModel

    @ScaledMetric(relativeTo: .body) private var cellWidth: CGFloat = 150

    var body: some View {
        ScrollView(.horizontal) {
            Grid(alignment: .topLeading, horizontalSpacing: 0, verticalSpacing: 0) {
                ForEach(Array(table.rows.enumerated()), id: \.offset) { rowIndex, row in
                    GridRow {
                        ForEach(Array(row.enumerated()), id: \.element.id) { columnIndex, cell in
                            cellView(cell, row: rowIndex, column: columnIndex)
                        }
                    }
                }
            }
            .clipShape(.rect(cornerRadius: 10))
            .overlay {
                RoundedRectangle(cornerRadius: 10).strokeBorder(.quaternary, lineWidth: 1)
            }
            .padding(.vertical, 2)
        }
        .scrollIndicators(.hidden)
        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Tabla de \(table.rows.count) filas y \(table.columnCount) columnas")
    }

    private func cellView(_ cell: EditorBlock, row: Int, column: Int) -> some View {
        let isHeader = table.hasHeader && row == 0
        let name = isHeader ? "Encabezado, columna \(column + 1)" : "Fila \(table.hasHeader ? row : row + 1), columna \(column + 1)"
        return BlockTextView(
            block: cell,
            text: cell.text,
            kind: .paragraph,
            editor: editor,
            focusRequest: editor.focusRequest?.blockID == cell.id ? editor.focusRequest : nil,
            accessibilityName: name
        )
        .frame(width: cellWidth, alignment: .topLeading)
        .padding(10)
        .frame(maxHeight: .infinity, alignment: .topLeading)
        .background(isHeader ? AnyShapeStyle(.fill.tertiary) : AnyShapeStyle(.clear))
        .overlay {
            Rectangle().strokeBorder(.quaternary, lineWidth: 0.5)
        }
        .overlay {
            if editor.activeID == cell.id {
                Rectangle().strokeBorder(.tint, lineWidth: 1.5).accessibilityHidden(true)
            }
        }
        .contentShape(.rect)
        .contextMenu { TableActions(cell: cell, table: table, editor: editor) }
    }
}

/// «Opciones de tabla»: filas, columnas y quitar la tabla (como runTableAction de la web).
struct TableActions: View {
    let cell: EditorBlock
    let table: EditorTable
    let editor: DocumentEditorModel

    var body: some View {
        Section {
            ForEach([EditorTable.Action.rowAbove, .rowBelow, .columnLeft, .columnRight], id: \.self, content: button)
        }
        Section {
            ForEach([EditorTable.Action.deleteRow, .deleteColumn, .deleteTable], id: \.self, content: button)
        }
    }

    private func button(_ action: EditorTable.Action) -> some View {
        Button(action.title, systemImage: action.systemImage, role: action.isDestructive ? .destructive : nil) {
            editor.performTable(action, cell: cell)
        }
        .disabled(!table.canPerform(action))
    }
}

// MARK: Desplegables

/// Un desplegable: el título se edita aquí mismo y el contenido en una hoja.
struct EditorToggleView: View {
    let block: EditorBlock
    let toggle: EditorToggle
    let editor: DocumentEditorModel

    @State private var expanded = true
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Button {
                    withAnimation(reduceMotion ? nil : .smooth(duration: 0.2)) { expanded.toggle() }
                } label: {
                    Image(systemName: "chevron.right")
                        .font(.footnote.weight(.semibold))
                        .rotationEffect(.degrees(expanded ? 90 : 0))
                        .frame(width: 28, height: 28)
                        .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .foregroundStyle(.secondary)
                .accessibilityLabel(expanded ? "Ocultar contenido del desplegable" : "Mostrar contenido del desplegable")

                TextField("Detalles", text: Binding(
                    get: { toggle.summary },
                    set: { editor.setToggleSummary($0, for: block) }
                ))
                .font(.body.weight(.semibold))
                .submitLabel(.done)
                .accessibilityLabel("Título del desplegable")

                Menu {
                    Button("Editar contenido", systemImage: "pencil") { editor.editingToggle = block }
                    Section { BlockActions(block: block, editor: editor) }
                } label: {
                    // El color va en el ícono, no en el menú: así «Eliminar» sigue rojo.
                    Image(systemName: "ellipsis")
                        .foregroundStyle(.secondary)
                        .frame(width: 32, height: 32)
                        .contentShape(.rect)
                }
                .accessibilityLabel("Opciones del desplegable")
            }
            if expanded {
                Button {
                    editor.editingToggle = block
                } label: {
                    Group {
                        if toggle.body.mdTrimmed.isEmpty {
                            Text("Escribe contenido oculto…")
                                .foregroundStyle(.tertiary)
                        } else {
                            MarkdownView(markdown: toggle.body)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .padding(.leading, 36)
                .accessibilityLabel("Contenido del desplegable")
                .accessibilityHint("Toca dos veces para editarlo")
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.fill.quaternary, in: .rect(cornerRadius: 12))
        .contentShape(.rect(cornerRadius: 12))
        .contextMenu { BlockActions(block: block, editor: editor) }
    }
}

/// Mover y quitar un bloque (también para tablas y desplegables).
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

/// El contenido de un desplegable, con el mismo editor de bloques. Se guarda
/// en el documento al pulsar «Listo».
struct EditorToggleContentSheet: View {
    let block: EditorBlock
    let parent: DocumentEditorModel

    @State private var model: DocumentEditorModel
    @State private var confirmsDiscard = false
    @Environment(\.dismiss) private var dismiss

    init(block: EditorBlock, parent: DocumentEditorModel) {
        self.block = block
        self.parent = parent
        _model = State(initialValue: DocumentEditorModel(embeddedMarkdown: block.toggle?.body ?? ""))
    }

    var body: some View {
        NavigationStack {
            EditorCanvas(editor: model) {
                Text(block.toggle?.displaySummary ?? "Detalles")
                    .font(.title3.weight(.semibold))
                    .accessibilityAddTraits(.isHeader)
                    .padding(.bottom, 4)
            }
            .navigationTitle("Desplegable")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancelar", systemImage: "xmark", role: .cancel) {
                        if model.canUndo { confirmsDiscard = true } else { dismiss() }
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Listo", systemImage: "checkmark", role: .confirm) {
                        model.hideKeyboard()
                        parent.setToggleBody(model.bodyMarkdown, for: block)
                        dismiss()
                    }
                    .keyboardShortcut(.return, modifiers: .command)
                }
            }
            .confirmationDialog("¿Descartar los cambios del desplegable?", isPresented: $confirmsDiscard, titleVisibility: .visible) {
                Button("Descartar cambios", role: .destructive) { dismiss() }
                Button("Seguir editando", role: .cancel) {}
            }
        }
        .interactiveDismissDisabled(model.canUndo)
    }
}

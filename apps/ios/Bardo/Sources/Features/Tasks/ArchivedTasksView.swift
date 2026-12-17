import SwiftUI

/// «Tareas archivadas»: las 50 más recientes, con «Restaurar» (KanbanArchivedDialog.jsx).
struct ArchivedTasksView: View {
    var pushed = false

    @Environment(TasksStore.self) private var tasks
    @Environment(\.dismiss) private var dismiss

    @State private var state: LoadState<[KanbanCard]> = .loading
    @State private var restored: Set<String> = []
    @State private var restoredCount = 0

    var body: some View {
        if pushed {
            content
        } else {
            NavigationStack {
                content
                    .toolbar {
                        ToolbarItem(placement: .confirmationAction) {
                            Button("Listo", systemImage: "checkmark", role: .confirm) { dismiss() }
                        }
                    }
            }
        }
    }

    private var content: some View {
        Group {
            switch state {
            case .loading:
                SkeletonList(rows: 6, symbol: "archivebox", subtitle: "#12 · Archivada el 3 dic", label: "Cargando tareas archivadas…")
            case .failed(let error):
                ContentUnavailableView {
                    Label("No se pudieron cargar las tareas archivadas", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(error.errorDescription ?? "")
                } actions: {
                    Button("Reintentar") { Task { await load() } }
                        .buttonStyle(.glassProminent)
                }
            case .loaded(let cards):
                let visible = cards.filter { !restored.contains($0.id) }
                if visible.isEmpty {
                    ContentUnavailableView("No hay tareas archivadas en este canal.", systemImage: "archivebox")
                } else {
                    List {
                        Section {
                            ForEach(visible) { card in row(card) }
                        } footer: {
                            Text("Se muestran las \(KanbanLimits.archivedList) más recientes.")
                        }
                    }
                }
            }
        }
        .loadingTransition(state.value == nil)
        .navigationTitle("Tareas archivadas")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .refreshable { await load() }
        .sensoryFeedback(.success, trigger: restoredCount)
        // En la hoja, el aviso del tablero (por ejemplo, «tablero lleno») quedaría oculto.
        .toastHost(pushed ? .screen : .modal)
    }

    private func row(_ card: KanbanCard) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(card.displayTitle)
                    .font(.body.weight(.medium))
                HStack(spacing: 6) {
                    if let number = card.number {
                        Text("#\(number)").monospacedDigit()
                    }
                    if let date = BardoDates.parseISO(card.archivedAt) {
                        Text("Archivada el \(BardoDates.dayMonthYear(date))")
                    }
                }
                .font(.footnote)
                .foregroundStyle(.secondary)
            }
            Spacer()
            Button("Restaurar") { restore(card) }
                .buttonStyle(.bordered)
                .accessibilityLabel("Restaurar la tarea \(card.number.map { "#\($0) " } ?? "")\(card.displayTitle)")
        }
        .accessibilityElement(children: .combine)
    }

    private func load() async {
        if case .loaded = state {} else { state = .loading }
        do {
            state = .loaded(try await tasks.archivedCards())
            restored = []
        } catch {
            if case .loaded = state { return }
            state = .failed(error.asBardoError)
        }
    }

    private func restore(_ card: KanbanCard) {
        // Con el tablero lleno no se restaura: la fila se queda y el aviso explica por qué.
        guard tasks.restoreCard(card) else { return }
        restored.insert(card.id)
        restoredCount += 1
        AccessibilityNotification.Announcement("Tarea \(card.number.map { "#\($0) " } ?? "")restaurada en el tablero.").post()
    }
}

import SwiftUI

/// Avisos breves del tablero (el «toast» de la web): conflictos, rechazos del
/// servidor y «Tarea #N archivada · Deshacer». Se anuncian a VoiceOver y se
/// van solos; con VoiceOver activo esperan más.
struct KanbanToastModifier: ViewModifier {
    @Environment(TasksStore.self) private var tasks
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver

    /// Acción extra para un aviso con tarjeta (por ejemplo, abrirla).
    var openCard: ((String) -> Void)? = nil

    func body(content: Content) -> some View {
        content
            .safeAreaInset(edge: .bottom) {
                Group {
                    if let undo = tasks.undo {
                        toast(undo.message, systemImage: "archivebox") {
                            Button("Deshacer") {
                                tasks.restoreCard(undo.card)
                                tasks.undo = nil
                            }
                            .buttonStyle(.glassProminent)
                        }
                        .task(id: undo.id) {
                            AccessibilityNotification.Announcement("\(undo.message). Puedes deshacerlo.").post()
                            try? await Task.sleep(for: .seconds(voiceOver ? 12 : 6))
                            if tasks.undo?.id == undo.id { tasks.undo = nil }
                        }
                    } else if let notice = tasks.notice {
                        toast(notice.message, systemImage: "info.circle") {
                            if let id = notice.cardID, let openCard, tasks.card(id) != nil {
                                Button("Ver") {
                                    tasks.notice = nil
                                    openCard(id)
                                }
                                .buttonStyle(.glass)
                            }
                            Button("Cerrar", systemImage: "xmark") { tasks.notice = nil }
                                .labelStyle(.iconOnly)
                                .buttonStyle(.glass)
                        }
                        .task(id: notice.id) {
                            AccessibilityNotification.Announcement(notice.message).post()
                            try? await Task.sleep(for: .seconds(voiceOver ? 14 : 8))
                            if tasks.notice?.id == notice.id { tasks.notice = nil }
                        }
                    }
                }
                .animation(reduceMotion ? nil : .snappy, value: tasks.undo?.id)
                .animation(reduceMotion ? nil : .snappy, value: tasks.notice?.id)
            }
    }

    private func toast<Actions: View>(_ message: String, systemImage: String, @ViewBuilder actions: () -> Actions) -> some View {
        HStack(spacing: 12) {
            Image(systemName: systemImage)
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
            Text(message)
                .font(.subheadline)
                .frame(maxWidth: .infinity, alignment: .leading)
                .fixedSize(horizontal: false, vertical: true)
            actions()
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .glassEffect(.regular, in: .rect(cornerRadius: 22))
        .padding(.horizontal, 16)
        .padding(.bottom, 8)
        .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
        .accessibilityElement(children: .contain)
    }
}

extension View {
    func kanbanToasts(openCard: ((String) -> Void)? = nil) -> some View {
        modifier(KanbanToastModifier(openCard: openCard))
    }

    /// Mantiene el tablero al día mientras la vista está en pantalla y la app
    /// activa: poll cada 4 s, envío al volver la conexión y copia guardada al
    /// pasar a segundo plano.
    func kanbanLive(_ tasks: TasksStore, userID: String?) -> some View {
        modifier(KanbanLiveModifier(tasks: tasks, userID: userID))
    }
}

private struct KanbanLiveModifier: ViewModifier {
    let tasks: TasksStore
    let userID: String?

    @Environment(\.scenePhase) private var scenePhase
    @Environment(Connectivity.self) private var connectivity

    func body(content: Content) -> some View {
        content
            .task(id: scenePhase) {
                tasks.bind(userID: userID)
                guard scenePhase == .active else { return }
                await tasks.live()
            }
            .onChange(of: scenePhase) { _, phase in
                if phase == .background {
                    tasks.flushNow()
                    tasks.persistNow()
                }
            }
            .onChange(of: connectivity.isOnline) { _, online in
                if online { tasks.connectivityRestored() }
            }
    }
}

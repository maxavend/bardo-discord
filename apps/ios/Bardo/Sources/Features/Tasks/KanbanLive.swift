import SwiftUI

extension View {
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

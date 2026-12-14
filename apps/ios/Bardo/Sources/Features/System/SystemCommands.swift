import SwiftUI

/// Ventanas de la app. En iPad cada ventana tiene su canal.
enum BardoWindows {
    static let main = "main"
    /// Un canal en su propia ventana (`openWindow(id:value:)` con un `ChannelRef`).
    static let channel = "channel"
}

/// Menús y atajos de teclado (iPad con teclado y barra de menús), los mismos de
/// Bardo Desktop (desktop/shortcuts.jsx): ⌘K Ir a un canal (⌘P en el escritorio), ⌘N Nuevo
/// documento, ⌘1–⌘5 secciones, ⌘⇧O Mis servidores y ⌘R Actualizar. Actúan
/// sobre la ventana activa.
struct BardoCommands: Commands {
    @FocusedValue(\.channelRouter) private var router
    @Environment(\.openWindow) private var openWindow

    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            Button("Nuevo documento") {
                guard let router else { return }
                if router.current != nil {
                    router.apply(.target(.newDocument(title: nil)))
                } else {
                    // Sin canal abierto, primero se elige uno (como en el escritorio).
                    router.chooseChannel(then: .target(.newDocument(title: nil)))
                }
            }
            .keyboardShortcut("n")
            .disabled(router == nil)

            Button("Nueva tarea") { router?.apply(.newTask) }
                .keyboardShortcut("t", modifiers: [.command, .shift])
                .disabled(router?.current == nil)

            Button("Nueva reunión") { router?.apply(.newMeeting) }
                .keyboardShortcut("m", modifiers: [.command, .shift])
                .disabled(router?.current == nil)

            Divider()

            Button("Nueva ventana") { openWindow(id: BardoWindows.main) }
                .keyboardShortcut("n", modifiers: [.command, .option])
        }

        CommandMenu("Ir") {
            Button("Ir a un canal…") { router?.showsQuickSwitcher = true }
                .keyboardShortcut("k")
                .disabled(router == nil)

            Divider()

            ForEach(ChannelTab.allCases, id: \.self) { tab in
                Button(tab.title) { router?.tab = tab }
                    .keyboardShortcut(tab.shortcut)
                    .disabled(router?.current == nil)
            }

            Divider()

            Button("Mis servidores") { router?.close() }
                .keyboardShortcut("o", modifiers: [.command, .shift])
                .disabled(router == nil)
        }

        CommandGroup(after: .toolbar) {
            Button("Actualizar") { router?.requestRefresh() }
                .keyboardShortcut("r")
                .disabled(router == nil)
        }
    }
}

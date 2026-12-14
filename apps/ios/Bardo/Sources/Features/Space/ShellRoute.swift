import SwiftUI

/// Pantallas del canal que no son de un módulo y se abren dentro de su pila
/// (Ajustes va en una hoja: ver `SettingsSheet`).
enum ShellRoute: Hashable {
    /// Comandos de Bardo en Discord.
    case help
    /// Versión y aviso de beta.
    case about

    @ViewBuilder
    var destination: some View {
        switch self {
        case .help: HelpCommandsView()
        case .about: AboutBardoView()
        }
    }
}

extension ChannelDestination {
    static var help: ChannelDestination { .shell(.help) }
    static var about: ChannelDestination { .shell(.about) }
}

import SwiftUI

/// Pantallas de Voz a las que se puede navegar desde cualquier pestaña.
enum VoiceRoute: Hashable {
    case note(String)
    /// La biblioteca de la cuenta (por ejemplo, desde Inicio).
    case library
    case soundSettings

    @ViewBuilder
    var destination: some View {
        switch self {
        case .note(let id): VoiceNoteRouteView(noteID: id)
        case .library: VoiceNotesView()
        case .soundSettings: VoiceSoundSettingsView()
        }
    }
}

extension ChannelDestination {
    static func voiceNote(_ id: String) -> ChannelDestination { .voice(.note(id)) }
    static var voiceLibrary: ChannelDestination { .voice(.library) }
}

/// Enlace a la biblioteca de notas de voz para usar fuera de un canal (por
/// ejemplo, en la barra de Mis servidores): las notas son de la cuenta.
struct VoiceLibraryLink: View {
    var body: some View {
        NavigationLink {
            VoiceNotesView()
        } label: {
            Label("Notas de voz", systemImage: "waveform")
        }
    }
}

import SwiftUI

/// Filas de Documentos que Inicio incluye en su lista: «Seguir leyendo» (el
/// último documento abierto en este canal, donde se dejó) y el borrador de un
/// documento nuevo sin terminar. Inicio solo la coloca dentro de su `List`;
/// sin nada que mostrar, no ocupa lugar.
struct DocsContinueReadingSection: View {
    @Environment(ChannelSpace.self) private var space
    @Environment(DocsStore.self) private var docs
    @Environment(SessionStore.self) private var session

    var body: some View {
        Group {
            if !docs.isConfigured {
                // Fila invisible: solo sirve para saber de qué canal y persona
                // leer «Seguir leyendo» antes de abrir Documentos.
                Color.clear
                    .frame(height: 0)
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
                    .accessibilityHidden(true)
                    .task { configure() }
            }
            if let draft = docs.unfinishedDraft {
                Section("Borrador sin terminar") {
                    NavigationLink(value: ChannelDestination.newDocument(personal: draft.personal)) {
                        DocsContinueRow(
                            title: draft.title.isEmpty ? "Sin título" : draft.title,
                            detail: "Solo tú lo ves, en este dispositivo",
                            systemImage: "square.and.pencil"
                        )
                    }
                }
            }
            if let entry = docs.lastOpened, !docs.deniedIDs.contains(entry.id) {
                Section("Seguir leyendo") {
                    NavigationLink(value: ChannelDestination.resumeDocument(entry.id)) {
                        DocsContinueRow(
                            title: entry.title,
                            detail: DocsContinueRow.detail(entry, timeZone: space.timeZone),
                            systemImage: "book"
                        )
                    }
                    .accessibilityHint("Abre el documento donde lo dejaste")
                }
            }
        }
    }

    private func configure() {
        docs.configure(guildID: space.channel.guildId, channelID: space.channel.channelId, userID: session.user?.id)
    }
}

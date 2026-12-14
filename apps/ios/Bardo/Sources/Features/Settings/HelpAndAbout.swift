import SwiftUI
import UIKit

/// Comandos de Bardo en Discord, con los mismos textos que `/ayuda`
/// (src/components.js, HELP_TEXT). Crean contenido en el mismo canal.
enum DiscordSlashCommands {
    struct Command: Identifiable, Hashable {
        let name: String
        let summary: String
        var id: String { name }
    }

    struct Group: Identifiable, Hashable {
        let title: String
        let commands: [Command]
        var id: String { title }
    }

    static let groups: [Group] = [
        Group(title: "Abrir", commands: [
            Command(name: "/bardo", summary: "Abre Bardo en este canal, en Inicio."),
        ]),
        Group(title: "Documentos", commands: [
            Command(name: "/doc-new", summary: "Crea un documento en blanco y te da un botón para editarlo. El título es opcional."),
            Command(name: "/doc-upload", summary: "Sube un archivo Markdown, TXT, PDF o Word (.docx)."),
            Command(name: "/docs", summary: "Lista los documentos del canal con botones para abrirlos."),
        ]),
        Group(title: "Reuniones", commands: [
            Command(name: "/reu-new", summary: "Agenda una reunión. Puedes indicar fecha (AAAA-MM-DD), hora (HH:MM), duración y descripción."),
            Command(name: "/reus", summary: "Muestra las reuniones en curso, programadas y terminadas del canal."),
        ]),
        Group(title: "Tareas", commands: [
            Command(name: "/tarea", summary: "Crea una tarea en el tablero del canal. Puedes sumar responsable y fecha límite; la persona responsable recibe un aviso."),
            Command(name: "/tareas", summary: "Te muestra solo a ti las tareas abiertas del canal. Con mias:true, solo las tuyas."),
        ]),
        Group(title: "Ayuda", commands: [
            Command(name: "/ayuda", summary: "Muestra esta guía."),
            Command(name: "/upload-docs", summary: "Nombre antiguo de /doc-upload; hace lo mismo."),
        ]),
    ]

    static let recoveryNote = "Si te falta contenido de una versión anterior, pide ayuda a quien administra Bardo. Mientras tanto, usa el mismo dispositivo y no borres los datos de Discord o del navegador: ahí puede quedar una copia. Bardo no recupera esas copias por su cuenta porque no puede comprobar a qué cuenta pertenecen."

    /// Enlace al canal en Discord (abre la app de Discord si está instalada).
    static func discordURL(guildID: String, channelID: String) -> URL? {
        URL(string: "https://discord.com/channels/\(guildID)/\(channelID)")
    }
}

/// «Ayuda y comandos»: lo que se puede hacer desde Discord en el mismo canal.
struct HelpCommandsView: View {
    @Environment(ChannelSpace.self) private var space: ChannelSpace?
    @State private var copied: String?

    var body: some View {
        List {
            Section {
                Text("Escribe estos comandos en el chat del canal de Discord. Lo que crean aparece aquí, en el mismo canal.")
                    .foregroundStyle(.secondary)
                if let space, let url = DiscordSlashCommands.discordURL(guildID: space.channel.guildId, channelID: space.channel.channelId) {
                    Link(destination: url) {
                        Label("Abrir #\(space.channelName) en Discord", systemImage: "arrow.up.forward.app")
                    }
                }
            }

            ForEach(DiscordSlashCommands.groups) { group in
                Section(group.title) {
                    ForEach(group.commands) { command in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(command.name)
                                .font(.body.monospaced().weight(.semibold))
                            Text(command.summary)
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        }
                        .padding(.vertical, 2)
                        .accessibilityElement(children: .combine)
                        .accessibilityHint("Mantén presionado para copiar el comando")
                        .contextMenu {
                            Button("Copiar \(command.name)", systemImage: "doc.on.doc") {
                                UIPasteboard.general.string = command.name
                                copied = command.name
                            }
                        }
                    }
                }
            }

            Section("Recuperar contenido anterior") {
                Text(DiscordSlashCommands.recoveryNote)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
        }
        .navigationTitle("Ayuda y comandos")
        .navigationBarTitleDisplayMode(.inline)
        .sensoryFeedback(.success, trigger: copied)
    }
}

/// «Acerca de Bardo»: versión y el aviso de beta (BetaNotice.jsx).
struct AboutBardoView: View {
    private var version: String {
        let info = Bundle.main.infoDictionary
        let short = info?["CFBundleShortVersionString"] as? String ?? "—"
        let build = info?["CFBundleVersion"] as? String ?? "—"
        return "\(short) (\(build))"
    }

    var body: some View {
        List {
            Section {
                VStack(spacing: 12) {
                    BardoMark()
                        .frame(width: 64, height: 64)
                    HStack(spacing: 8) {
                        Text("Bardo")
                            .font(.bardoDisplay(.title2))
                        BetaBadge()
                    }
                    Text("Documentos, reuniones y tareas de tus canales de Discord.")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 8)
            }

            Section {
                BetaNote()
            }

            Section {
                LabeledContent("Versión", value: version)
                if BardoConfig.isDemo {
                    Label("Versión de prueba: los servidores, canales y contenidos son de ejemplo y los cambios se pierden al cerrar la app.", systemImage: "testtube.2")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .navigationTitle("Acerca de Bardo")
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// El aviso de beta: qué significa y dónde avisar si algo falla.
struct BetaNote: View {
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            BetaBadge()
            Text("Bardo está en beta. Si algo no funciona, cuéntanos en el chat del canal.")
                .font(.subheadline)
        }
        .accessibilityElement(children: .combine)
    }
}

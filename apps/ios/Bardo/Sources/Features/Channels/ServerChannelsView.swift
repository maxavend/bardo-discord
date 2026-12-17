import SwiftUI

/// Canales de un servidor, como en la web (ServerChannels.jsx): primero los que
/// tienen contenido (lo más reciente arriba), después los vacíos y, si falta el
/// resumen de alguno, «Contenido sin consultar». El directorio se puede usar
/// mientras se consulta el contenido.
struct ServerChannelsView: View {
    let guild: Guild

    @Environment(\.bardoAPI) private var api
    @Environment(ChannelRouter.self) private var router
    @Environment(\.openWindow) private var openWindow
    @Environment(\.supportsMultipleWindows) private var supportsMultipleWindows

    @State private var state: LoadState<Guild?> = .loading
    @State private var summary: [String: ChannelContent]?
    @State private var summaryLoading = true
    @State private var summaryFailed = false
    @State private var query = ""
    @State private var opening: String?

    var body: some View {
        content
            .loadingTransition(state.value == nil)
            .navigationTitle(guild.name)
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $query, prompt: "Buscar canal")
            .refreshable { await load() }
            .task { await load() }
    }

    @ViewBuilder
    private var content: some View {
        switch state {
        case .loading:
            List {
                Section {
                    ForEach(0..<6, id: \.self) { index in
                        ChannelRow(channel: DiscordChannel(id: "p", name: "nombre-del-canal", type: 0, category: nil), detail: "Consultando el contenido…", updated: nil)
                            .skeleton(label: "Buscando tus canales…")
                            .accessibilityHidden(index > 0)
                    }
                }
            }
            .scrollDisabled(true)
        case .failed(let error):
            ContentUnavailableView {
                Label("No pudimos ver los canales", systemImage: error == .offline ? "wifi.exclamationmark" : "exclamationmark.triangle")
            } description: {
                Text(error.errorDescription ?? "")
            } actions: {
                Button("Intentar de nuevo") { Task { await load() } }
                    .buttonStyle(.glassProminent)
            }
        case .loaded(nil):
            ContentUnavailableView {
                Label("Este servidor no está disponible", systemImage: "server.rack")
            } description: {
                Text("Comprueba que sigues en el servidor y que Bardo está instalado. También puedes volver a Mis servidores y elegir otro.")
            } actions: {
                Button("Intentar de nuevo") { Task { await load() } }
            }
        case .loaded(let loaded?) where (loaded.channels ?? []).isEmpty:
            ContentUnavailableView {
                Label("No hay canales disponibles", systemImage: "number")
            } description: {
                Text("Bardo está en este servidor, pero no encontramos canales a los que tengas acceso. Pide a su administrador que revise tus permisos y los de Bardo; después, actualiza.")
            }
        case .loaded(let loaded?):
            list(loaded)
        }
    }

    private func list(_ loaded: Guild) -> some View {
        let channels = ServerChannelGroups.filter(loaded.channels ?? [], query: query)
        let groups = ServerChannelGroups.make(channels, summary: summary)

        return List {
            if summaryLoading {
                Section {
                    Label {
                        Text(summary == nil ? "Consultando el contenido de tus canales…" : "Actualizando el contenido…")
                    } icon: {
                        ProgressView()
                    }
                    .foregroundStyle(.secondary)
                }
            } else if summaryFailed {
                Section {
                    Label(summary == nil
                          ? "No pudimos consultar el contenido. Puedes entrar a cualquier canal o reintentar."
                          : "No pudimos actualizar el contenido. Mostramos el último resumen disponible.",
                          systemImage: "exclamationmark.triangle")
                        .foregroundStyle(.orange)
                    Button("Reintentar resumen") { Task { await loadSummary() } }
                }
            }

            if !groups.populated.isEmpty {
                Section {
                    ForEach(groups.populated) { channel in
                        link(channel, in: loaded, content: summary?[channel.id])
                    }
                } header: {
                    SectionCountHeader(title: "Con contenido", count: groups.populated.count)
                } footer: {
                    Text("Contenido sin archivar. Los cambios más recientes aparecen primero.")
                }
            }

            if !groups.empty.isEmpty {
                categorized(groups.empty, title: "Canales sin contenido",
                            description: "Entra a un canal para crear un documento, reunión o tarea.", in: loaded)
            }

            if !groups.unknown.isEmpty {
                categorized(groups.unknown, title: summary == nil ? "Todos los canales" : "Contenido sin consultar",
                            description: summary == nil ? nil : "Estos canales siguen disponibles, pero aún no tenemos su resumen.", in: loaded)
            }
        }
        .overlay {
            if channels.isEmpty && !query.isEmpty {
                ContentUnavailableView.search(text: query)
            }
        }
        .animation(.smooth, value: summaryLoading)
    }

    /// Un grupo con sus categorías de Discord, en el orden de Discord.
    private func categorized(_ channels: [DiscordChannel], title: String, description: String?, in loaded: Guild) -> some View {
        let categories = ServerChannelGroups.categories(channels)
        let showsCategories = categories.count > 1 || categories.first?.name != ServerChannelGroups.defaultCategory
        return Section {
            ForEach(categories, id: \.name) { category in
                if showsCategories {
                    Text(category.name)
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .textCase(.uppercase)
                        .accessibilityAddTraits(.isHeader)
                        .listRowSeparator(.hidden, edges: .bottom)
                }
                ForEach(category.channels) { channel in
                    link(channel, in: loaded, content: nil)
                }
            }
        } header: {
            SectionCountHeader(title: title, count: channels.count)
        } footer: {
            if let description { Text(description) }
        }
    }

    private func link(_ channel: DiscordChannel, in loaded: Guild, content: ChannelContent?) -> some View {
        let ref = ChannelRef(guildId: loaded.id, guildName: loaded.name, guildIcon: loaded.icon, channelId: channel.id, channelName: channel.name)
        let detail: String? = content.map { content in
            [HomeLogic.contentCounts(content), channel.category ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")
        }
        let busy = opening == channel.id
        return Button {
            opening = channel.id
            router.open(ref)
            // Abrir el canal que ya está abierto (desde la hoja) no cierra esta
            // lista: sin esto, todas las filas quedarían deshabilitadas.
            Task {
                try? await Task.sleep(for: .seconds(2))
                if opening == channel.id { opening = nil }
            }
        } label: {
            HStack {
                ChannelRow(channel: channel, detail: detail?.isEmpty == false ? detail : nil, updated: content?.updatedDate)
                if busy {
                    Spacer(minLength: 8)
                    Text("Abriendo…")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .tint(.primary)
        .disabled(opening != nil)
        .accessibilityValue(busy ? "Abriendo…" : "")
        // Como los recientes: otra ventana (iPad) y los enlaces del canal.
        .contextMenu {
            if supportsMultipleWindows {
                Button("Abrir en una ventana nueva", systemImage: "macwindow.badge.plus") {
                    openWindow(id: BardoWindows.channel, value: ref)
                }
            }
            ChannelExternalActions(channel: ref)
        }
    }

    private func load() async {
        let summaryTask = Task { await loadSummary() }
        do {
            let loaded = try await api.guild(guild.id)
            withAnimation(.smooth) { state = .loaded(loaded) }
        } catch BardoError.sessionEnded {
        } catch {
            if state.value == nil { state = .failed(error.asBardoError) }
        }
        await summaryTask.value
    }

    private func loadSummary() async {
        summaryLoading = true
        summaryFailed = false
        defer { summaryLoading = false }
        do {
            let result = try await api.channelContent(guildID: guild.id)
            guard let byID = ServerChannelGroups.validated(result, guildID: guild.id) else {
                summaryFailed = true
                return
            }
            withAnimation(.smooth) { summary = byID }
        } catch BardoError.sessionEnded {
        } catch {
            // Sin resumen se puede entrar igual a cualquier canal; el último se conserva.
            summaryFailed = true
        }
    }
}

/// Grupos de la lista de canales (ServerChannels.jsx), sin la interfaz.
enum ServerChannelGroups {
    static let defaultCategory = "Canales"

    struct Category {
        let name: String
        let channels: [DiscordChannel]
    }

    /// Con contenido (lo más reciente primero), vacíos según el resumen, y sin resumen.
    static func make(_ channels: [DiscordChannel], summary: [String: ChannelContent]?) -> (populated: [DiscordChannel], empty: [DiscordChannel], unknown: [DiscordChannel]) {
        var populated: [DiscordChannel] = []
        var empty: [DiscordChannel] = []
        var unknown: [DiscordChannel] = []
        for channel in channels {
            guard let content = summary?[channel.id] else {
                unknown.append(channel)
                continue
            }
            if content.hasContent { populated.append(channel) } else { empty.append(channel) }
        }
        let order = Dictionary(uniqueKeysWithValues: populated.enumerated().map { ($0.element.id, $0.offset) })
        populated.sort {
            let a = summary?[$0.id]?.updatedAt ?? 0, b = summary?[$1.id]?.updatedAt ?? 0
            return a != b ? a > b : (order[$0.id] ?? 0) < (order[$1.id] ?? 0)
        }
        return (populated, empty, unknown)
    }

    /// Por categoría, en el orden en que aparecen; sin categoría, «Canales».
    static func categories(_ channels: [DiscordChannel]) -> [Category] {
        var order: [String] = []
        var byName: [String: [DiscordChannel]] = [:]
        for channel in channels {
            let name = channel.category.flatMap { $0.isEmpty ? nil : $0 } ?? defaultCategory
            if byName[name] == nil { order.append(name) }
            byName[name, default: []].append(channel)
        }
        return order.map { Category(name: $0, channels: byName[$0] ?? []) }
    }

    /// Búsqueda por nombre y categoría.
    static func filter(_ channels: [DiscordChannel], query: String) -> [DiscordChannel] {
        let words = query.split(whereSeparator: \.isWhitespace)
        guard !words.isEmpty else { return channels }
        return channels.filter { channel in
            let haystack = "\(channel.name) \(channel.category ?? "")"
            return words.allSatisfy { haystack.range(of: $0, options: [.caseInsensitive, .diacriticInsensitive]) != nil }
        }
    }

    /// Como la web: el resumen tiene que ser de este servidor y con conteos válidos.
    static func validated(_ summary: ChannelContentSummary, guildID: String) -> [String: ChannelContent]? {
        guard summary.guildId == guildID else { return nil }
        let valid = summary.channels.allSatisfy { item in
            item.documents >= 0 && item.meetings >= 0 && item.tasks >= 0 && (item.updatedAt.map { $0 > 0 && $0 <= 8.64e15 } ?? true)
        }
        guard valid else { return nil }
        return Dictionary(summary.channels.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    }
}

/// Título de grupo con su cantidad («Con contenido 3»).
private struct SectionCountHeader: View {
    let title: String
    let count: Int

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title)
            Spacer()
            Text("\(count)")
                .monospacedDigit()
                .foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(title), \(count == 1 ? "1 canal" : "\(count) canales")")
        .accessibilityAddTraits(.isHeader)
    }
}

struct ChannelRow: View {
    let channel: DiscordChannel
    let detail: String?
    let updated: Date?

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: channel.symbol)
                .font(.body.weight(.medium))
                .foregroundStyle(.secondary)
                .frame(width: 28)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(channel.name)
                    .font(.headline)
                if let detail {
                    Text(detail)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                if let updated {
                    Text("Actualizado el \(BardoDates.dayMonthYear(updated))")
                        .font(.footnote)
                        .foregroundStyle(.tertiary)
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(channel.isVoice ? "Canal de voz \(channel.name)" : "Canal \(channel.name)")
        .accessibilityValue([detail, updated.map { "Actualizado el \(BardoDates.dayMonthYear($0))" }].compactMap { $0 }.joined(separator: ", "))
    }
}

#if DEBUG
#Preview("Canales de Estudio Norte") {
    NavigationStack {
        ServerChannelsView(guild: DemoBardoAPI.studio)
    }
    .environment(ChannelRouter())
    .bardoPreviewEnvironment()
}
#endif

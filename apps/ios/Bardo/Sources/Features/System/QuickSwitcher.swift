import SwiftUI

/// Búsqueda del selector rápido: sin tildes ni mayúsculas, todas las palabras
/// deben aparecer, y el nombre del canal pesa más que el del servidor.
enum QuickSwitcherSearch {
    nonisolated static func normalize(_ text: String) -> String {
        text.folding(options: [.diacriticInsensitive, .caseInsensitive, .widthInsensitive], locale: Locale(identifier: "es"))
            .lowercased()
            .split(whereSeparator: \.isWhitespace)
            .map { $0.hasPrefix("#") ? String($0.dropFirst()) : String($0) }
            .filter { !$0.isEmpty }
            .joined(separator: " ")
    }

    /// 0 nombre exacto, 1 empieza igual, 2 lo contiene, 3 el servidor empieza
    /// igual, 4 las palabras están repartidas; nil si no coincide.
    static func score(channelName: String, guildName: String, query: String) -> Int? {
        let term = normalize(query)
        guard !term.isEmpty else { return 4 }
        let channel = normalize(channelName)
        let guild = normalize(guildName)
        let haystack = "\(channel) \(guild)"
        let words = term.split(separator: " ").map(String.init)
        guard words.allSatisfy({ haystack.contains($0) }) else { return nil }
        if channel == term { return 0 }
        if channel.hasPrefix(term) { return 1 }
        if channel.contains(term) { return 2 }
        if guild.hasPrefix(term) { return 3 }
        return 4
    }

    struct Match: Hashable, Identifiable {
        let channel: ChannelRef
        let isVoice: Bool
        let isRecent: Bool
        let score: Int
        var id: String { channel.id }
    }

    /// Canales que coinciden, los recientes primero en cada nivel, sin repetir.
    static func rank(guilds: [Guild], recents: [ChannelRef], query: String, limit: Int = 50) -> [Match] {
        let recentIDs = Set(recents.map(\.id))
        var seen = Set<String>()
        var matches: [Match] = []
        for guild in guilds {
            for channel in guild.channels ?? [] {
                let ref = ChannelRef(guildId: guild.id, guildName: guild.name, guildIcon: guild.icon, channelId: channel.id, channelName: channel.name)
                guard seen.insert(ref.id).inserted,
                      let score = score(channelName: channel.name, guildName: guild.name, query: query) else { continue }
                matches.append(Match(channel: ref, isVoice: channel.isVoice, isRecent: recentIDs.contains(ref.id), score: score))
            }
        }
        // Recientes que no vinieron en el directorio (servidor parcial) también cuentan.
        for recent in recents where !seen.contains(recent.id) && !recent.channelName.isEmpty {
            if let score = score(channelName: recent.channelName, guildName: recent.guildName, query: query) {
                matches.append(Match(channel: recent, isVoice: false, isRecent: true, score: score))
            }
        }
        return Array(matches.sorted { a, b in
            if a.score != b.score { return a.score < b.score }
            if a.isRecent != b.isRecent { return a.isRecent }
            let order = a.channel.channelName.localizedStandardCompare(b.channel.channelName)
            if order != .orderedSame { return order == .orderedAscending }
            return a.channel.guildName.localizedStandardCompare(b.channel.guildName) == .orderedAscending
        }.prefix(limit))
    }
}

/// «Ir a un canal» (⌘K): canales de todos tus servidores, recientes y acciones,
/// como el selector rápido de Bardo Desktop (DesktopShell.jsx).
struct QuickSwitcherView: View {
    @Environment(\.bardoAPI) private var api
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openWindow) private var openWindow
    @Environment(\.supportsMultipleWindows) private var supportsMultipleWindows
    @Environment(ChannelRouter.self) private var router
    @Environment(RecentChannels.self) private var recents

    @State private var state: LoadState<[Guild]> = .loading
    @State private var query = ""
    @State private var searching = true

    var body: some View {
        NavigationStack {
            list
                .navigationTitle("Ir a un canal")
                .navigationBarTitleDisplayMode(.inline)
                .searchable(text: $query, isPresented: $searching, placement: .navigationBarDrawer(displayMode: .always), prompt: "Buscar canal o servidor…")
                .onSubmit(of: .search) {
                    if let first = matches.first { open(first.channel) }
                }
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cerrar", systemImage: "xmark") { dismiss() }
                    }
                }
        }
        .task { await load() }
    }

    private var guilds: [Guild] { state.value ?? [] }
    private var matches: [QuickSwitcherSearch.Match] {
        QuickSwitcherSearch.rank(guilds: guilds, recents: recents.channels, query: query)
    }
    private var otherRecents: [ChannelRef] {
        recents.channels.filter { $0.id != router.current?.id && !$0.channelName.isEmpty }
    }

    @ViewBuilder
    private var list: some View {
        List {
            if case .failed(let error) = state {
                Section {
                    Label(error.errorDescription ?? "No pudimos leer tus canales. Inténtalo de nuevo.", systemImage: "exclamationmark.triangle")
                        .foregroundStyle(.orange)
                    Button("Intentar de nuevo") { Task { await load() } }
                }
            } else if case .loading = state {
                Section {
                    Label {
                        Text("Buscando tus canales…")
                    } icon: {
                        ProgressView()
                    }
                    .foregroundStyle(.secondary)
                }
            }

            if query.isEmpty {
                actions
                if !otherRecents.isEmpty {
                    Section("Recientes") {
                        ForEach(otherRecents) { channel in row(channel, isVoice: false) }
                    }
                }
                ForEach(guilds) { guild in
                    let channels = guild.channels ?? []
                    if !channels.isEmpty {
                        Section(guild.name) {
                            ForEach(channels) { channel in
                                row(ChannelRef(guildId: guild.id, guildName: guild.name, guildIcon: guild.icon, channelId: channel.id, channelName: channel.name),
                                    isVoice: channel.isVoice, showsGuild: false)
                            }
                        }
                    }
                }
            } else {
                Section {
                    ForEach(matches) { match in row(match.channel, isVoice: match.isVoice) }
                }
            }
        }
        .overlay {
            if !query.isEmpty, matches.isEmpty, state.value != nil {
                ContentUnavailableView("Ningún canal coincide", systemImage: "magnifyingglass", description: Text("Prueba con otro nombre de canal o de servidor."))
            }
        }
    }

    @ViewBuilder
    private var actions: some View {
        Section("Acciones") {
            if router.current != nil {
                Button {
                    dismiss()
                    router.apply(.target(.newDocument(title: nil)))
                } label: {
                    Label("Nuevo documento", systemImage: "doc.badge.plus")
                }
                Button {
                    dismiss()
                    router.apply(.newTask)
                } label: {
                    Label("Nueva tarea", systemImage: "checklist")
                }
                Button {
                    dismiss()
                    router.apply(.newMeeting)
                } label: {
                    Label("Nueva reunión", systemImage: "calendar.badge.plus")
                }
            }
            Button {
                dismiss()
                router.close()
            } label: {
                Label("Mis servidores", systemImage: "server.rack")
            }
        }
        .tint(.primary)
    }

    private func row(_ channel: ChannelRef, isVoice: Bool, showsGuild: Bool = true) -> some View {
        Button {
            open(channel)
        } label: {
            HStack(spacing: 10) {
                Image(systemName: isVoice ? "mic" : "number")
                    .foregroundStyle(.secondary)
                    .frame(width: 22)
                    .accessibilityHidden(true)
                Text(channel.channelName)
                    .lineLimit(1)
                Spacer(minLength: 8)
                if showsGuild {
                    Text(channel.guildName)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                if channel.id == router.current?.id {
                    Image(systemName: "checkmark")
                        .foregroundStyle(.tint)
                        .accessibilityLabel("Abierto")
                }
            }
            .accessibilityElement(children: .combine)
        }
        .tint(.primary)
        .contextMenu {
            if supportsMultipleWindows {
                Button("Abrir en una ventana nueva", systemImage: "macwindow.badge.plus") {
                    dismiss()
                    openWindow(id: BardoWindows.channel, value: channel)
                }
            }
            ChannelExternalActions(channel: channel)
        }
    }

    private func open(_ channel: ChannelRef) {
        dismiss()
        // Lo que se pidió sin canal abierto (Atajo, ⌘N) se cumple en el elegido.
        router.open(channel, destination: router.current == nil ? router.pending : nil)
    }

    private func load() async {
        if state.value == nil { state = .loading }
        state = state.merging(await Result.capture { try await api.allChannels().guilds })
    }
}

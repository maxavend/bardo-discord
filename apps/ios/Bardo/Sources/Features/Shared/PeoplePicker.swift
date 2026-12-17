import SwiftUI
import Observation

/// Selector de personas del canal, compartido por Tareas y Reuniones.
/// Dueño: equipo de Tareas.
///
/// - «Tú» y «Sin responsable» van primero (en selección simple).
/// - Busca en la lista del canal y, si el directorio está incompleto (servidor
///   grande), también en Discord, con espera entre letras y respetando el
///   «espera N segundos» del servidor.
/// - Roles del servidor: con `roleSelection` se eligen como participantes; sin
///   él, sirven de filtro.
/// - Invitados opcionales («Agregar a «X»»), con id `custom-…`.
///
/// Es contenido para una pila de navegación (se empuja o va dentro de
/// `PeoplePickerSheet`). En selección simple, elegir cierra la pantalla.
struct PeoplePicker: View {
    let title: String
    let allowsMultiple: Bool
    @Binding var selection: [DiscordMember]

    var allowsGuests = false
    var roleSelection: Binding<[DiscordRole]>? = nil
    /// Texto de la fila que deja la selección vacía (solo selección simple); nil la oculta.
    var noneLabel: String? = "Sin responsable"
    var pinsMe = true

    @Environment(ChannelSpace.self) private var space
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss

    @State private var query = ""
    @State private var roleFilter: DiscordRole?
    @State private var changed = 0

    init(title: String, allowsMultiple: Bool = false, selection: Binding<[DiscordMember]>) {
        self.title = title
        self.allowsMultiple = allowsMultiple
        _selection = selection
    }

    init(title: String, allowsMultiple: Bool = false, selection: Binding<[DiscordMember]>,
         allowsGuests: Bool, roleSelection: Binding<[DiscordRole]>? = nil,
         noneLabel: String? = "Sin responsable", pinsMe: Bool = true) {
        self.init(title: title, allowsMultiple: allowsMultiple, selection: selection)
        self.allowsGuests = allowsGuests
        self.roleSelection = roleSelection
        self.noneLabel = noneLabel
        self.pinsMe = pinsMe
    }

    private var directory: PeopleDirectory { PeopleDirectory.for(space) }

    private var me: DiscordMember? {
        guard let user = session.user else { return nil }
        return directory.member(user.id) ?? DiscordMember(
            id: user.id, username: user.username, globalName: user.globalName,
            tag: "@\(user.displayName)", roles: nil, avatar: user.avatarURL?.absoluteString
        )
    }

    var body: some View {
        List {
            statusSection
            if trimmed.isEmpty && roleFilter == nil {
                pinnedSection
            }
            if !selection.isEmpty && allowsMultiple && trimmed.isEmpty {
                Section("Seleccionadas") {
                    ForEach(selection) { member in row(member) }
                }
            }
            rolesSection
            peopleSection
            guestSection
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Buscar persona del servidor…")
        .autocorrectionDisabled()
        .textInputAutocapitalization(.never)
        .task { await directory.load() }
        .task(id: trimmed) { await directory.search(trimmed) }
        .sensoryFeedback(.selection, trigger: changed)
        .overlay {
            if case .failed(let error) = directory.state, directory.members.isEmpty {
                ContentUnavailableView {
                    Label("No se pudo cargar la lista de personas", systemImage: "person.crop.circle.badge.exclamationmark")
                } description: {
                    Text(error.errorDescription ?? "")
                } actions: {
                    Button("Reintentar") { Task { await directory.load(force: true) } }
                        .buttonStyle(.glassProminent)
                }
            }
        }
    }

    // MARK: Secciones

    private var trimmed: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

    @ViewBuilder
    private var statusSection: some View {
        if let status = directory.status(for: trimmed) {
            Section {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 8) {
                        if directory.searching { ProgressView().controlSize(.small) }
                        Text(status)
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                    if directory.searchFailed {
                        Button("Reintentar búsqueda") { Task { await directory.search(trimmed, force: true) } }
                            .font(.footnote.weight(.semibold))
                            .buttonStyle(.borderless)
                    }
                }
                .accessibilityElement(children: .combine)
            }
        }
    }

    @ViewBuilder
    private var pinnedSection: some View {
        let showNone = !allowsMultiple && noneLabel != nil
        if (pinsMe && me != nil) || showNone {
            Section {
                if pinsMe, let me {
                    row(me, label: "Tú")
                }
                if showNone, let noneLabel {
                    Button {
                        selection = []
                        changed += 1
                        dismiss()
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "person.crop.circle.badge.xmark")
                                .font(.title2)
                                .foregroundStyle(.secondary)
                                .frame(width: 32)
                                .accessibilityHidden(true)
                            Text(noneLabel).foregroundStyle(.primary)
                            Spacer()
                            if selection.isEmpty {
                                Image(systemName: "checkmark").foregroundStyle(.tint).accessibilityHidden(true)
                            }
                        }
                    }
                    .accessibilityAddTraits(selection.isEmpty ? .isSelected : [])
                }
            }
        }
    }

    @ViewBuilder
    private var rolesSection: some View {
        let roles = directory.roles.filter { role in
            trimmed.isEmpty || role.name.localizedStandardContains(trimmed)
        }
        if !roles.isEmpty {
            Section("Roles del servidor") {
                ForEach(roles) { role in
                    roleRow(role)
                }
            }
        }
    }

    private func roleRow(_ role: DiscordRole) -> some View {
        let selected = roleSelection?.wrappedValue.contains(where: { $0.id == role.id }) ?? (roleFilter?.id == role.id)
        return Button {
            if let roleSelection {
                if selected {
                    roleSelection.wrappedValue.removeAll { $0.id == role.id }
                } else {
                    roleSelection.wrappedValue.append(role)
                }
            } else {
                roleFilter = selected ? nil : role
            }
            changed += 1
        } label: {
            HStack(spacing: 12) {
                Image(systemName: "at")
                    .font(.headline)
                    .foregroundStyle(Color(tasksHex: role.color) ?? .secondary)
                    .frame(width: 32, height: 32)
                    .background(.fill.tertiary, in: .circle)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(role.name).foregroundStyle(.primary)
                    if let count = role.memberCount {
                        Text(count == 1 ? "1 persona" : "\(count) personas")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }
                Spacer()
                if selected {
                    Image(systemName: roleSelection == nil ? "line.3.horizontal.decrease.circle.fill" : "checkmark")
                        .foregroundStyle(.tint)
                        .accessibilityHidden(true)
                }
            }
        }
        .accessibilityLabel("Rol \(role.name)")
        .accessibilityHint(roleSelection == nil ? "Muestra solo a las personas con este rol" : "")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    @ViewBuilder
    private var peopleSection: some View {
        let people = visiblePeople
        let header = (directory.isComplete ? "Personas del canal" : "Personas del servidor")
            + (allowsGuests && selection.contains(where: \.isGuest) ? " e invitados" : "")
        Section {
            if directory.state == .loading && directory.members.isEmpty {
                ForEach(0..<4, id: \.self) { index in
                    Label("Nombre de una persona", systemImage: "person.circle")
                        .skeleton(label: "Cargando personas…")
                        .accessibilityHidden(index > 0)
                }
            } else if people.isEmpty {
                if !trimmed.isEmpty && !directory.searching {
                    Text("No hay resultados para esta búsqueda.")
                        .foregroundStyle(.secondary)
                }
            } else {
                ForEach(people) { member in row(member) }
            }
        } header: {
            Text(roleFilter.map { "\(header) · \($0.name)" } ?? header)
        }
    }

    @ViewBuilder
    private var guestSection: some View {
        if allowsGuests, !trimmed.isEmpty, trimmed.count <= 100,
           !visiblePeople.contains(where: { $0.displayName.localizedCaseInsensitiveCompare(trimmed) == .orderedSame }) {
            Section {
                Button {
                    let guest = DiscordMember(id: "custom-\(UUID().uuidString.lowercased())", username: nil,
                                              globalName: String(trimmed.prefix(100)), tag: nil, roles: nil, avatar: nil)
                    toggle(guest)
                    query = ""
                } label: {
                    Label("Agregar a «\(trimmed)»", systemImage: "person.badge.plus")
                }
            } footer: {
                Text("Las personas invitadas no reciben avisos en Discord.")
            }
        }
    }

    /// Personas que coinciden con la búsqueda y el filtro de rol (sin «Tú», que va fijo arriba).
    private var visiblePeople: [DiscordMember] {
        let myID = (pinsMe && trimmed.isEmpty && roleFilter == nil) ? me?.id : nil
        return directory.matches(trimmed, role: roleFilter?.id)
            .filter { $0.id != myID }
            .filter { !(allowsMultiple && trimmed.isEmpty && roleFilter == nil && isSelected($0)) }
    }

    // MARK: Filas

    private func isSelected(_ member: DiscordMember) -> Bool {
        selection.contains { $0.id == member.id }
    }

    private func row(_ member: DiscordMember, label: String? = nil) -> some View {
        let selected = isSelected(member)
        return Button {
            toggle(member)
        } label: {
            HStack(spacing: 12) {
                PersonAvatar(id: member.id, name: member.displayName, url: member.avatarURL, side: 32)
                VStack(alignment: .leading, spacing: 2) {
                    Text(label ?? member.displayName)
                        .foregroundStyle(.primary)
                    if member.isGuest {
                        Text("Invitada").font(.footnote).foregroundStyle(.secondary)
                    } else if let handle = label == nil ? member.username : member.displayName, handle != member.displayName || label != nil {
                        Text(label == nil ? "@\(handle)" : handle)
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }
                Spacer()
                if selected {
                    Image(systemName: "checkmark")
                        .foregroundStyle(.tint)
                        .accessibilityHidden(true)
                }
            }
            .contentShape(.rect)
        }
        .accessibilityLabel(label.map { "\($0), \(member.displayName)" } ?? member.displayName)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func toggle(_ member: DiscordMember) {
        changed += 1
        if allowsMultiple {
            if isSelected(member) {
                selection.removeAll { $0.id == member.id }
            } else {
                selection.append(member)
            }
        } else {
            selection = [member]
            dismiss()
        }
    }
}

/// `PeoplePicker` en una hoja con su barra y botón «Listo».
struct PeoplePickerSheet: View {
    let title: String
    var allowsMultiple = false
    @Binding var selection: [DiscordMember]
    var allowsGuests = false
    var roleSelection: Binding<[DiscordRole]>? = nil
    var noneLabel: String? = "Sin responsable"

    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            PeoplePicker(title: title, allowsMultiple: allowsMultiple, selection: $selection,
                         allowsGuests: allowsGuests, roleSelection: roleSelection, noneLabel: noneLabel)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Listo", systemImage: "checkmark", role: .confirm) { dismiss() }
                    }
                }
        }
        .presentationDetents([.medium, .large])
    }
}

// MARK: Directorio del canal

/// Personas y roles de un canal, compartidos por todas las pantallas del canal
/// (una carga por canal), con la búsqueda en Discord cuando el directorio está
/// incompleto. Port de usePeopleSearch / member-search de la web.
@Observable
final class PeopleDirectory {
    enum State: Equatable { case idle, loading, loaded, failed(BardoError) }

    private(set) var state: State = .idle
    private(set) var members: [DiscordMember] = []
    private(set) var roles: [DiscordRole] = []
    private(set) var isComplete = true
    /// Resultados de Discord por búsqueda normalizada.
    private(set) var remote: [String: MemberSearchResult] = [:]
    private(set) var searching = false
    private(set) var searchFailed = false
    private(set) var waitUntil: Date?
    private(set) var lastQuery = ""

    @ObservationIgnored private let api: () -> (any MembersAPI)?
    @ObservationIgnored private var loadedAt: Date?

    init(api: @escaping () -> (any MembersAPI)?) {
        self.api = api
    }

    private static var cache: [String: PeopleDirectory] = [:]

    /// El directorio del canal (uno por canal abierto).
    static func `for`(_ space: ChannelSpace) -> PeopleDirectory {
        if let cached = cache[space.channel.id] { return cached }
        let directory = PeopleDirectory { [weak space] in space?.connection }
        cache[space.channel.id] = directory
        return directory
    }

    /// Se olvida todo al cerrar sesión.
    static func clearAll() { cache = [:] }

    func member(_ id: String) -> DiscordMember? {
        members.first { $0.id == id } ?? remote.values.lazy.flatMap(\.members).first { $0.id == id }
    }

    func avatarURL(_ id: String?) -> URL? {
        id.flatMap { member($0)?.avatarURL }
    }

    func load(force: Bool = false) async {
        if !force, state == .loading { return }
        if !force, state == .loaded, let loadedAt, Date().timeIntervalSince(loadedAt) < 300 { return }
        guard let api = api() else { return }
        if members.isEmpty { state = .loading }
        do {
            let directory = try await api.memberDirectory()
            members = directory.members.sorted { $0.displayName.localizedCaseInsensitiveCompare($1.displayName) == .orderedAscending }
            roles = directory.roles.sorted { ($0.position ?? 0) > ($1.position ?? 0) }
            isComplete = directory.isComplete
            loadedAt = Date()
            state = .loaded
        } catch {
            if members.isEmpty { state = .failed(error.asBardoError) }
        }
    }

    /// Coincidencias locales + de Discord, sin repetir.
    func matches(_ query: String, role: String?) -> [DiscordMember] {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        var seen = Set<String>()
        var result: [DiscordMember] = []
        let fromServer = text.count >= 2 ? (remote[Self.key(text)]?.members ?? []) : []
        let serverIDs = Set(fromServer.map(\.id))
        for member in members + fromServer where seen.insert(member.id).inserted {
            if let role, member.roles?.contains(role) != true { continue }
            // Lo que devolvió Discord ya coincide (por apodo o usuario, que aquí
            // pueden no venir completos): no se vuelve a filtrar por texto.
            if text.isEmpty || serverIDs.contains(member.id) || Self.matches(member, text) { result.append(member) }
        }
        return result
    }

    static func matches(_ member: DiscordMember, _ text: String) -> Bool {
        [member.globalName, member.username, member.tag].compactMap { $0 }.contains { $0.localizedStandardContains(text) }
    }

    private static func key(_ text: String) -> String {
        text.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
    }

    /// Texto de estado para la búsqueda (los de la web).
    func status(for query: String) -> String? {
        guard !query.isEmpty, !isComplete else { return nil }
        if query.count < 2 { return "Escribe al menos 2 letras." }
        if query.count > 100 { return "La búsqueda admite hasta 100 caracteres." }
        if searching { return "Buscando en Discord…" }
        if let waitUntil, waitUntil > Date() {
            let seconds = max(1, Int(waitUntil.timeIntervalSinceNow.rounded(.up)))
            return "Discord está ocupado. Inténtalo de nuevo en \(seconds) \(seconds == 1 ? "segundo" : "segundos")."
        }
        if searchFailed { return "No se pudo buscar en Discord. Inténtalo de nuevo o agrega a la persona como invitada." }
        guard let result = remote[Self.key(query)] else { return nil }
        if result.available == false { return result.message ?? "No se pudo buscar en Discord. Inténtalo de nuevo o agrega a la persona como invitada." }
        if result.truncated == true { return "Hay más coincidencias. Escribe un nombre más completo." }
        if !result.members.isEmpty { return "Puede que no todas tengan acceso a este canal." }
        return nil
    }

    /// Busca en Discord tras una pausa al escribir (se cancela si la persona sigue escribiendo).
    func search(_ query: String, force: Bool = false) async {
        lastQuery = query
        searchFailed = false
        // Una búsqueda anterior que se canceló no deja el «Buscando…» encendido
        // (por ejemplo, si esta ya está en la memoria y vuelve sin preguntar).
        searching = false
        guard !isComplete || state != .loaded, (2...100).contains(query.count) else { return }
        if state != .loaded { await load() }
        guard !isComplete, let api = api() else { return }
        let key = Self.key(query)
        if !force, remote[key] != nil { return }
        try? await Task.sleep(for: .milliseconds(350))
        guard !Task.isCancelled else { return }
        while let waitUntil, waitUntil > Date() {
            // Respeta la espera que pidió Discord; el texto muestra la cuenta regresiva.
            try? await Task.sleep(for: .seconds(1))
            guard !Task.isCancelled else { return }
            self.waitUntil = waitUntil
        }
        waitUntil = nil
        searching = true
        defer { if lastQuery == query { searching = false } }
        do {
            let result = try await api.searchMembers(query: query)
            remote[key] = result
        } catch {
            guard !Task.isCancelled, lastQuery == query else { return }
            let failure = error.asBardoError
            if failure.status == 429 {
                waitUntil = Date().addingTimeInterval(max(1, failure.retryAfter ?? 3))
                searching = false
                await search(query, force: true)
            } else if failure != .cancelled {
                searchFailed = true
            }
        }
    }
}

// MARK: Avatar

/// Foto de Discord o, si no hay, iniciales sobre el color de la persona (como la web).
struct PersonAvatar: View {
    let id: String?
    let name: String?
    var url: URL? = nil
    var side: CGFloat = 26

    @ScaledMetric(relativeTo: .caption) private var scale: CGFloat = 1

    /// Paleta de Discord y hashColor de kanban-ui.jsx (suma de códigos del id).
    static let palette = ["5865F2", "57F287", "FEE75C", "EB459E", "00A8FC", "ED4245", "9B59B6", "E67E22"]

    static func color(for seed: String?) -> Color {
        let total = (seed ?? "").unicodeScalars.reduce(0) { sum, scalar in
            sum + Int(scalar.value > 0xFFFF ? 0xD800 + ((scalar.value - 0x10000) >> 10) : scalar.value)
        }
        return Color(tasksHex: palette[total % palette.count]) ?? .gray
    }

    static func initials(_ name: String?) -> String {
        let parts = (name ?? "").split(whereSeparator: \.isWhitespace).prefix(2)
        let text = parts.compactMap { $0.first.map(String.init) }.joined().uppercased()
        return text.isEmpty ? "?" : text
    }

    var body: some View {
        let size = side * scale
        let tint = Self.color(for: id ?? name)
        Group {
            if let url {
                AsyncImage(url: url, transaction: Transaction(animation: .default)) { phase in
                    if let image = phase.image {
                        image.resizable().scaledToFill()
                    } else {
                        initialsView(tint)
                    }
                }
            } else {
                initialsView(tint)
            }
        }
        .frame(width: size, height: size)
        .clipShape(.circle)
        .accessibilityHidden(true)
    }

    private func initialsView(_ tint: Color) -> some View {
        Text(Self.initials(name))
            .font(.caption2.weight(.semibold))
            .lineLimit(1)
            .minimumScaleFactor(0.5)
            .foregroundStyle(tint)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(tint.opacity(0.19))
    }
}

#if DEBUG
#Preview("Selector de personas") {
    @Previewable @State var selection: [DiscordMember] = []
    ChannelPreview {
        NavigationStack {
            PeoplePicker(title: "Responsable", selection: $selection)
        }
    }
}
#endif

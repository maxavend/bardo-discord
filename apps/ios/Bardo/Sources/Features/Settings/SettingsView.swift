import SwiftUI

/// Pantallas de Ajustes y de la cuenta.
enum SettingsPage: Hashable, Identifiable {
    case personal, space, server, aiConnections, help, about

    var id: Self { self }
}

/// Ajustes en una hoja: tu perfil, tus preferencias, este canal, el servidor,
/// conexiones de IA, ayuda y «Acerca de». Con `initialPage` abre directo en
/// esa pantalla (atrás vuelve a Ajustes). Dentro de un canal usa su token; en
/// Mis servidores pide el de un canal reciente para lo personal.
struct SettingsSheet: View {
    var initialPage: SettingsPage? = nil

    @Environment(ChannelSpace.self) private var space: ChannelSpace?
    @Environment(RecentChannels.self) private var recents
    @Environment(\.bardoAPI) private var bardoAPI
    @Environment(\.dismiss) private var dismiss

    @State private var store: SettingsStore?
    @State private var path: [SettingsPage] = []

    var body: some View {
        NavigationStack(path: $path) {
            Group {
                if let store {
                    SettingsHomeView(store: store)
                } else {
                    SkeletonForm(label: "Cargando ajustes…")
                        .navigationTitle("Ajustes")
                        .navigationBarTitleDisplayMode(.inline)
                }
            }
            .navigationDestination(for: SettingsPage.self) { page in
                if let store {
                    SettingsPageView(page: page, store: store)
                        // Abierta directo en una pantalla (menú del avatar), la
                        // hoja también se cierra desde ahí, no solo deslizando.
                        .toolbar {
                            ToolbarItem(placement: .confirmationAction) {
                                Button("Listo", systemImage: "checkmark", role: .confirm) { dismiss() }
                            }
                        }
                }
            }
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Listo", systemImage: "checkmark", role: .confirm) { dismiss() }
                }
            }
        }
        // «Nombre guardado.», «Se revocó esta conexión…»: el aviso común, sobre la hoja.
        .toastHost(.modal)
        .preferredColorScheme(PersonalPreferences.shared.colorScheme)
        .task {
            guard store == nil else { return }
            let made = makeStore()
            store = made
            if let initialPage { path = [initialPage] }
            await made.load()
        }
    }

    private func makeStore() -> SettingsStore {
        if let space, let connection = space.connection {
            let store = SettingsStore(api: connection, hasChannel: true)
            store.onContextChange = { [weak space] in await space?.reloadContext() }
            return store
        }
        let recent = recents.channels.first
        let api = bardoAPI
        return SettingsStore {
            guard let recent else {
                throw BardoError.server(status: 403, code: "channel_required", message: "Abre un canal para ver y cambiar estos ajustes.")
            }
            return try await api.openChannel(recent)
        }
    }
}

/// Raíz de Ajustes.
private struct SettingsHomeView: View {
    let store: SettingsStore

    @Environment(SessionStore.self) private var session
    @Environment(RecentChannels.self) private var recents
    @Environment(ChannelSpace.self) private var space: ChannelSpace?
    @State private var confirmSignOut = false

    var body: some View {
        let preferences = PersonalPreferences.shared
        List {
            if let user = session.user {
                Section {
                    ProfileHeader(profile: ServerProfile.make(user: user, context: space?.context),
                                  place: space.map { WorkspaceIdentity.display(custom: $0.context?.workspaceName, channelName: $0.channelName) + " · " + $0.guildName })
                }
            }

            Section {
                NavigationLink(value: SettingsPage.personal) {
                    SettingsItem(title: "Tus preferencias", detail: "Al abrir Bardo y tus avisos", symbol: "person")
                }
                if let space {
                    NavigationLink(value: SettingsPage.space) {
                        SettingsItem(title: "Este canal", detail: "Nombre y avisos de #\(space.channelName)", symbol: "number")
                    }
                    NavigationLink(value: SettingsPage.server) {
                        SettingsItem(title: "Todo el servidor", detail: "Valores para los canales sin ajuste propio", symbol: "server.rack")
                    }
                }
            } header: {
                Text("Ajustes")
            } footer: {
                if space == nil {
                    Text("Los ajustes de un canal y de su servidor se ven al abrir ese canal.")
                }
            }

            Section {
                Picker(selection: Binding(
                    get: { preferences.theme },
                    set: { theme in Task { await store.chooseTheme(theme) } }
                )) {
                    ForEach(ThemePreference.allCases) { theme in
                        Label(theme.label, systemImage: theme.symbol).tag(theme)
                    }
                } label: {
                    Label("Tema", systemImage: preferences.theme.symbol)
                }
                .pickerStyle(.menu)
            }

            Section {
                NavigationLink(value: SettingsPage.aiConnections) {
                    Label("Conexiones de IA", systemImage: "point.3.connected.trianglepath.dotted")
                }
                NavigationLink(value: SettingsPage.help) {
                    Label("Ayuda y comandos", systemImage: "questionmark.circle")
                }
                NavigationLink(value: SettingsPage.about) {
                    HStack {
                        Label("Acerca de Bardo", systemImage: "info.circle")
                        Spacer()
                        BetaBadge()
                    }
                }
            }

            Section {
                Button("Cerrar sesión", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) {
                    confirmSignOut = true
                }
                .foregroundStyle(.red)
                // Anclado al botón: en iOS 26 sale desde él.
                .confirmationDialog("¿Cerrar sesión en este \(UIDevice.current.localizedModel)?", isPresented: $confirmSignOut, titleVisibility: .visible) {
                    Button("Cerrar sesión", role: .destructive) {
                        recents.clear()
                        Task { await session.signOut() }
                    }
                    Button("Cancelar", role: .cancel) {}
                } message: {
                    Text("Para volver a entrar tendrás que continuar con Discord.")
                }
            }
        }
        .navigationTitle("Ajustes")
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// Pantalla de Ajustes a la que se navega.
private struct SettingsPageView: View {
    let page: SettingsPage
    let store: SettingsStore

    var body: some View {
        switch page {
        case .personal: PersonalSettingsView(store: store)
        case .space: SpaceSettingsView(store: store)
        case .server: ServerSettingsView(store: store)
        case .aiConnections: AIConnectionsView()
        case .help: HelpCommandsView()
        case .about: AboutBardoView()
        }
    }
}

private struct ProfileHeader: View {
    let profile: ServerProfile
    let place: String?

    var body: some View {
        HStack(spacing: 14) {
            ProfileAvatar(profile: profile, size: 52)
            VStack(alignment: .leading, spacing: 4) {
                Text(profile.name)
                    .font(.bardoDisplay(.title3))
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 8) { meta }
                    VStack(alignment: .leading, spacing: 4) { meta }
                }
                if let place {
                    Text(place)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private var meta: some View {
        if let username = profile.username {
            Text("@\(username)")
                .font(.subheadline)
                .foregroundStyle(.secondary)
        }
        if let role = profile.role {
            RoleCapsule(role: role)
        }
    }
}

private struct SettingsItem: View {
    let title: String
    let detail: String
    let symbol: String

    var body: some View {
        Label {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                Text(detail)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        } icon: {
            Image(systemName: symbol)
        }
    }
}

// MARK: Estados comunes

/// Aviso de guardado y error al guardar, arriba de cada pantalla.
private struct SettingsStatusSection: View {
    let store: SettingsStore

    var body: some View {
        if let message = store.saveError {
            Section {
                HStack(alignment: .firstTextBaseline) {
                    Label(message, systemImage: "exclamationmark.triangle.fill")
                        .foregroundStyle(.red)
                    Spacer(minLength: 8)
                    Button("Cerrar", systemImage: "xmark") { store.saveError = nil }
                        .labelStyle(.iconOnly)
                        .buttonStyle(.borderless)
                        .foregroundStyle(.secondary)
                }
            }
        }
    }
}

/// Mientras no hay ajustes: cargando o el error con «Intentar de nuevo».
private struct SettingsLoadState: View {
    let store: SettingsStore

    var body: some View {
        if store.isLoading {
            SkeletonForm(label: "Cargando ajustes…")
        } else if let error = store.loadError {
            ContentUnavailableView {
                Label(error.status == 403 ? "Sin acceso a estos ajustes" : "No se pudieron cargar los ajustes",
                      systemImage: error == .offline ? "wifi.exclamationmark" : error.status == 403 ? "lock" : "exclamationmark.triangle")
            } description: {
                Text(SettingsCopy.message(for: error, saving: false))
            } actions: {
                if error.status != 403 {
                    TimelineView(.periodic(from: .now, by: 1)) { context in
                        let wait = store.secondsUntilRetry(now: context.date)
                        Button(wait.map { "Intentar de nuevo en \($0) s" } ?? "Intentar de nuevo") {
                            Task { await store.load() }
                        }
                        .buttonStyle(.glassProminent)
                        .disabled(wait != nil)
                    }
                }
            }
        }
    }
}

private extension View {
    /// Vibración al guardar o fallar, aviso para VoiceOver y el indicador «Guardando…».
    func settingsFeedback(_ store: SettingsStore) -> some View {
        self
            .sensoryFeedback(.success, trigger: store.savedCount)
            .sensoryFeedback(trigger: store.saveError) { _, new in new == nil ? nil : .error }
            .onChange(of: store.saveError) { _, message in
                if let message { AccessibilityNotification.Announcement(message).post() }
            }
            .toolbar {
                if store.isSaving {
                    ToolbarItem(placement: .topBarTrailing) {
                        ProgressView()
                            .accessibilityLabel("Guardando el ajuste…")
                    }
                }
            }
    }
}

/// Interruptor que cambia al tiro y vuelve atrás si el servidor no lo guarda.
private struct SettingToggle: View {
    let title: String
    let value: Bool
    let enabled: Bool
    let save: (Bool) async -> Bool

    @State private var pending: Bool?

    var body: some View {
        Toggle(title, isOn: Binding(
            get: { pending ?? value },
            set: { next in
                pending = next
                Task {
                    _ = await save(next)
                    pending = nil
                }
            }
        ))
        .disabled(!enabled || pending != nil)
    }
}

/// «Solo quien … puede cambiarlos.»
private struct LockedNotice: View {
    let text: String

    var body: some View {
        Label(text, systemImage: "lock")
            .font(.subheadline)
            .foregroundStyle(.secondary)
    }
}

// MARK: Personal

private struct PersonalSettingsView: View {
    let store: SettingsStore

    var body: some View {
        let preferences = PersonalPreferences.shared
        Form {
            SettingsStatusSection(store: store)

            Section {
                Picker("Tema", selection: Binding(
                    get: { preferences.theme },
                    set: { theme in Task { await store.chooseTheme(theme) } }
                )) {
                    ForEach(ThemePreference.allCases) { theme in
                        Text(theme.shortLabel).tag(theme)
                    }
                }
                .pickerStyle(.segmented)
                .accessibilityLabel("Tema")

                Picker("Al abrir Bardo", selection: Binding(
                    get: { preferences.startModule },
                    set: { preferences.setStartModule($0) }
                )) {
                    ForEach(PersonalPreferences.StartModule.allCases) { option in
                        Text(option.label).tag(option)
                    }
                }
                .pickerStyle(.menu)
            } header: {
                Text("Apariencia")
            } footer: {
                Text(store.personal != nil
                     ? "El tema se guarda en tu cuenta; lo demás, en este dispositivo."
                     : "Solo en este dispositivo.")
            }

            Section {
                if let personal = store.personal {
                    SettingToggle(title: "Mensaje directo cuando te asignan una tarea",
                                  value: personal.taskDmNotices,
                                  enabled: !store.isSaving) { next in
                        await store.save(.personal, .taskDmNotices(next), field: "taskDmNotices")
                    }
                } else if store.isLoading {
                    Toggle("Mensaje directo cuando te asignan una tarea", isOn: .constant(false))
                        .skeleton(label: "Cargando avisos…")
                } else {
                    Toggle("Mensaje directo cuando te asignan una tarea", isOn: .constant(false))
                        .disabled(true)
                }
            } header: {
                Text("Avisos")
            } footer: {
                if store.personal == nil, !store.isLoading {
                    if let error = store.loadError, error.code != "channel_required" {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(SettingsCopy.message(for: error, saving: false))
                            Button("Intentar de nuevo") { Task { await store.load() } }
                                .font(.footnote.weight(.semibold))
                                .buttonStyle(.borderless)
                        }
                    } else {
                        Text("Disponible al abrir un canal de Discord en Bardo.")
                    }
                } else {
                    Text("Bardo te escribe por Discord cuando alguien te asigna una tarea.")
                }
            }
        }
        .navigationTitle("Tus preferencias")
        .navigationBarTitleDisplayMode(.inline)
        .settingsFeedback(store)
    }
}

// MARK: Este canal

private struct SpaceSettingsView: View {
    let store: SettingsStore

    @Environment(ChannelSpace.self) private var space: ChannelSpace?
    @State private var draft = ""
    @State private var editedName = false
    @Environment(ToastCenter.self) private var toasts: ToastCenter?
    @FocusState private var nameFocused: Bool

    var body: some View {
        Form {
            SettingsStatusSection(store: store)
            if let snapshot = store.snapshot {
                content(snapshot)
            }
        }
        .overlay {
            if store.snapshot == nil { SettingsLoadState(store: store) }
        }
        .navigationTitle(space.map { "#\($0.channelName)" } ?? "Este canal")
        .navigationBarTitleDisplayMode(.inline)
        .settingsFeedback(store)
        .onChange(of: store.snapshot?.space.name, initial: true) { _, name in
            if !editedName { draft = name ?? "" }
        }
    }

    @ViewBuilder
    private func content(_ snapshot: SettingsSnapshot) -> some View {
        let canEdit = snapshot.permissions.canEditSpace
        let effective = snapshot.effective
        let channelName = space?.channelName

        if !canEdit {
            Section { LockedNotice(text: "Solo quien gestiona este canal puede cambiarlos.") }
        }

        // El nombre es una fila de formulario del sistema (no un recuadro con
        // borde): el campo ocupa la fila y la ayuda y el contador van al pie.
        Section {
            HStack(spacing: 8) {
                NameField(title: LocalizedStringKey(channelName.map { "#\($0)" } ?? "Bardo"), text: $draft,
                          selectsAllOnFocus: false, focus: $nameFocused) {
                    saveName(snapshot)
                }
                .onChange(of: draft) { _, value in
                    // Solo cuenta como edición lo que difiere de lo guardado:
                    // así un cambio que llega del servidor sigue actualizando el campo.
                    editedName = WorkspaceIdentity.normalized(value) != (store.snapshot?.space.name ?? "")
                    let clamped = WorkspaceIdentity.clamped(value)
                    if clamped != value { draft = clamped }
                }
                .disabled(!canEdit || store.isSaving)
                .accessibilityLabel("Nombre del espacio")
                if isDirty(snapshot) {
                    Button("Guardar") { saveName(snapshot) }
                        .buttonStyle(.borderless)
                        .fontWeight(.semibold)
                        .disabled(!canEdit || store.isSaving)
                        .transition(.opacity)
                }
            }
            .animation(.smooth(duration: 0.2), value: isDirty(snapshot))
        } header: {
            Text("Nombre del espacio")
        } footer: {
            HStack(alignment: .firstTextBaseline) {
                Text(channelName != nil ? "Si lo dejas vacío, se usa el nombre del canal." : "Si lo dejas vacío, se usa «Bardo».")
                Spacer()
                let used = WorkspaceIdentity.length(draft)
                Text("\(used)/\(WorkspaceIdentity.maxLength)")
                    .monospacedDigit()
                    .accessibilityLabel("\(used) de \(WorkspaceIdentity.maxLength) caracteres")
            }
        }

        Section {
            NavigationLink {
                TimeZonePickerView(
                    title: "Zona horaria",
                    selection: snapshot.space.timeZone,
                    inheritLabel: "Igual que el servidor (\(TimeZoneCatalog.describe(snapshot.serverTimeZone)))"
                ) { zone in
                    Task { await store.save(.space, .timeZone(zone), field: "timeZone") }
                }
            } label: {
                SettingValueRow(
                    title: "Zona horaria",
                    value: snapshot.space.timeZone.map { TimeZoneCatalog.describe($0) }
                        ?? "Igual que el servidor (\(TimeZoneCatalog.describe(snapshot.serverTimeZone)))",
                    hint: effective.sources.timeZone.text
                )
            }
            .disabled(!canEdit || store.isSaving)
        } header: {
            Text("Este canal")
        } footer: {
            Text("Lo ve todo el canal.")
        }

        Section("Avisos de Tareas") {
            noticeRow(title: "Mencionar en el canal al asignar una tarea",
                      value: effective.taskChannelNotices, source: effective.sources.taskChannelNotices,
                      canEdit: canEdit, key: "taskChannelNotices") { .taskChannelNotices($0) }
            noticeRow(title: "Enviar un mensaje directo a quien recibe la tarea",
                      value: effective.taskDmNotices, source: effective.sources.taskDmNotices,
                      canEdit: canEdit, key: "taskDmNotices") { .taskDmNotices($0) }
        }

        Section("Bardo en este canal") {
            BotChecksView(bot: snapshot.bot)
        }
    }

    private func noticeRow(title: String, value: Bool, source: SettingsSource, canEdit: Bool, key: String,
                           patch: @escaping (Bool?) -> SettingsPatch) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            SettingToggle(title: title, value: value, enabled: canEdit && !store.isSaving) { next in
                await store.save(.space, patch(next), field: key)
            }
            HStack(spacing: 8) {
                Text(source.text)
                if source == .space && canEdit {
                    Button("Usar lo del servidor") {
                        Task { await store.save(.space, patch(nil), field: key) }
                    }
                    .buttonStyle(.borderless)
                    .disabled(store.isSaving)
                }
            }
            .font(.footnote)
            .foregroundStyle(.secondary)
        }
    }

    private func isDirty(_ snapshot: SettingsSnapshot) -> Bool {
        WorkspaceIdentity.normalized(draft) != (snapshot.space.name ?? "")
    }

    private func saveName(_ snapshot: SettingsSnapshot) {
        guard snapshot.permissions.canEditSpace, isDirty(snapshot), !store.isSaving else { return }
        let name = WorkspaceIdentity.normalized(draft)
        Task {
            if await store.save(.space, .name(name), field: "name") {
                editedName = false
                draft = store.snapshot?.space.name ?? ""
                nameFocused = false
                toasts?.show("Nombre guardado.", style: .success)
            }
        }
    }
}

// MARK: Servidor

private struct ServerSettingsView: View {
    let store: SettingsStore

    @Environment(ChannelSpace.self) private var space: ChannelSpace?

    var body: some View {
        Form {
            SettingsStatusSection(store: store)
            if let snapshot = store.snapshot {
                content(snapshot)
            }
        }
        .overlay {
            if store.snapshot == nil { SettingsLoadState(store: store) }
        }
        .navigationTitle(space?.guildName ?? "Todo el servidor")
        .navigationBarTitleDisplayMode(.inline)
        .settingsFeedback(store)
    }

    @ViewBuilder
    private func content(_ snapshot: SettingsSnapshot) -> some View {
        let canEdit = snapshot.permissions.canEditServer
        let server = snapshot.server
        let defaults = snapshot.defaults

        if !canEdit {
            Section { LockedNotice(text: "Solo quien administra el servidor puede cambiarlos.") }
        }

        Section {
            NavigationLink {
                TimeZonePickerView(title: "Zona horaria del servidor", selection: snapshot.serverTimeZone) { zone in
                    Task { await store.save(.server, .timeZone(zone), field: "timeZone") }
                }
            } label: {
                SettingValueRow(
                    title: "Zona horaria",
                    value: TimeZoneCatalog.describe(snapshot.serverTimeZone),
                    hint: server.timeZoneDetected ? "Detectada automáticamente" : server.timeZone == nil ? "Valor de Bardo" : nil
                )
            }
            .disabled(!canEdit || store.isSaving)

            SettingToggle(title: "Mencionar en el canal al asignar una tarea",
                          value: server.taskChannelNotices ?? defaults.taskChannelNotices,
                          enabled: canEdit && !store.isSaving) { next in
                await store.save(.server, .taskChannelNotices(next), field: "taskChannelNotices")
            }
            SettingToggle(title: "Enviar un mensaje directo a quien recibe la tarea",
                          value: server.taskDmNotices ?? defaults.taskDmNotices,
                          enabled: canEdit && !store.isSaving) { next in
                await store.save(.server, .taskDmNotices(next), field: "taskDmNotices")
            }
        } header: {
            Text("Para todo el servidor")
        } footer: {
            Text("Se aplica a los canales sin ajuste propio.")
        }
    }
}

/// Fila con título, valor y de dónde sale.
private struct SettingValueRow: View {
    let title: String
    let value: String
    let hint: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            LabeledContent(title) {
                Text(value)
                    .multilineTextAlignment(.trailing)
            }
            if let hint {
                Text(hint)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
    }
}

/// Lo que Bardo puede hacer en el canal (bot.checks).
private struct BotChecksView: View {
    let bot: BotHealth?

    var body: some View {
        if let bot, bot.available {
            ForEach(bot.checks) { check in
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    Image(systemName: icon(check.ok))
                        .foregroundStyle(color(check.ok))
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(check.label)
                        if let detail = check.detail {
                            Text(detail)
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                        if check.ok == false {
                            Text("Pídeselo a quien administra el servidor.")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(prefix(check.ok))\(check.label)")
                .accessibilityValue([check.detail, check.ok == false ? "Pídeselo a quien administra el servidor." : nil]
                    .compactMap { $0 }.joined(separator: " "))
            }
        } else {
            Text(bot?.unavailable == true
                 ? "Discord no respondió. Vuelve a abrir Ajustes en un momento."
                 : "El bot de Bardo no está configurado en este entorno.")
                .foregroundStyle(.secondary)
        }
    }

    private func icon(_ ok: Bool?) -> String {
        switch ok {
        case true?: "checkmark.circle.fill"
        case false?: "xmark.circle.fill"
        case nil: "info.circle"
        }
    }

    private func color(_ ok: Bool?) -> Color {
        switch ok {
        case true?: .accentColor
        case false?: .red
        case nil: .secondary
        }
    }

    private func prefix(_ ok: Bool?) -> String {
        switch ok {
        case true?: "Funciona: "
        case false?: "No funciona: "
        case nil: "Depende: "
        }
    }
}

extension SettingsStore {
    /// Elige el tema: se aplica al tiro y se sube a la cuenta si hay canal.
    func chooseTheme(_ theme: ThemePreference) async {
        let api = try? await shellAPI()
        await PersonalPreferences.shared.chooseTheme(theme, using: api)
    }
}

#if DEBUG
#Preview("Ajustes · Estudio Norte") {
    ChannelPreview(root: false) {
        Color.clear.sheet(isPresented: .constant(true)) { SettingsSheet() }
    }
}
#endif

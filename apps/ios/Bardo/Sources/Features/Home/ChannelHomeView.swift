import SwiftUI

/// Inicio de un canal: lo urgente primero (la reunión de ahora, tus tareas que
/// vencen) y lo reciente después (documentos, reuniones). Mismo orden y textos
/// que Inicio en la web (activity-app/src/Home.jsx).
struct ChannelHomeView: View {
    @Environment(SessionStore.self) private var session
    @Environment(ChannelSpace.self) private var model
    @Environment(DocsStore.self) private var docs
    @Environment(TasksStore.self) private var tasks
    @Environment(MeetingsStore.self) private var planner
    @Environment(ChannelRouter.self) private var router
    @Environment(Connectivity.self) private var connectivity
    @Environment(\.scenePhase) private var scenePhase

    @State private var now = Date.now
    /// Nueva pantalla elegida en «Crear» (documento o reunión).
    @State private var creating: ChannelDestination?
    @State private var showsNewTask = false
    @State private var sheet: HomeSheet?
    @State private var contextFailed = false
    @State private var retryingTasks = false
    @State private var showsMenuTip = false

    private enum HomeSheet: String, Identifiable {
        case servers, spaceSettings
        var id: String { rawValue }
    }

    var body: some View {
        let identity = WorkspaceIdentity.display(custom: model.context?.workspaceName, channelName: model.channelName)
        let hasCustomName = model.context?.workspaceName != nil
        // La hora avanza sin TimelineView: así la lista queda en la raíz y el
        // avatar de la barra sabe cuándo se achica el título.
        home(now: now)
            // La fecha larga no cabía como título grande («Viernes 11 de diciem…»):
            // el título es el espacio y la fecha va debajo, con de dónde viene.
            .navigationTitle(identity)
            .navigationSubtitle("\(BardoDates.longDate(now, timeZone: model.timeZone)) · \(hasCustomName ? HomeLogic.placeLabel(channelName: model.channelName, guildName: model.guildName) : model.guildName)")
            .toolbarTitleMenu { titleMenu }
            .toolbar { createMenu }
            .navigationDestination(item: $creating) { destination in
                HomeDestinationView(destination: destination)
            }
            .sheet(isPresented: $showsNewTask) { NewTaskSheet() }
            .sheet(item: $sheet) { sheet in
                switch sheet {
                case .servers:
                    if let user = session.user {
                        ServersView(user: user, onClose: { self.sheet = nil })
                    }
                case .spaceSettings:
                    SettingsSheet(initialPage: .space)
                }
            }
            .refreshable { await model.reload() }
            .task(id: scenePhase) {
                // «En 25 min» no se queda congelado: cada 30 s, alineado al reloj.
                guard scenePhase == .active else { return }
                now = .now
                while !Task.isCancelled {
                    let second = Double(Calendar.current.component(.second, from: .now))
                    try? await Task.sleep(for: .seconds(30 - second.truncatingRemainder(dividingBy: 30)))
                    guard !Task.isCancelled else { return }
                    now = .now
                }
            }
            // «Tus tareas» al día como el hub de la web: consulta, envía lo
            // pendiente y guarda la copia (el mismo ciclo que el tablero).
            .kanbanLive(tasks, userID: session.user?.id)
            // PDF y Word subidos desde Discord se convierten al abrir el canal.
            .normalizesPendingImports()
            .task(id: contextCheckKey) { await checkContext() }
            .task { await ChannelMenuTipSection.observe($showsMenuTip) }
    }

    // MARK: Encabezado

    @ViewBuilder
    private var titleMenu: some View {
        Section {
            Text(HomeLogic.placeLabel(channelName: model.channelName, guildName: model.guildName))
        }
        Button("Cambiar de canal…", systemImage: "arrow.left.arrow.right") { sheet = .servers }
        Button("Ajustes de este canal", systemImage: "gearshape") { sheet = .spaceSettings }
        if let url = DiscordSlashCommands.discordURL(guildID: model.channel.guildId, channelID: model.channel.channelId) {
            Link(destination: url) {
                Label("Abrir en Discord", systemImage: "arrow.up.forward.app")
            }
        }
        Button("Ayuda y comandos", systemImage: "questionmark.circle") { creating = .help }
        Button { creating = .about } label: {
            Text("Acerca de Bardo")
            Text("Bardo está en beta. Si algo no funciona, cuéntanos en el chat del canal.")
            Image(systemName: "info.circle")
        }
    }

    @ToolbarContentBuilder
    private var createMenu: some ToolbarContent {
        // «Grabar audio», el disparador global de la web.
        ToolbarItem(placement: .topBarTrailing) {
            VoiceRecordButton()
        }
        ToolbarItem(placement: .topBarTrailing) {
            Menu {
                Section("Crear") {
                    Button { creating = .newDocument(personal: false) } label: {
                        Label("Documento", systemImage: "doc.badge.plus")
                    }
                    .accessibilityLabel("Nuevo documento del canal")
                    Button { creating = .newDocument(personal: true) } label: {
                        Label("Documento personal", systemImage: "lock.doc")
                    }
                    .accessibilityLabel("Nuevo documento personal")
                    Button { creating = .newMeeting } label: {
                        Label("Reunión", systemImage: "calendar.badge.plus")
                    }
                    .accessibilityLabel("Nueva reunión")
                    Button { showsNewTask = true } label: {
                        Label("Tarea", systemImage: "checklist")
                    }
                    .accessibilityLabel("Nueva tarea")
                }
            } label: {
                Label("Crear", systemImage: "plus")
            }
            .accessibilityHint("Documento, documento personal, reunión o tarea")
        }
    }

    // MARK: Contenido

    private func home(now: Date) -> some View {
        let meetings = planner.meetings.value ?? []
        let focus = HomeLogic.focusMeeting(meetings, now: now)
        let failure = HomeLogic.failedSectionsMessage(
            docs: isFailed(docs.documents), meetings: isFailed(planner.meetings), context: contextFailed
        )
        return List {
            ChannelMenuTipSection(visible: $showsMenuTip)

            if let failure {
                Section {
                    Label(failure, systemImage: "exclamationmark.triangle")
                        .foregroundStyle(.orange)
                    Button("Volver a cargar") { Task { await model.reload() } }
                }
            }

            if let focus {
                Section("Para retomar") {
                    NavigationLink(value: ChannelDestination.meeting(focus.id)) {
                        FocusMeetingRow(meeting: focus, when: when(focus, now: now))
                    }
                }
            }
            // «Seguir leyendo» (equipo de Documentos).
            DocsContinueReadingSection()
            // «Borrador sin terminar» y «N cambios sin enviar»: lo que quedó en
            // este dispositivo; al abrir el canal se envía lo pendiente.
            DocsDraftsListSection()

            tasksSection(today: BardoDates.dayISO(now, in: model.timeZone))
            documentsSection
            meetingsSection(meetings, focus: focus, now: now)
        }
        .contentMargins(.top, 4, for: .scrollContent)
        .animation(.smooth, value: failure)
        .loadingTransition(LoadingDigest(docs: isLoading(docs.documents), meetings: isLoading(planner.meetings), tasks: isLoading(tasks.kanban)))
    }

    private func when(_ meeting: Meeting, now: Date) -> String {
        HomeLogic.meetingWhen(meeting, now: now, viewerZone: .current,
                              spaceZone: model.context?.timeZone.flatMap(TimeZone.init(identifier:)))
    }

    private func isFailed<T>(_ state: LoadState<T>) -> Bool {
        if case .failed = state { return true }
        return false
    }

    // MARK: Datos del canal

    /// Hay que comprobar el contexto si no llegó cuando los módulos ya cargaron.
    private var contextCheckKey: Bool {
        guard model.context == nil, model.opening == .open else { return false }
        return !isLoading(docs.documents) && !isLoading(planner.meetings) && !isLoading(tasks.kanban)
    }

    private func isLoading<T>(_ state: LoadState<T>) -> Bool {
        if case .loading = state { return true }
        return false
    }

    /// El contexto (nombre, zona, personas) falla aparte y sin aviso: si no llegó,
    /// se pregunta una vez más; si tampoco, se suma «los datos del canal» al aviso.
    private func checkContext() async {
        guard contextCheckKey else {
            if model.context != nil { contextFailed = false }
            return
        }
        try? await Task.sleep(for: .seconds(2))
        guard !Task.isCancelled, model.context == nil, model.connection != nil else { return }
        // Una sola consulta: reloadContext conserva lo anterior si falla.
        await model.reloadContext()
        guard !Task.isCancelled else { return }
        contextFailed = model.context == nil
    }

    // MARK: Tareas

    @ViewBuilder
    private func tasksSection(today: String) -> some View {
        switch tasks.kanban {
        case .loading:
            Section("Tus tareas") {
                ForEach(0..<3, id: \.self) { index in
                    TaskRow(card: .placeholder, columnName: "Por hacer", chip: nil)
                        .skeleton(label: "Cargando tareas…")
                        .accessibilityHidden(index > 0)
                }
            }
        case .failed(let error):
            Section("Tus tareas") {
                Text(HomeLogic.tasksErrorMessage(error, hasData: false))
                    .foregroundStyle(.secondary)
                if error != .sessionEnded {
                    Button(retryingTasks ? "Cargando…" : "Reintentar") { retryTasks() }
                        .disabled(retryingTasks)
                }
            }
        case .loaded(let response):
            let open = HomeLogic.openCards(response.cards, board: response.board)
            let userID = session.user?.id
            let mine = open.filter { userID != nil && $0.assignee?.id == userID }
            let summary = HomeLogic.groupTasksByUrgency(mine, today: today)
            let shown = summary.groups.reduce(0) { $0 + $1.cards.count }
            Section {
                if !connectivity.isOnline {
                    Label(HomeLogic.tasksErrorMessage(.offline, hasData: true), systemImage: "wifi.slash")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                if summary.groups.isEmpty {
                    Text(HomeLogic.emptyTasksMessage(totalCount: response.cards.filter { $0.archivedAt == nil }.count, openCount: open.count))
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(summary.groups) { group in
                        ForEach(group.cards) { card in
                            NavigationLink(value: ChannelDestination.task(card.id)) {
                                TaskRow(card: card, columnName: response.board?.columnName(card.columnId) ?? "", chip: DueChip(kind: group.kind, dueDate: card.dueDate))
                            }
                            .accessibilityHint(group.label)
                        }
                    }
                }
            } header: {
                TasksHeader(summary: summary)
            } footer: {
                SeeAllFooter(links: [.init(title: HomeLogic.tasksLinkTitle(total: summary.total, shown: shown)) {
                    router.tab = .tasks
                }])
            }
        }
    }

    private func retryTasks() {
        retryingTasks = true
        Task {
            await tasks.reload()
            retryingTasks = false
        }
    }

    // MARK: Documentos

    @ViewBuilder
    private var documentsSection: some View {
        let all = docs.documents.value ?? []
        Section {
            switch docs.documents {
            case .loading:
                ForEach(0..<3, id: \.self) { index in
                    DocumentRow(document: .placeholder)
                        .skeleton(label: "Cargando documentos…")
                        .accessibilityHidden(index > 0)
                }
            case .failed:
                Text("No pudimos cargar los documentos.")
                    .foregroundStyle(.secondary)
            case .loaded(let docs):
                let recent = HomeLogic.recentDocuments(docs)
                if recent.isEmpty {
                    Text("Todavía no hay documentos. Crea uno para el canal o uno personal, solo para ti.")
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(recent) { document in
                        NavigationLink(value: ChannelDestination.document(document.id)) {
                            DocumentRow(document: document)
                        }
                    }
                }
            }
        } header: {
            Text("Documentos recientes")
        } footer: {
            SeeAllFooter(links: [
                .init(title: "Documentos del canal") { router.tab = .docs },
                .init(title: HomeLogic.personalLinkTitle(all), symbol: "lock") {
                    docs.requestedLibraryScope = .personal
                    router.tab = .docs
                },
            ])
        }
    }

    // MARK: Reuniones

    @ViewBuilder
    private func meetingsSection(_ meetings: [Meeting], focus: Meeting?, now: Date) -> some View {
        Section {
            switch planner.meetings {
            case .loading:
                ForEach(0..<2, id: \.self) { index in
                    MeetingRow(meeting: .placeholder, when: "Mañana, 10:00", finished: false)
                        .skeleton(label: "Cargando reuniones…")
                        .accessibilityHidden(index > 0)
                }
            case .failed:
                Text("No pudimos cargar las reuniones.")
                    .foregroundStyle(.secondary)
            case .loaded:
                let list = HomeLogic.meetingList(meetings, now: now, excluding: focus?.id)
                if list.upcoming.isEmpty && list.past.isEmpty {
                    Text(focus == nil ? "Todavía no hay reuniones." : "No hay más reuniones programadas.")
                        .foregroundStyle(.secondary)
                } else {
                    if !list.upcoming.isEmpty { MeetingGroupLabel(title: "Próximas") }
                    ForEach(list.upcoming) { meeting in
                        NavigationLink(value: ChannelDestination.meeting(meeting.id)) {
                            MeetingRow(meeting: meeting, when: when(meeting, now: now), finished: false)
                        }
                    }
                    if !list.past.isEmpty { MeetingGroupLabel(title: "Recientes") }
                    ForEach(list.past) { meeting in
                        NavigationLink(value: ChannelDestination.meeting(meeting.id)) {
                            MeetingRow(meeting: meeting, when: when(meeting, now: now),
                                       finished: ["finished", "completed"].contains(meeting.status ?? ""))
                        }
                    }
                }
            }
        } header: {
            Text("Reuniones")
        } footer: {
            SeeAllFooter(links: [.init(title: "Abrir Reuniones") { router.tab = .meetings }])
        }
    }
}

/// Qué secciones de Inicio siguen cargando (para el fundido al llegar).
private struct LoadingDigest: Equatable {
    let docs: Bool
    let meetings: Bool
    let tasks: Bool
}

/// Pantalla nueva elegida en «Crear» o en el menú del título.
private struct HomeDestinationView: View {
    let destination: ChannelDestination

    var body: some View {
        switch destination {
        case .docs(let route): route.destination
        case .tasks(let route): route.destination
        case .meetings(let route): route.destination
        case .voice(let route): route.destination
        case .shell(let route): route.destination
        }
    }
}

// MARK: Filas

/// «Próximas» / «Recientes» dentro de Reuniones (home-group-title en la web).
private struct MeetingGroupLabel: View {
    let title: String

    var body: some View {
        Text(title)
            .font(.footnote.weight(.semibold))
            .foregroundStyle(.secondary)
            .textCase(.uppercase)
            .accessibilityAddTraits(.isHeader)
            .listRowSeparator(.hidden, edges: .bottom)
    }
}

/// Pie de sección con los enlaces a la pestaña completa.
private struct SeeAllFooter: View {
    struct Link {
        let title: String
        var symbol: String? = nil
        let perform: () -> Void
    }

    let links: [Link]

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 16) { buttons }
            VStack(alignment: .leading, spacing: 6) { buttons }
        }
    }

    private var buttons: some View {
        ForEach(links.indices, id: \.self) { index in
            let link = links[index]
            Button(action: link.perform) {
                if let symbol = link.symbol {
                    Label(link.title, systemImage: symbol)
                } else {
                    Text(link.title)
                }
            }
            .font(.footnote.weight(.semibold))
            .buttonStyle(.borderless)
            .tint(.accentColor)
        }
    }
}

private struct FocusMeetingRow: View {
    let meeting: Meeting
    let when: String
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: meeting.isLive ? "dot.radiowaves.left.and.right" : "calendar")
                .font(.title3)
                .foregroundStyle(.tint)
                .symbolEffect(.pulse, isActive: meeting.isLive && !reduceMotion)
                .frame(width: 32)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(meeting.displayTitle)
                    .font(.headline)
                Text("\(meeting.isLive ? "Reunión" : "Próxima reunión") · \(when)")
                    .font(.subheadline)
                    .foregroundStyle(meeting.isLive ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
            }
            Spacer(minLength: 8)
            Text(meeting.isLive ? "Entrar" : "Abrir")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.tint)
        }
        .accessibilityElement(children: .combine)
    }
}

struct DueChip: Equatable {
    let kind: HomeLogic.TaskGroup.Kind
    let dueDate: String?

    var text: String? {
        switch kind {
        case .overdue: "Vencida"
        case .today: "Hoy"
        case .undated: nil
        case .week, .later:
            dueDate.flatMap { iso in
                let parts = iso.split(separator: "-").compactMap { Int($0) }
                guard parts.count == 3, let date = Calendar.current.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2])) else { return nil }
                return BardoDates.shortDay(date)
            }
        }
    }

    var color: Color {
        switch kind {
        case .overdue: .red
        case .today: .orange
        default: .secondary
        }
    }
}

/// Con texto de accesibilidad, el resumen pasa debajo del título en vez de
/// partir palabras para caber en la misma línea.
private struct TasksHeader: View {
    let summary: HomeLogic.TaskSummary
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline))
        layout {
            HStack(alignment: .firstTextBaseline) {
                Text("Tus tareas")
                if summary.total > 0 {
                    Text("\(summary.total)")
                        .monospacedDigit()
                        .foregroundStyle(.secondary)
                }
            }
            if !typeSize.isAccessibilitySize { Spacer() }
            if !summary.headline.isEmpty {
                Text(summary.headline)
                    .foregroundStyle(summary.overdue > 0 ? Color.red : Color.secondary)
            }
        }
    }
}

struct TaskRow: View {
    let card: KanbanCard
    let columnName: String
    let chip: DueChip?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // Con texto de accesibilidad la etiqueta de vencimiento va debajo, entera.
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
        layout {
            VStack(alignment: .leading, spacing: 2) {
                Text(card.displayTitle)
                    .font(.body)
                Text([card.number.map { "#\($0)" }, columnName.isEmpty ? nil : columnName].compactMap { $0 }.joined(separator: " · "))
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .monospacedDigit()
            }
            if !typeSize.isAccessibilitySize { Spacer(minLength: 8) }
            if let text = chip?.text {
                Text(text)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(chip?.color ?? .secondary)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background((chip?.color ?? .secondary).opacity(0.14), in: .capsule)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

struct DocumentRow: View {
    let document: BardoDocument

    private var symbol: String {
        guard document.isPersonal else { return "doc.text" }
        return document.role == "viewer" || document.role == "editor" ? "person.2" : "lock"
    }

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: symbol)
                .foregroundStyle(.secondary)
                .frame(width: 28)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(document.title?.isEmpty == false ? document.title! : "Sin título")
                    .font(.body)
                    .lineLimit(2)
                Text([document.spaceNote, document.updatedDate.map(BardoDates.shortDay)].compactMap { $0 }.joined(separator: " · "))
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

struct MeetingRow: View {
    let meeting: Meeting
    let when: String
    let finished: Bool

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: "calendar")
                .foregroundStyle(.secondary)
                .frame(width: 28)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(meeting.displayTitle)
                    .font(.body)
                Text(finished ? "\(when) · Terminada" : when)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// Esqueleto mientras se abre el canal: la misma forma que Inicio.
private extension KanbanCard {
    static let placeholder = KanbanCard(id: "p", number: 10, columnId: nil, title: "Título de una tarea del canal", assignee: nil, dueDate: nil, archivedAt: nil)
}

private extension BardoDocument {
    static let placeholder = BardoDocument(id: "p", space: "channel", role: nil, linkAccess: nil, title: "Título de un documento", updatedAt: nil, createdAt: nil, archived: false)
}

private extension Meeting {
    static let placeholder = Meeting(id: "p", title: "Reunión del equipo", date: nil, startTime: nil, timeZone: nil, scheduledAt: nil, targetDuration: nil, status: nil)
}

#if DEBUG
#Preview("Inicio · #diseño") {
    ChannelPreview { ChannelHomeView() }
}

#Preview("Inicio · canal vacío") {
    ChannelPreview(PreviewData.anuncios) { ChannelHomeView() }
}

#Preview("Inicio · oscuro") {
    ChannelPreview { ChannelHomeView() }
        .preferredColorScheme(.dark)
}
#endif

import SwiftUI

/// Historial de reuniones del canal (PlannerHomeView.jsx): «Activas» y
/// «Archivadas», búsqueda por título en el servidor, páginas de 25 y las
/// acciones de cada reunión. Las activas se agrupan para ubicarse rápido.
struct MeetingsView: View {
    @Environment(ChannelSpace.self) private var space
    @Environment(MeetingsStore.self) private var planner
    @Environment(SessionStore.self) private var session
    @State private var query = ""
    @State private var scope: MeetingsStore.Scope = .active
    @State private var pendingAction: PendingAction?
    @State private var created: Meeting?

    /// Archivar o eliminar esperan la confirmación.
    private struct PendingAction: Identifiable {
        enum Kind { case archive, delete }
        let kind: Kind
        let meeting: Meeting
        var id: String { "\(kind)-\(meeting.id)" }
    }

    var body: some View {
        TimelineView(.everyMinute) { timeline in
            content(now: timeline.date)
        }
        .navigationTitle("Reuniones")
        .searchable(text: $query, prompt: "Buscar por título")
        .refreshable { await planner.loadFirstPage(scope, query: query) }
        .toolbar {
            // «Grabar audio», el disparador global de la web.
            ToolbarItem(placement: .primaryAction) {
                VoiceRecordButton()
            }
            ToolbarItem(placement: .primaryAction) {
                Button("Nueva reunión", systemImage: "plus", action: create)
            }
        }
        .navigationDestination(item: $created) { meeting in
            MeetingDetailView(meetingID: meeting.id, startEditing: true)
        }
        // Búsqueda en el servidor 250 ms después de dejar de escribir.
        .task(id: "\(scope.rawValue)|\(query)") {
            let history = planner.history(scope)
            let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
            if history.loaded, history.query == trimmed { return }
            if !trimmed.isEmpty || history.loaded {
                try? await Task.sleep(for: .milliseconds(250))
                guard !Task.isCancelled else { return }
            }
            await planner.loadFirstPage(scope, query: trimmed)
        }
        .confirmationDialog(dialogTitle, isPresented: dialogBinding, titleVisibility: .visible, presenting: pendingAction) { action in
            switch action.kind {
            case .archive:
                Button("Archivar") { Task { await planner.archive(action.meeting) } }
            case .delete:
                Button("Eliminar", role: .destructive) { Task { await planner.deletePermanently(action.meeting) } }
            }
            Button("Cancelar", role: .cancel) {}
        } message: { action in
            switch action.kind {
            case .archive: Text("«\(action.meeting.displayTitle)» pasará a «Archivadas», donde podrás restaurarla.")
            case .delete: Text("«\(action.meeting.displayTitle)» se eliminará para todo el canal, con su agenda y sus acuerdos. No se puede deshacer.")
            }
        }
        .toastHost()
    }

    private var dialogTitle: String {
        pendingAction?.kind == .delete ? "¿Eliminar esta reunión?" : "¿Archivar esta reunión?"
    }

    private var dialogBinding: Binding<Bool> {
        Binding(get: { pendingAction != nil }, set: { if !$0 { pendingAction = nil } })
    }

    private func create() {
        let host = session.user?.displayName ?? ""
        created = planner.createMeeting(host: host, timeZone: space.timeZone)
    }

    // MARK: Contenido

    private func content(now: Date) -> some View {
        let history = planner.history(scope)
        let searching = !history.query.isEmpty
        return List {
            Section {
                Picker("Reuniones", selection: $scope) {
                    ForEach(MeetingsStore.Scope.allCases) { item in
                        Text(scopeTitle(item)).tag(item)
                    }
                }
                .pickerStyle(.segmented)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
            } footer: {
                if searching, history.loaded {
                    Text(resultsText(history))
                }
            }

            if history.rows.isEmpty && !history.loaded && (history.isLoading || history.error == nil) {
                Section {
                    ForEach(0..<4, id: \.self) { index in
                        MeetingListRow(meeting: .meetingsListPlaceholder, detail: "Mañana, 10:00 · 45 min", kind: .upcoming)
                            .skeleton(label: "Cargando reuniones…")
                            .accessibilityHidden(index > 0)
                    }
                }
            } else if scope == .active {
                activeSections(history.rows, now: now)
            } else if !history.rows.isEmpty {
                Section {
                    ForEach(history.rows) { meeting in
                        row(meeting, kind: .archived, now: now)
                    }
                }
            }

            footer(history)
        }
        // Dentro del TimelineView el detector de la barra no llega solo: la
        // lista avisa cuándo se achica el título (y se oculta el avatar).
        .reportsChannelHeader()
        .loadingTransition(history.loaded)
        .overlay {
            if history.loaded, history.rows.isEmpty, history.error == nil {
                emptyState(history)
            } else if !history.loaded, history.rows.isEmpty, let error = history.error {
                ContentUnavailableView {
                    Label("No pudimos cargar las reuniones", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(error)
                } actions: {
                    Button("Reintentar") { Task { await planner.loadFirstPage(scope, query: query) } }
                }
            }
        }
    }

    /// «Activas (12+)»: el «+» dice que hay más páginas.
    private func scopeTitle(_ item: MeetingsStore.Scope) -> String {
        let history = planner.history(item)
        guard history.loaded, history.query.isEmpty else { return item.title }
        return "\(item.title) (\(history.rows.count)\(history.nextCursor != nil ? "+" : ""))"
    }

    private func resultsText(_ history: MeetingsStore.History) -> String {
        let count = history.rows.count
        let noun = count == 1 ? "reunión encontrada" : "reuniones encontradas"
        return "\(count) \(noun)\(history.nextCursor != nil ? " en estas páginas" : "")."
    }

    @ViewBuilder
    private func emptyState(_ history: MeetingsStore.History) -> some View {
        if !history.query.isEmpty {
            ContentUnavailableView(
                scope == .active ? "Ninguna reunión coincide con la búsqueda." : "Ninguna reunión archivada coincide con la búsqueda.",
                systemImage: "magnifyingglass"
            )
        } else if scope == .archived {
            ContentUnavailableView("No hay reuniones archivadas.", systemImage: "archivebox")
        } else {
            ContentUnavailableView {
                Label("Todavía no hay reuniones", systemImage: "calendar")
            } description: {
                Text("No hay reuniones activas en este canal. Crea una con «Nueva reunión».")
            } actions: {
                Button("Nueva reunión", action: create)
                    .buttonStyle(.borderedProminent)
            }
        }
    }

    @ViewBuilder
    private func footer(_ history: MeetingsStore.History) -> some View {
        if history.loaded, let error = history.error {
            Section {
                Label(error, systemImage: "exclamationmark.triangle")
                    .foregroundStyle(.secondary)
                Button("Reintentar") {
                    Task {
                        if history.nextCursor != nil { await planner.loadMore(scope) } else { await planner.loadFirstPage(scope, query: query) }
                    }
                }
            }
        } else if history.nextCursor != nil {
            Section {
                Button {
                    Task { await planner.loadMore(scope) }
                } label: {
                    HStack {
                        Text("Cargar más reuniones")
                        Spacer()
                        if history.isLoadingMore { ProgressView() }
                    }
                }
                .disabled(history.isLoadingMore)
            }
        }
    }

    @ViewBuilder
    private func activeSections(_ meetings: [Meeting], now: Date) -> some View {
        let groups = MeetingGroups(meetings, now: now)
        if !groups.live.isEmpty {
            Section("En curso") {
                ForEach(groups.live) { row($0, kind: .live, now: now) }
            }
        }
        if !groups.upcoming.isEmpty {
            Section("Próximas") {
                ForEach(groups.upcoming) { row($0, kind: .upcoming, now: now) }
            }
        }
        if !groups.past.isEmpty {
            Section("Anteriores") {
                ForEach(groups.past) { row($0, kind: .past, now: now) }
            }
        }
    }

    private func row(_ meeting: Meeting, kind: MeetingGroups.Kind, now: Date) -> some View {
        NavigationLink(value: ChannelDestination.meeting(meeting.id)) {
            MeetingListRow(meeting: meeting, detail: detail(meeting, kind: kind, now: now), kind: kind)
        }
        .swipeActions(edge: .trailing) {
            if meeting.isArchived {
                Button("Eliminar reunión", systemImage: "trash", role: .destructive) {
                    pendingAction = PendingAction(kind: .delete, meeting: meeting)
                }
                Button("Restaurar reunión", systemImage: "arrow.uturn.backward") {
                    Task { await planner.restore(meeting) }
                }
                .tint(.accentColor)
            } else {
                Button("Archivar reunión", systemImage: "archivebox") {
                    pendingAction = PendingAction(kind: .archive, meeting: meeting)
                }
                .tint(.orange)
            }
        }
        .contextMenu {
            if meeting.isArchived {
                Button("Restaurar reunión", systemImage: "arrow.uturn.backward") {
                    Task { await planner.restore(meeting) }
                }
                Button("Eliminar reunión", systemImage: "trash", role: .destructive) {
                    pendingAction = PendingAction(kind: .delete, meeting: meeting)
                }
            } else {
                Button("Archivar reunión", systemImage: "archivebox") {
                    pendingAction = PendingAction(kind: .archive, meeting: meeting)
                }
            }
        }
    }

    /// Cuándo y cuánto: «Mañana, 10:00 · 45 min», «Terminada · Ayer, 10:00 · 1 h»
    /// o, en curso, el horario reservado «10:00 – 10:45 · 45 min».
    private func detail(_ meeting: Meeting, kind: MeetingGroups.Kind, now: Date) -> String {
        let duration = BardoDuration.minutes(meeting.plannedMinutes)
        switch kind {
        case .live:
            guard let start = HomeLogic.start(of: meeting) else { return duration }
            return "\(MeetingFormatting.range(start: start, minutes: meeting.plannedMinutes, timeZone: space.timeZone)) · \(duration)"
        case .upcoming:
            return "\(HomeLogic.meetingWhen(meeting, now: now, calendar: calendar)) · \(duration)"
        case .past:
            let status = meeting.isClosed ? meeting.statusLabel : "Terminada"
            return "\(status) · \(HomeLogic.meetingWhen(meeting, now: now, calendar: calendar)) · \(duration)"
        case .archived:
            return "\(HomeLogic.meetingWhen(meeting, now: now, calendar: calendar)) · \(duration)"
        }
    }

    /// «Hoy», «Mañana» y la hora se calculan en la zona del espacio.
    private var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = space.timeZone
        return calendar
    }
}

/// Reparte las reuniones: en curso, próximas (la más cercana primero) y
/// anteriores (la más reciente primero). Mismo criterio que Inicio (HomeLogic).
private struct MeetingGroups {
    enum Kind { case live, upcoming, past, archived }

    var live: [Meeting] = []
    var upcoming: [Meeting] = []
    var past: [Meeting] = []

    init(_ meetings: [Meeting], now: Date) {
        var next: [(Meeting, Date)] = []
        var done: [(Meeting, Date)] = []
        for meeting in meetings {
            if meeting.isLive {
                live.append(meeting)
                continue
            }
            let start = HomeLogic.start(of: meeting)
            if !meeting.isClosed, (HomeLogic.end(of: meeting, start: start) ?? .distantFuture) > now {
                next.append((meeting, start ?? .distantFuture))
            } else {
                done.append((meeting, start ?? .distantPast))
            }
        }
        upcoming = next.sorted { $0.1 < $1.1 }.map(\.0)
        past = done.sorted { $0.1 > $1.1 }.map(\.0)
    }
}

private struct MeetingListRow: View {
    let meeting: Meeting
    let detail: String
    let kind: MeetingGroups.Kind
    @Environment(\.dynamicTypeSize) private var typeSize
    /// Columna del ícono: crece con el texto para no recortar el símbolo.
    @ScaledMetric(relativeTo: .body) private var iconWidth: CGFloat = 28

    private var symbol: String {
        switch kind {
        case .live: "dot.radiowaves.left.and.right"
        case .upcoming: "calendar"
        case .past: "checkmark.circle"
        case .archived: "archivebox"
        }
    }

    var body: some View {
        // Con texto de accesibilidad la insignia «En curso» va debajo, entera.
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
            : AnyLayout(HStackLayout(alignment: .center, spacing: 12))
        layout {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Image(systemName: symbol)
                    .foregroundStyle(kind == .live ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
                    .frame(width: iconWidth)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(meeting.displayTitle)
                        .font(.body)
                    Text(detail)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .monospacedDigit()
                    if let host = MeetingFormatting.nonEmpty(meeting.hostName) {
                        Text(MeetingFormatting.facilitators(host))
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            if kind == .live {
                if !typeSize.isAccessibilitySize { Spacer(minLength: 8) }
                MeetingLiveBadge()
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// Insignia «En curso» con la onda latiendo (quieta si se reduce el movimiento).
private struct MeetingLiveBadge: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Label {
            Text("En curso")
        } icon: {
            Image(systemName: "dot.radiowaves.left.and.right")
                .symbolEffect(.pulse, isActive: !reduceMotion)
        }
        .labelStyle(.titleAndIcon)
        .font(.caption.weight(.semibold))
        .foregroundStyle(.tint)
        .padding(.horizontal, 8)
        .padding(.vertical, 3)
        .background(Color.accentColor.opacity(0.14), in: .capsule)
    }
}

/// Esqueleto mientras cargan las reuniones.
private extension Meeting {
    static let meetingsListPlaceholder = Meeting(id: "p", title: "Reunión del equipo", date: nil, startTime: nil, timeZone: nil, scheduledAt: nil, targetDuration: 45, status: nil)
}

#if DEBUG
#Preview("Reuniones") {
    ChannelPreview { MeetingsView() }
}
#endif

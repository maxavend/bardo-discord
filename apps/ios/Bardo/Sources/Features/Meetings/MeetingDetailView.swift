import SwiftUI

/// Textos de reuniones que comparten la lista y el detalle (copy-tokens.js, meeting-time.js).
enum MeetingFormatting {
    /// «Facilita: Ana» o «Facilitan: Ana, Pedro».
    static func facilitators(_ names: String) -> String {
        names.contains(",") ? "Facilitan: \(names)" : "Facilita: \(names)"
    }

    /// Responsables de un tema: «Responsable: Maxi» o «Responsables: Maxi, Cami».
    static func presenters(_ names: String) -> String {
        names.contains(",") ? "Responsables: \(names)" : "Responsable: \(names)"
    }

    /// «hora de Chile».
    static func zoneName(_ timeZone: TimeZone) -> String {
        timeZone.localizedName(for: .generic, locale: BardoDates.locale) ?? timeZone.identifier
    }

    /// «10:00 – 11:00» en la zona dada.
    static func range(start: Date, minutes: Int, timeZone: TimeZone) -> String {
        let end = start.addingTimeInterval(Double(minutes) * 60)
        return "\(BardoDates.clock(start, timeZone: timeZone)) – \(BardoDates.clock(end, timeZone: timeZone))"
    }

    /// Iniciales de la primera persona de la lista: «Camila Carreño» → «CC».
    static func initials(_ names: String) -> String {
        let first = names.split(separator: ",").first.map(String.init) ?? names
        let letters = first.replacingOccurrences(of: "@", with: "")
            .split(whereSeparator: \.isWhitespace)
            .prefix(2)
            .compactMap { $0.first.map(String.init) }
            .joined()
            .uppercased()
        return letters.isEmpty ? "?" : letters
    }

    static func nonEmpty(_ text: String?) -> String? { plannerNonEmpty(text) }
}

/// Una reunión del canal: en modo lectura muestra el encabezado, la agenda,
/// los acuerdos y el estado en vivo (PlannerSessionHeader, PlannerAgendaView,
/// SessionRecapView); con «Editar» pasa al editor y guarda solo. Mientras está a
/// la vista consulta el servidor cada 4 s.
struct MeetingDetailView: View {
    let meetingID: String
    /// Reunión recién creada: abre directo en edición.
    var startEditing = false

    @Environment(ChannelSpace.self) private var space
    @Environment(MeetingsStore.self) private var planner
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(VoiceLibrary.self) private var voice
    @State private var confirming: Confirmation?
    /// «Nuevo acuerdo» abierto.
    @State private var capturing = false
    @State private var didApplyStartEditing = false
    @State private var copied = 0

    private enum Confirmation: Identifiable {
        case archive, delete
        var id: Self { self }
    }

    private var session: MeetingSession { planner.session(for: meetingID) }

    var body: some View {
        let session = self.session
        content(session)
            .loadingTransition(session.meeting == nil)
            .navigationTitle(session.meeting?.displayTitle ?? "Reunión")
            .toolbarTitleDisplayMode(.inline)
            .toolbar { toolbar(session) }
            // Handoff: el mismo enlace que «Compartir enlace».
            .bardoHandoff(.meeting(meetingID), title: session.meeting?.displayTitle)
            .task {
                // Solo la primera vez que se abre esta pantalla: al volver de
                // un bloque (pantalla hija) se sigue en el mismo modo.
                if !didApplyStartEditing {
                    didApplyStartEditing = true
                    session.isEditing = startEditing
                }
                await session.load()
                configureRunner(session)
            }
            // Sondeo cada 4 s solo con la app en primer plano.
            .task(id: scenePhase) {
                guard scenePhase == .active else { return }
                await session.pollWhileVisible()
            }
            .onChange(of: scenePhase) { _, phase in
                if phase != .active { planner.sync?.flush(meetingID) }
            }
            // También se llama al abrir un bloque encima: no se sale de la
            // edición aquí (eso lo decide la próxima apertura, arriba).
            .onDisappear {
                session.clearUndo()
                planner.sync?.flush(meetingID)
                UIApplication.shared.isIdleTimerDisabled = false
            }
            // Con la reunión corriendo la pantalla no se apaga (se mira de lejos).
            .onChange(of: session.liveRunner().isRunning, initial: true) { _, running in
                UIApplication.shared.isIdleTimerDisabled = running && scenePhase == .active
            }
            .onChange(of: session.loaded) { _, _ in configureRunner(session) }
            .modifier(MeetingLiveOverlays(runner: session.liveRunner(), capturing: $capturing))
            .navigationDestination(for: MeetingBlockRoute.self) { route in
                MeetingBlockEditor(meetingID: route.meetingID, blockID: route.blockID)
            }
            .confirmationDialog(confirming == .delete ? "¿Eliminar esta reunión?" : "¿Archivar esta reunión?",
                                isPresented: Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } }),
                                titleVisibility: .visible, presenting: confirming) { kind in
                if let meeting = session.meeting {
                    switch kind {
                    case .archive:
                        Button("Archivar") {
                            dismiss()
                            Task { await planner.archive(meeting) }
                        }
                    case .delete:
                        Button("Eliminar", role: .destructive) {
                            dismiss()
                            Task { await planner.deletePermanently(meeting) }
                        }
                    }
                }
                Button("Cancelar", role: .cancel) {}
            } message: { kind in
                let title = session.meeting?.displayTitle ?? "Esta reunión"
                switch kind {
                case .archive: Text("«\(title)» pasará a «Archivadas», donde podrás restaurarla.")
                case .delete: Text("«\(title)» se eliminará para todo el canal, con su agenda y sus acuerdos. No se puede deshacer.")
                }
            }
            .sensoryFeedback(.success, trigger: copied)
    }

    @ViewBuilder
    private func content(_ session: MeetingSession) -> some View {
        if let meeting = session.meeting {
            if session.isEditing, !meeting.isArchived {
                MeetingEditorView(session: session)
            } else {
                detail(meeting, session: session)
            }
        } else if session.loadError != nil {
            let notFound = PlannerSyncRules.status(of: session.loadError!) == 404
            ContentUnavailableView {
                Label(notFound ? "No encontramos la reunión" : "No pudimos abrir la reunión",
                      systemImage: notFound ? "calendar.badge.exclamationmark" : "exclamationmark.triangle")
            } description: {
                Text(session.loadErrorMessage)
            } actions: {
                if !notFound {
                    Button("Reintentar") { Task { await session.load() } }
                }
            }
        } else {
            detail(.meetingDetailPlaceholder, session: nil)
                .skeleton(label: "Cargando reunión…", pulses: false)
        }
    }

    private func configureRunner(_ session: MeetingSession) {
        let label = ["#\(space.channelName)", space.guildName].filter { $0.count > 1 }.joined(separator: " · ")
        session.liveRunner().configure(channelLabel: label, settings: voice.settings,
                                       openURL: session.shareURL(guildID: space.channel.guildId, channelID: space.channel.channelId))
    }

    // MARK: Barra

    @ToolbarContentBuilder
    private func toolbar(_ session: MeetingSession) -> some ToolbarContent {
        if let meeting = session.meeting {
            if session.isEditing, !meeting.isArchived {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Listo", systemImage: "checkmark", role: .confirm) { Task { await session.finishEditing() } }
                }
            } else {
                if !meeting.isArchived {
                    // Ícono estándar de editar, con su nombre para VoiceOver.
                    ToolbarItem(placement: .primaryAction) {
                        Button("Editar", systemImage: "pencil") { session.isEditing = true }
                            .disabled(!session.loaded)
                            .keyboardShortcut("e", modifiers: .command)
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    menu(meeting, session: session)
                }
            }
        }
    }

    private func menu(_ meeting: Meeting, session: MeetingSession) -> some View {
        Menu("Opciones de la reunión", systemImage: "ellipsis") {
            if meeting.isArchived {
                Button("Restaurar reunión", systemImage: "arrow.uturn.backward") {
                    Task { await planner.restore(meeting) }
                }
                Button("Eliminar reunión", systemImage: "trash", role: .destructive) { confirming = .delete }
            } else {
                Section {
                    Button("Copiar anuncio", systemImage: "doc.on.doc") { copyAnnouncement(session) }
                    Button("Compartir agenda en el canal", systemImage: "rectangle.portrait.and.arrow.forward") {
                        Task { await session.shareAgendaToChannel(channelName: space.channelName) }
                    }
                    .disabled(session.isSharingAgenda || !session.loaded)
                    if let url = session.shareURL(guildID: space.channel.guildId, channelID: space.channel.channelId) {
                        ShareLink(item: url, subject: Text(meeting.displayTitle), message: Text(session.shareMessage)) {
                            Label("Compartir enlace", systemImage: "link")
                        }
                    }
                    ShareLink(item: summary(meeting, live: session.live), subject: Text(meeting.displayTitle)) {
                        Label("Compartir resumen", systemImage: "square.and.arrow.up")
                    }
                }
                Section {
                    Button("Archivar reunión", systemImage: "archivebox") { confirming = .archive }
                }
            }
        }
    }

    private func copyAnnouncement(_ session: MeetingSession) {
        let text = session.announcement
        guard !text.isEmpty else {
            planner.show("No se pudo copiar el anuncio. Inténtalo de nuevo.", style: .error)
            return
        }
        UIPasteboard.general.string = text
        copied += 1
        planner.show("Anuncio copiado. Pégalo en el canal de Discord.")
    }

    // MARK: Contenido

    private func detail(_ stored: Meeting, session: MeetingSession?) -> some View {
        // Como la web, se muestra la agenda calculada: un bloque sin duración
        // cuenta 30 min (10 si es descanso) en los horarios y totales.
        // (La fila de la lista no trae `blocks`: se deja así para el esqueleto.)
        let meeting = stored.raw["blocks"] == nil ? stored : TimeEngine.computePlannerTimes(stored)
        let live = session?.live
        let ongoing = isOngoing(meeting, live: live)
        let agreements = decisions(of: meeting, live: live)
        let loaded = session?.loaded ?? false
        return List {
            if let session {
                if live?.isActive != true, session.upcomingMinutes(now: .now) != nil {
                    TimelineView(.everyMinute) { timeline in
                        if let minutes = session.upcomingMinutes(now: timeline.date) {
                            MeetingUpcomingBanner(meeting: meeting, minutesUntilStart: minutes) {
                                session.upcomingDismissed = true
                            }
                        }
                    }
                }
                statusRows(session)
            }

            hero(meeting, live: live, ongoing: ongoing)

            if let objective = plannerNonEmpty(meeting.description) {
                Section("Objetivo") {
                    Text(objective)
                }
            }

            if let session, let live, loaded, [SessionRunner.Status.completed, SessionRunner.Status.interrupted].contains(live.status ?? "") {
                MeetingRecapSection(runner: session.liveRunner(), meeting: meeting, live: live)
            }

            participantsSection(meeting)
            agendaSection(meeting, live: live, ongoing: ongoing, loaded: loaded, session: session)
            decisionsSection(agreements, meeting: meeting, live: live, loaded: loaded)
            if let session, let live, loaded {
                MeetingRecordingsSection(runner: session.liveRunner(), meeting: meeting, live: live)
            } else {
                recordingsSection(live)
            }
        }
        .listStyle(.insetGrouped)
        .refreshable { await session?.load() }
        // Antes del dock: los avisos quedan sobre los controles de la reunión, sin taparlos.
        .toastHost()
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if let session, loaded {
                MeetingLiveDock(runner: session.liveRunner()) { capturing = true }
            }
        }
    }

    /// Guardado con problemas, o el sondeo que no responde.
    @ViewBuilder
    private func statusRows(_ session: MeetingSession) -> some View {
        let state = session.syncState
        if let readOnly = session.liveReadOnlyMessage {
            Section {
                Label(readOnly, systemImage: "eye")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
        }
        if let loadError = session.loadError, !session.loaded {
            // Se ve la copia de la lista, pero la reunión no se pudo abrir.
            Section {
                VStack(alignment: .leading, spacing: 6) {
                    Label(PlannerSyncRules.status(of: loadError) == 0
                          ? PlannerSyncRules.describe(loadError, retrying: false)
                          : session.loadErrorMessage,
                          systemImage: "exclamationmark.triangle")
                        .foregroundStyle(.orange)
                    Button("Reintentar") { Task { await session.load() } }
                }
                .font(.subheadline)
            }
        }
        if state.isProblem || session.pollError != nil {
            Section {
                if state.isProblem {
                    MeetingSyncStatusRow(state: state) { planner.sync?.retryNow() }
                }
                if let pollError = session.pollError {
                    Label(pollError, systemImage: "arrow.triangle.2.circlepath")
                        .foregroundStyle(.secondary)
                        .font(.subheadline)
                }
            }
        }
    }

    // MARK: Encabezado

    private func zone(of meeting: Meeting) -> TimeZone {
        MeetingTime.zone(meeting.timeZone) ?? space.timeZone
    }

    private func hero(_ meeting: Meeting, live: MeetingLiveState?, ongoing: Bool) -> some View {
        let zone = zone(of: meeting)
        let start = MeetingTime.startDate(meeting, fallbackZone: space.timeZone)
        let schedule = TimeEngine.plannedSchedule(meeting, live: live)
        return Section {
            VStack(alignment: .leading, spacing: 10) {
                TimelineView(.periodic(from: .now, by: 1)) { timeline in
                    statusLine(meeting, live: live, ongoing: ongoing, now: timeline.date)
                }
                Text(meeting.displayTitle)
                    .font(.bardoDisplay(.title))
                    .accessibilityAddTraits(.isHeader)
                VStack(alignment: .leading, spacing: 6) {
                    Label(start.map { BardoDates.longDate($0, timeZone: zone) } ?? "Fecha por definir", systemImage: "calendar")
                    if meeting.startTime != nil {
                        Label(MeetingTime.timeLabel(meeting, viewerZone: TimeZone.current.identifier,
                                                    spaceZone: space.timeZone.identifier,
                                                    endTime: ongoing ? schedule.estimatedEnd : schedule.plannedEnd),
                              systemImage: "clock")
                            .monospacedDigit()
                    }
                    Label(durationText(meeting, live: live), systemImage: "hourglass")
                    if ongoing, let current = activeTitle(meeting, live: live) {
                        Label("Ahora: \(current)", systemImage: "play.circle")
                            .foregroundStyle(.tint)
                    }
                }
                .font(.subheadline)
                .foregroundStyle(.secondary)
            }
            .padding(.vertical, 4)
            .listRowBackground(Color.clear)
        }
    }

    /// «Programada», «Terminada» o, en curso, «En curso · 22 min» y el reloj del bloque.
    @ViewBuilder
    private func statusLine(_ meeting: Meeting, live: MeetingLiveState?, ongoing: Bool, now: Date) -> some View {
        let label = statusLabel(meeting, live: live)
        if ongoing {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Image(systemName: "dot.radiowaves.left.and.right")
                        .symbolEffect(.pulse, isActive: !reduceMotion && live?.status != SessionRunner.Status.paused)
                        .accessibilityHidden(true)
                    Text(elapsedText(meeting, live: live, label: label, now: now))
                        .monospacedDigit()
                }
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.tint)
                if let live, live.isActive {
                    let clock = SessionAssistant.blockClock(meeting, live, now: PlannerClock.ms(now))
                    Text(clock.label)
                        .font(.subheadline.weight(.medium))
                        .monospacedDigit()
                        .foregroundStyle(clock.isWarning || clock.mode == .overtime ? AnyShapeStyle(.orange) : AnyShapeStyle(.secondary))
                        .accessibilityLabel("Reloj del bloque: \(clock.label)")
                }
            }
        } else {
            Text(label)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.secondary)
        }
    }

    private func statusLabel(_ meeting: Meeting, live: MeetingLiveState?) -> String {
        if let live, [SessionRunner.Status.running, SessionRunner.Status.paused, SessionRunner.Status.completed, SessionRunner.Status.interrupted].contains(live.status ?? "") {
            return live.statusLabel
        }
        return meeting.statusLabel
    }

    /// El estado en vivo manda; sin él, el estado de la reunión.
    private func isOngoing(_ meeting: Meeting, live: MeetingLiveState?) -> Bool {
        switch live?.status ?? "" {
        case SessionRunner.Status.running, SessionRunner.Status.paused: true
        case SessionRunner.Status.completed, SessionRunner.Status.interrupted: false
        default: meeting.isLive
        }
    }

    private func elapsedText(_ meeting: Meeting, live: MeetingLiveState?, label: String, now: Date) -> String {
        guard let started = live?.startedDate ?? MeetingTime.startDate(meeting, fallbackZone: space.timeZone), now > started else { return label }
        let minutes = max(1, Int(now.timeIntervalSince(started) / 60))
        return "\(label) · \(BardoDuration.minutes(minutes))"
    }

    /// «Duración: 1 h» o, terminada, «Duró 52 min de 1 h planificados» (SessionRecapView).
    private func durationText(_ meeting: Meeting, live: MeetingLiveState?) -> String {
        let planned = PlannerCopy.formatMeetingDuration(Double(meeting.plannedMinutes))
        if let started = live?.startedDate, let ended = live?.endedDate, ended > started {
            let real = max(1, Int(ended.timeIntervalSince(started) / 60))
            return "Duró \(PlannerCopy.formatMeetingDuration(Double(real))) de \(planned) planificados"
        }
        return "Duración: \(planned)"
    }

    /// «Bloque → Tema» que se está tratando ahora.
    private func activeTitle(_ meeting: Meeting, live: MeetingLiveState?) -> String? {
        guard let blockID = live?.liveActiveBlockId,
              let block = meeting.blocks?.first(where: { $0.id == blockID }) else { return nil }
        if let pointID = live?.liveActivePointId,
           let point = block.subpoints?.first(where: { $0.id == pointID }) {
            return "\(block.displayTitle) → \(point.displayTitle)"
        }
        return block.displayTitle
    }

    // MARK: Participantes

    @ViewBuilder
    private func participantsSection(_ meeting: Meeting) -> some View {
        let people = meeting.participants
        let host = plannerNonEmpty(meeting.hostName)
        // Con texto de accesibilidad los círculos crecen: caben menos por fila.
        let shown = typeSize.isAccessibilitySize ? 3 : 6
        if !people.isEmpty || host != nil {
            Section("Participan") {
                if let host {
                    Label {
                        Text(MeetingFormatting.facilitators(host))
                    } icon: {
                        MeetingInitials(name: host)
                    }
                }
                if !people.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 4) {
                            ForEach(Array(people.prefix(shown).enumerated()), id: \.offset) { item in
                                MeetingInitials(name: item.element)
                            }
                            if people.count > shown {
                                Text("+\(people.count - shown)")
                                    .font(.footnote.weight(.semibold))
                                    .foregroundStyle(.secondary)
                                    .padding(.leading, 4)
                                    .accessibilityHidden(true)
                            }
                        }
                        Text(people.joined(separator: ", "))
                    }
                    .padding(.vertical, 2)
                    .accessibilityElement(children: .combine)
                }
            }
        }
    }

    // MARK: Agenda

    @ViewBuilder
    private func agendaSection(_ meeting: Meeting, live: MeetingLiveState?, ongoing: Bool, loaded: Bool, session: MeetingSession?) -> some View {
        let blocks = meeting.blocks ?? []
        let zone = zone(of: meeting)
        Section {
            if blocks.isEmpty {
                if loaded {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Esta reunión todavía no tiene bloques")
                            .foregroundStyle(.secondary)
                        if let session, !meeting.isArchived {
                            Button("Agregar bloque", systemImage: "plus") {
                                _ = session.addBlock()
                                session.isEditing = true
                            }
                        }
                    }
                } else if session?.loadError != nil {
                    Text("No pudimos cargar la agenda.")
                        .foregroundStyle(.secondary)
                } else {
                    // La lista no trae la agenda: esqueleto hasta que llega el detalle.
                    ForEach(0..<3, id: \.self) { index in
                        MeetingBlockRow(block: MeetingBlock(id: "p\(index)", title: "Bloque de la agenda", durationMinutes: 15, leader: "Persona"),
                                        start: nil, timeZone: zone, active: false)
                    }
                    .redacted(reason: .placeholder)
                }
            } else {
                let starts = blockStarts(meeting)
                ForEach(blocks) { block in
                    let active = ongoing && block.id == live?.liveActiveBlockId
                    MeetingBlockRow(block: block, start: starts[block.id], timeZone: zone, active: active, live: active ? live : nil)
                        .listRowBackground(active ? Color.accentColor.opacity(0.1) : nil)
                    if !block.isPause {
                        ForEach(block.subpoints ?? []) { point in
                            let status = pointStatus(point, live: live, ongoing: ongoing)
                            if ongoing, let runner = session?.liveRunner(), runner.canControl {
                                // En curso, tocar un tema lo marca como tratado (o lo devuelve a pendiente).
                                Button {
                                    runner.togglePoint(point.id)
                                } label: {
                                    MeetingPointRow(point: point, status: status)
                                }
                                .tint(.primary)
                                .accessibilityHint(status == "done" ? "Lo devuelve a pendiente" : "Lo marca como tratado")
                            } else {
                                MeetingPointRow(point: point, status: status)
                            }
                        }
                    }
                }
            }
        } header: {
            Text("Agenda")
        } footer: {
            if !blocks.isEmpty {
                Text(totalText(meeting))
            }
        }
    }

    /// Hora de inicio de cada bloque, sumando las duraciones desde el inicio de la reunión.
    private func blockStarts(_ meeting: Meeting) -> [String: Date] {
        guard var cursor = MeetingTime.startDate(meeting, fallbackZone: space.timeZone) else { return [:] }
        var starts: [String: Date] = [:]
        for block in meeting.blocks ?? [] {
            starts[block.id] = cursor
            cursor = cursor.addingTimeInterval(Double(block.durationMinutes ?? 0) * 60)
        }
        return starts
    }

    /// pending | active | done | skipped. El estado en vivo manda sobre el guardado.
    private func pointStatus(_ point: MeetingPoint, live: MeetingLiveState?, ongoing: Bool) -> String {
        if ongoing, point.id == live?.liveActivePointId { return "active" }
        return live?.pointStatuses?[point.id] ?? point.status ?? "pending"
    }

    /// «Bloques: 45 min de 1 h · quedan 15 min libres» o el exceso (PlannerSessionHeader).
    private func totalText(_ meeting: Meeting) -> String {
        let schedule = TimeEngine.plannedSchedule(meeting)
        if schedule.targetMinutes > 0, schedule.overMinutes > 0 {
            return "Los bloques se pasan \(PlannerCopy.formatMeetingDuration(Double(schedule.overMinutes))) de lo reservado: la reunión terminaría a las \(schedule.plannedEnd)."
        }
        if schedule.targetMinutes > 0, schedule.freeMinutes > 0 {
            return "Bloques: \(PlannerCopy.formatMeetingDuration(Double(schedule.blocksMinutes))) de \(PlannerCopy.formatMeetingDuration(Double(schedule.targetMinutes))) · quedan \(PlannerCopy.formatMeetingDuration(Double(schedule.freeMinutes))) libres"
        }
        return "Total de la agenda: \(PlannerCopy.formatMeetingDuration(Double(schedule.blocksMinutes)))."
    }

    // MARK: Acuerdos

    /// Acuerdos de los bloques, actualizados con los del estado en vivo (mismo id).
    private func decisions(of meeting: Meeting, live: MeetingLiveState?) -> [MeetingDecision] {
        var result = (meeting.blocks ?? []).flatMap { $0.decisions ?? [] }
        for decision in live?.decisions ?? [] {
            if let index = result.firstIndex(where: { $0.id == decision.id }) {
                result[index] = decision
            } else {
                result.append(decision)
            }
        }
        return result
    }

    @ViewBuilder
    private func decisionsSection(_ agreements: [MeetingDecision], meeting: Meeting, live: MeetingLiveState?, loaded: Bool) -> some View {
        if !agreements.isEmpty {
            Section("Acuerdos") {
                ForEach(agreements) { decision in
                    MeetingDecisionRow(decision: decision, origin: origin(of: decision, in: meeting))
                }
            }
        } else if loaded, meeting.isClosed || live?.status == SessionRunner.Status.completed {
            Section("Acuerdos") {
                Text("No se registraron acuerdos en esta reunión.")
                    .foregroundStyle(.secondary)
            }
        }
    }

    /// «Bloque → Tema» donde surgió el acuerdo.
    private func origin(of decision: MeetingDecision, in meeting: Meeting) -> String? {
        guard let block = meeting.blocks?.first(where: { $0.id == decision.blockId }) else { return nil }
        if let point = block.subpoints?.first(where: { $0.id == decision.pointId }) {
            return "\(block.displayTitle) → \(point.displayTitle)"
        }
        return block.displayTitle
    }

    // MARK: Grabaciones

    @ViewBuilder
    private func recordingsSection(_ live: MeetingLiveState?) -> some View {
        let recordings = live?.recordings ?? []
        if !recordings.isEmpty {
            Section {
                ForEach(recordings) { recording in
                    MeetingRecordingRow(recording: recording)
                }
            } header: {
                Text("Grabaciones")
            } footer: {
                let total = recordings.reduce(0.0) { $0 + ($1.durationMs ?? 0) }
                // Como en la web: el audio vive en el dispositivo que grabó, no en el servidor.
                Text("\(BardoDuration.clock(ms: total)) en total. El audio se guarda solo en el dispositivo que grabó la reunión, por eso no se puede escuchar aquí.")
            }
        }
    }

    // MARK: Compartir

    /// Resumen en texto plano: título, fecha, agenda y acuerdos.
    private func summary(_ stored: Meeting, live: MeetingLiveState?) -> String {
        let meeting = TimeEngine.computePlannerTimes(stored)
        let zone = zone(of: meeting)
        var lines = [meeting.displayTitle]
        if let start = MeetingTime.startDate(meeting, fallbackZone: space.timeZone) {
            let range = MeetingFormatting.range(start: start, minutes: meeting.plannedMinutes, timeZone: zone)
            lines.append("Fecha: \(BardoDates.longDate(start, timeZone: zone)), \(range) (\(MeetingTime.zoneLabel(meeting)))")
        } else {
            lines.append("Fecha por definir")
        }
        lines.append("Duración: \(PlannerCopy.formatMeetingDuration(Double(meeting.plannedMinutes)))")
        if let host = plannerNonEmpty(meeting.hostName) {
            lines.append(MeetingFormatting.facilitators(host))
        }
        if !meeting.participants.isEmpty {
            lines.append("Participan: \(meeting.participants.joined(separator: ", "))")
        }
        if let objective = plannerNonEmpty(meeting.description) {
            lines += ["", "Objetivo: \(objective)"]
        }

        let blocks = meeting.blocks ?? []
        if !blocks.isEmpty {
            lines += ["", "Agenda"]
            for (index, block) in blocks.enumerated() {
                lines.append("\(index + 1). \(block.displayTitle) (\(PlannerCopy.formatMeetingDuration(Double(block.durationMinutes ?? 0))))")
                guard !block.isPause else { continue }
                for point in block.subpoints ?? [] {
                    var line = "   - \(point.displayTitle)"
                    if let presenter = plannerNonEmpty(point.presenter) { line += " · \(presenter)" }
                    switch pointStatus(point, live: live, ongoing: false) {
                    case "done": line += " (Tratado)"
                    case "skipped": line += " (Saltado)"
                    default: break
                    }
                    lines.append(line)
                }
            }
        }

        let agreements = decisions(of: meeting, live: live)
        if !agreements.isEmpty {
            lines += ["", "Acuerdos"]
            for decision in agreements {
                var line = "- \(decision.content)"
                if let owner = plannerNonEmpty(decision.owner) { line += " (Responsable: \(owner))" }
                lines.append(line)
            }
        }
        return lines.joined(separator: "\n")
    }
}

/// Lo que la reunión en vivo presenta encima del detalle: confirmar el fin,
/// anotar un acuerdo, nombrar una grabación y los errores del micrófono.
private struct MeetingLiveOverlays: ViewModifier {
    @Bindable var runner: MeetingLiveController
    @Binding var capturing: Bool
    @Environment(\.openURL) private var openURL

    func body(content: Content) -> some View {
        content
            .alert("¿Terminar la reunión?", isPresented: Binding(get: { runner.finishRequest != nil },
                                                                 set: { if !$0 { runner.finishRequest = nil } }),
                   presenting: runner.finishRequest) { request in
                Button("Seguir en la reunión", role: .cancel) {}
                Button("Terminar reunión", role: .destructive) { runner.finish(request.mode) }
            } message: { request in
                Text(request.message)
            }
            .sheet(isPresented: $capturing) {
                if let meeting = runner.meeting {
                    CaptureAgreementSheet(runner: runner,
                                          blocks: (meeting.blocks ?? []).filter { !TimeEngine.isBreakBlock($0) },
                                          initialBlockID: runner.live?.liveActiveBlockId)
                }
            }
            .sheet(item: $runner.savedRecording) { recording in
                MeetingRecordingSavedSheet(runner: runner, recording: recording)
            }
            .alert("No se pudo grabar", isPresented: Binding(get: { runner.microphoneError != nil },
                                                            set: { if !$0 { runner.microphoneError = nil } }),
                   presenting: runner.microphoneError) { error in
                if error.opensSettings, let url = URL(string: UIApplication.openSettingsURLString) {
                    Button("Abrir Ajustes") { openURL(url) }
                }
                Button("Entendido", role: .cancel) {}
            } message: { error in
                Text(error.errorDescription ?? "")
            }
            // Antes del aviso del sistema: para qué sirven las notificaciones.
            .alert("¿Te avisamos cuando se acabe el tiempo?", isPresented: Binding(
                get: { runner.explainsAlertsPermission },
                set: { if !$0 { runner.explainsAlertsPermission = false } }
            )) {
                Button("Permitir avisos") { runner.answerAlertsPermission(allow: true) }
                Button("Ahora no", role: .cancel) { runner.answerAlertsPermission(allow: false) }
            } message: {
                Text("Bardo te avisa 5 minutos antes de que termine cada bloque y cuando se cumple el tiempo, aunque tengas otra app abierta.")
            }
    }
}

/// Bloque que se edita en su propia pantalla.
struct MeetingBlockRoute: Hashable {
    let meetingID: String
    let blockID: String
}

/// Estado del guardado: «Guardando…», sin conexión, error con «Reintentar» o conflicto.
struct MeetingSyncStatusRow: View {
    let state: PlannerSyncState
    let retry: () -> Void

    var body: some View {
        switch state {
        case .idle:
            EmptyView()
        case .saving:
            HStack(spacing: 8) {
                ProgressView()
                Text("Guardando…")
            }
            .font(.subheadline)
            .foregroundStyle(.secondary)
        case .saved:
            Label("Cambios guardados", systemImage: "checkmark.circle")
                .font(.subheadline)
                .foregroundStyle(.secondary)
        case .offline(let message):
            Label(message, systemImage: "wifi.slash")
                .font(.subheadline)
                .foregroundStyle(.secondary)
        case .error(let message, let retrying):
            VStack(alignment: .leading, spacing: 6) {
                Label(message, systemImage: "exclamationmark.triangle")
                    .foregroundStyle(.orange)
                if !retrying {
                    Button("Reintentar", action: retry)
                }
            }
            .font(.subheadline)
        case .conflict(let message):
            Label(message, systemImage: "doc.on.doc")
                .font(.subheadline)
                .foregroundStyle(.secondary)
        }
    }
}

/// Aviso «empieza en N min» (PlannerUpcomingBanner.jsx). Dentro de la propia
/// reunión es solo informativo: no inicia nada.
struct MeetingUpcomingBanner: View {
    let meeting: Meeting
    let minutesUntilStart: Int
    let dismiss: () -> Void

    var body: some View {
        Section {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: "clock")
                    .foregroundStyle(.tint)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 4) {
                    Text(plannerNonEmpty(meeting.title) ?? "La reunión programada")
                        .font(.subheadline.weight(.semibold))
                    Text("\(PlannerCopy.upcomingStartLabel(minutesUntilStart)) · \(MeetingTime.timeLabel(meeting))")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                    if let first = meeting.blocks?.first {
                        Text("Primer bloque: \(first.displayTitle) (\(first.durationMinutes ?? 0) min)")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Button(action: dismiss) {
                    Image(systemName: "xmark")
                        .font(.subheadline.weight(.semibold))
                }
                .buttonStyle(.borderless)
                .accessibilityLabel("Cerrar aviso")
            }
            .accessibilityElement(children: .combine)
            .accessibilityAction(named: Text("Cerrar aviso"), dismiss)
        }
        .listRowBackground(Color.accentColor.opacity(0.1))
    }
}

// MARK: Filas

/// Círculo con las iniciales de una persona (el avatar de la web sin foto).
private struct MeetingInitials: View {
    let name: String
    @ScaledMetric(relativeTo: .body) private var side: CGFloat = 28

    var body: some View {
        Text(MeetingFormatting.initials(name))
            .font(.caption.weight(.semibold))
            .lineLimit(1)
            .minimumScaleFactor(0.5)
            .foregroundStyle(.tint)
            .frame(width: side, height: side)
            .background(Color.accentColor.opacity(0.14), in: .circle)
            .accessibilityHidden(true)
    }
}

/// Etiqueta «En curso» del bloque activo.
private struct MeetingNowTag: View {
    var body: some View {
        Label("En curso", systemImage: "play.circle.fill")
            .font(.caption.weight(.semibold))
            .foregroundStyle(.tint)
    }
}

private struct MeetingBlockRow: View {
    let block: MeetingBlock
    let start: Date?
    let timeZone: TimeZone
    let active: Bool
    /// Estado en vivo, solo para el bloque en curso: dibuja su riel (forma que muta y progreso ondulado).
    var live: MeetingLiveState? = nil
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if active, let live {
            content
                .frame(minHeight: block.isPause ? 64 : nil, alignment: .leading)
                .padding(.leading, WavyProgress.thickness + 12)
                .overlay(alignment: .leading) {
                    MeetingBlockLiveRail(block: block, live: live)
                        .padding(.vertical, 4)
                }
        } else {
            content
        }
    }

    @ViewBuilder
    private var content: some View {
        if block.isPause {
            pause
        } else {
            regular
        }
    }

    /// «10:00 – 10:15 · 15 min», o solo la duración si no hay hora.
    private var timing: String {
        let minutes = block.durationMinutes ?? 0
        guard let start else { return BardoDuration.minutes(minutes) }
        return "\(MeetingFormatting.range(start: start, minutes: minutes, timeZone: timeZone)) · \(BardoDuration.minutes(minutes))"
    }

    private var regular: some View {
        // Con texto de accesibilidad la etiqueta «En curso» va debajo del título.
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
        return VStack(alignment: .leading, spacing: 6) {
            layout {
                Text(block.displayTitle)
                    .font(.headline)
                if active {
                    if !typeSize.isAccessibilitySize { Spacer(minLength: 8) }
                    MeetingNowTag()
                }
            }
            Text(timing)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .monospacedDigit()
            if let leader = MeetingFormatting.nonEmpty(block.leader) {
                Text(MeetingFormatting.facilitators(leader.replacingOccurrences(of: "@", with: "")))
                    .font(.subheadline)
            }
            if let participants = MeetingFormatting.nonEmpty(block.participants) {
                Text("Participan: \(participants.replacingOccurrences(of: "@", with: ""))")
                    .font(.subheadline)
            }
            if let intro = MeetingFormatting.nonEmpty(block.introDesc) {
                Text(intro)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }

    /// El descanso va más liviano: una línea secundaria con la taza.
    private var pause: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
        return layout {
            Label {
                Text("\(block.displayTitle) (\(BardoDuration.minutes(block.durationMinutes ?? 0)))")
            } icon: {
                Image(systemName: "cup.and.saucer")
                    .accessibilityHidden(true)
            }
            .font(.subheadline)
            .foregroundStyle(.secondary)
            if active {
                if !typeSize.isAccessibilitySize { Spacer(minLength: 8) }
                MeetingNowTag()
            }
        }
        .accessibilityElement(children: .combine)
    }
}

private struct MeetingPointRow: View {
    let point: MeetingPoint
    let status: String

    private var statusName: String {
        switch status {
        case "done": "Tratado"
        case "active": "En curso"
        case "skipped": "Saltado"
        default: "Pendiente"
        }
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            icon
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(point.displayTitle)
                    .font(status == "active" ? Font.body.weight(.semibold) : Font.body)
                    .foregroundStyle(status == "skipped" ? Color.secondary : Color.primary)
                if let presenter = MeetingFormatting.nonEmpty(point.presenter) {
                    Text(MeetingFormatting.presenters(presenter))
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                if let description = MeetingFormatting.nonEmpty(point.description) {
                    Text(description)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(3)
                }
                if status == "skipped" {
                    Text("Saltado")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                }
            }
        }
        .padding(.leading, 8)
        .accessibilityElement(children: .combine)
        .accessibilityValue(status == "skipped" ? "" : statusName)
    }

    @ViewBuilder
    private var icon: some View {
        switch status {
        case "done":
            Image(systemName: "checkmark.circle.fill").foregroundStyle(.tint)
        case "active":
            Image(systemName: "play.circle").foregroundStyle(.tint)
        case "skipped":
            Image(systemName: "forward.circle").foregroundStyle(.secondary)
        default:
            Image(systemName: "circle").foregroundStyle(.tertiary)
        }
    }
}

private struct MeetingDecisionRow: View {
    let decision: MeetingDecision
    let origin: String?

    /// Descartado en gris; En Tareas y Enviado por MD con el acento.
    private var triageColor: Color { decision.triage == "discarded" ? .secondary : .accentColor }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(decision.content)
                .font(.body)
            if let owner = MeetingFormatting.nonEmpty(decision.owner) {
                Text("Responsable: \(owner)")
                    .font(.subheadline)
            }
            if let origin {
                Text("Surgió en: \(origin)")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            if let triage = decision.triageLabel {
                Text(triage)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(triageColor)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(triageColor.opacity(0.14), in: .capsule)
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }
}

private struct MeetingRecordingRow: View {
    let recording: MeetingRecording

    private var name: String {
        MeetingFormatting.nonEmpty(recording.name)
            ?? MeetingFormatting.nonEmpty(recording.pointTitle)
            ?? MeetingFormatting.nonEmpty(recording.blockTitle)
            ?? "Grabación"
    }

    /// «4:05 · Micrófono».
    private var meta: String {
        [recording.durationMs.map { BardoDuration.clock(ms: $0) }, MeetingFormatting.nonEmpty(recording.sourcesLabel)]
            .compactMap { $0 }
            .joined(separator: " · ")
    }

    private var origin: String? {
        let parts = [MeetingFormatting.nonEmpty(recording.blockTitle), MeetingFormatting.nonEmpty(recording.pointTitle)].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " → ")
    }

    var body: some View {
        HStack(spacing: 12) {
            // El audio no está en este dispositivo: el botón queda visible pero desactivado.
            Button {} label: {
                Image(systemName: "play.circle.fill")
                    .font(.title2)
            }
            .buttonStyle(.borderless)
            .disabled(true)
            .accessibilityLabel("Reproducir \(name)")
            .accessibilityHint("El audio está en el dispositivo que grabó la reunión.")
            VStack(alignment: .leading, spacing: 2) {
                Text(name)
                    .font(.body)
                if !meta.isEmpty {
                    Text(meta)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .monospacedDigit()
                }
                if let origin {
                    Text(origin)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
            }
            .accessibilityElement(children: .combine)
        }
    }
}

/// Esqueleto mientras se abre la reunión.
private extension Meeting {
    static let meetingDetailPlaceholder = Meeting(
        id: "p", title: "Reunión del equipo", date: nil, startTime: nil, timeZone: nil,
        scheduledAt: nil, targetDuration: 60, status: nil,
        hostName: "Persona", description: "Objetivo de la reunión en una o dos líneas.",
        mentions: "@Persona @Persona",
        blocks: [
            MeetingBlock(id: "p1", title: "Bloque de la agenda", durationMinutes: 20, leader: "Persona",
                         subpoints: [MeetingPoint(id: "p1a", title: "Tema del bloque"), MeetingPoint(id: "p1b", title: "Otro tema")]),
            MeetingBlock(id: "p2", title: "Bloque de la agenda", durationMinutes: 30, leader: "Persona"),
        ]
    )
}

#if DEBUG
#Preview("Reunión en curso") {
    ChannelPreview(root: false) { MeetingDetailView(meetingID: PreviewData.liveMeetingID) }
}

#Preview("Reunión terminada") {
    ChannelPreview(DemoBardoAPI.producto, root: false) { MeetingDetailView(meetingID: PreviewData.finishedMeetingID) }
}
#endif

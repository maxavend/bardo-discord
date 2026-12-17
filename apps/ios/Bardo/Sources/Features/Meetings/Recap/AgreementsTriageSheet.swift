import SwiftUI

/// «Revisar acuerdos» (RecapToCardsDialog.jsx): cada acuerdo pasa a Tareas, se
/// envía por MD a su responsable o se descarta. Se puede repetir sin duplicar:
/// lo que ya es tarea muestra su número.
struct AgreementsTriageSheet: View {
    let runner: MeetingLiveController
    let meeting: Meeting
    let live: MeetingLiveState

    @Environment(ChannelSpace.self) private var space
    @Environment(ChannelRouter.self) private var router: ChannelRouter?
    @Environment(\.dismiss) private var dismiss

    private enum Phase: Equatable {
        case loading, ready, failed(String), applying, done
    }

    @State private var phase: Phase = .loading
    @State private var rows: [AgreementTriage.Row] = []
    @State private var existing: [String: Int] = [:]
    @State private var columnID: String?
    @State private var dueDates: [String: Date] = [:]
    @State private var pickingOwnerFor: String?
    @State private var pickedOwner: [DiscordMember] = []
    @State private var outcome = AgreementTriage.Outcome()
    @State private var applyError: String?

    private var existingRefs: Set<String> { Set(existing.keys) }
    private var plan: AgreementTriage.Plan { AgreementTriage.plan(rows, existing: existingRefs) }
    private var columns: [KanbanColumn] { (space.tasks.board?.columns ?? []).filter { $0.isDone != true } }

    var body: some View {
        NavigationStack {
            content
                .navigationTitle("Revisar acuerdos")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { toolbar }
        }
        .task { await load() }
        .sheet(isPresented: Binding(get: { pickingOwnerFor != nil }, set: { if !$0 { applyPickedOwner() } })) {
            PeoplePickerSheet(title: "Responsable", selection: $pickedOwner)
        }
        .interactiveDismissDisabled(phase == .applying)
        .sensoryFeedback(.success, trigger: phase == .done)
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) {
            if phase == .done {
                Button("Cerrar", systemImage: "xmark", role: .close) { dismiss() }
            } else {
                Button("Decidir después") { dismiss() }
                    .disabled(phase == .applying)
            }
        }
    }

    @ViewBuilder
    private var content: some View {
        switch phase {
        case .loading:
            SkeletonForm(sections: 2, rowsPerSection: 3, label: "Cargando tareas…")
        case .failed(let message):
            ContentUnavailableView {
                Label("No pudimos revisar los acuerdos", systemImage: "exclamationmark.triangle")
            } description: {
                Text(message)
            } actions: {
                Button("Reintentar") { Task { await load() } }
            }
        case .done:
            results
        case .ready, .applying:
            form
        }
    }

    // MARK: Formulario

    private var form: some View {
        List {
            Section {
                Text("Elige qué hacer con cada acuerdo de «\(meeting.displayTitle)». Las tareas nuevas quedan en el tablero del canal y los MD llegan a cada responsable desde Bardo.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                if !plan.tasks.isEmpty, !columns.isEmpty {
                    Picker("Columna", selection: Binding(get: { columnID ?? "" }, set: { columnID = $0 })) {
                        ForEach(columns) { column in
                            Text(column.name).tag(column.id)
                        }
                    }
                }
            }
            ForEach($rows) { $row in
                Section {
                    rowView($row)
                }
            }
        }
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 8) {
                if let message = plan.dmLimitMessage ?? applyError {
                    Text(message)
                        .font(.footnote)
                        .foregroundStyle(.orange)
                        .multilineTextAlignment(.center)
                } else if plan.missingDMOwner {
                    Text("Elige a quién enviar cada acuerdo por MD.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
                Button {
                    Task { await apply() }
                } label: {
                    Text(phase == .applying ? "Aplicando…" : plan.submitLabel)
                        .font(.headline)
                        .frame(maxWidth: .infinity, minHeight: 30)
                }
                .buttonStyle(.glassProminent)
                .controlSize(.large)
                .disabled(phase == .applying || !plan.canSubmit(hasTargetColumn: columnID != nil || plan.tasks.isEmpty))
            }
            .padding()
        }
    }

    @ViewBuilder
    private func rowView(_ row: Binding<AgreementTriage.Row>) -> some View {
        let value = row.wrappedValue
        VStack(alignment: .leading, spacing: 8) {
            Text(value.agreement.content)
                .font(.body.weight(.medium))
            Text(value.agreement.origin)
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)

        if let number = existing[value.sourceRef] {
            Label("Ya es la tarea #\(number)", systemImage: "checkmark.circle")
                .foregroundStyle(.secondary)
        } else {
            Picker("Qué hacer", selection: row.action) {
                ForEach(AgreementTriage.Action.allCases) { action in
                    Text(action.label).tag(Optional(action))
                }
                Text("Después").tag(AgreementTriage.Action?.none)
            }
            .pickerStyle(.segmented)
            .disabled(phase == .applying)

            if value.action == nil, let hint = AgreementTriage.previousHint(value.agreement.triage) {
                Text(hint)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }

            if value.action == .task || value.action == .dm {
                Button {
                    pickedOwner = value.assignee.map { [DiscordMember(id: $0.id, username: nil, globalName: $0.name, tag: nil)] } ?? []
                    pickingOwnerFor = value.id
                } label: {
                    LabeledContent(value.action == .dm ? "Enviar a" : "Responsable") {
                        Text(value.assignee?.name ?? (value.action == .dm ? "Elige a quién enviarlo" : value.ownerHint ?? "Sin responsable"))
                            .foregroundStyle(value.assignee == nil && value.action == .dm ? AnyShapeStyle(.orange) : AnyShapeStyle(.secondary))
                    }
                }
                .tint(.primary)
                .disabled(phase == .applying)
                if value.action == .dm, value.agreement.storedID == nil {
                    Text("Este acuerdo es de una versión anterior y no se puede enviar por MD. Puedes crearlo como tarea.")
                        .font(.footnote)
                        .foregroundStyle(.orange)
                }
            }

            if value.action == .task {
                Toggle("Fecha límite", isOn: Binding(
                    get: { dueDates[value.id] != nil },
                    set: { dueDates[value.id] = $0 ? Calendar.current.date(byAdding: .day, value: 7, to: .now) : nil }
                ))
                if let date = dueDates[value.id] {
                    DatePicker("Vence", selection: Binding(get: { date }, set: { dueDates[value.id] = $0 }), displayedComponents: .date)
                }
            }
        }
    }

    private func applyPickedOwner() {
        defer { pickingOwnerFor = nil }
        guard let id = pickingOwnerFor, let index = rows.firstIndex(where: { $0.id == id }) else { return }
        rows[index].assignee = pickedOwner.first.map { member in
            AgreementTriage.Assignee(id: member.id, name: plannerNonEmpty(member.globalName) ?? plannerNonEmpty(member.username) ?? member.displayName)
        }
    }

    // MARK: Resultado

    private var results: some View {
        List {
            Section {
                ForEach(outcome.summaryLines, id: \.self) { line in
                    Label(line, systemImage: "checkmark.circle")
                }
            }
            if !outcome.failures.isEmpty {
                Section("No se pudo enviar") {
                    ForEach(outcome.failures, id: \.self) { line in
                        Text(line)
                            .font(.subheadline)
                    }
                }
            }
            if outcome.created > 0, let router {
                Section {
                    Button("Ir a Tareas", systemImage: "checklist") {
                        dismiss()
                        router.tab = .tasks
                    }
                }
            }
        }
    }

    // MARK: Carga y envío

    private func load() async {
        phase = .loading
        let directory = PeopleDirectory.for(space)
        if directory.members.isEmpty { await directory.load() }
        if space.tasks.board == nil { await space.tasks.reload() }
        do {
            let cards = try await space.tasks.cards(fromMeeting: meeting.id)
            existing = Dictionary(cards.compactMap { card in card.sourceRef.map { ($0, card.number ?? 0) } },
                                  uniquingKeysWith: { first, _ in first })
        } catch {
            switch PlannerSyncRules.status(of: error) {
            case 401: phase = .failed("Tu sesión venció. Vuelve a entrar a Bardo.")
            case 403: phase = .failed("No tienes acceso a las tareas de este canal.")
            default: phase = .failed("No pudimos cargar las tareas del canal. Revisa tu conexión e inténtalo de nuevo.")
            }
            return
        }
        let agreements = PlannerMarkdown.agreements(meeting, live: live)
        rows = AgreementTriage.applyExisting(
            AgreementTriage.rows(agreements, sessionID: meeting.id, members: directory.members, production: !BardoConfig.isDemo),
            existing: existingRefs
        )
        columnID = space.tasks.board?.defaultColumnID ?? columns.first?.id
        phase = .ready
    }

    private func apply() async {
        let plan = self.plan
        guard plan.canSubmit(hasTargetColumn: columnID != nil || plan.tasks.isEmpty) else { return }
        phase = .applying
        applyError = nil
        var result = AgreementTriage.Outcome()
        // El servidor lee la reunión guardada: primero se envía lo pendiente.
        await runner.session.flushNow()

        if !plan.tasks.isEmpty {
            let formatter = ISO8601DateFormatter()
            formatter.formatOptions = [.withFullDate]
            do {
                for chunk in stride(from: 0, to: plan.tasks.count, by: AgreementTriage.maxCardsPerBulk) {
                    let slice = Array(plan.tasks[chunk..<min(chunk + AgreementTriage.maxCardsPerBulk, plan.tasks.count)])
                    let drafts = slice.map { row in
                        AgreementTriage.cardDraft(row, meetingTitle: meeting.displayTitle,
                                                  dueDate: dueDates[row.id].map { formatter.string(from: $0) })
                    }
                    let bulk = try await space.tasks.createCards(fromMeeting: meeting.id, sessionTitle: meeting.displayTitle,
                                                                 columnID: columnID, drafts: drafts)
                    result.created += bulk.created.count
                    for card in bulk.created + bulk.existing {
                        if let ref = card.sourceRef { existing[ref] = card.number ?? 0 }
                    }
                    for row in slice {
                        if let id = row.agreement.storedID { result.triage[id] = "task" }
                    }
                }
            } catch {
                applyError = taskError(error)
                runner.applyTriage(result.triage)
                phase = .ready
                return
            }
        }

        if !plan.dms.isEmpty, let api = runner.session.api {
            do {
                let results = try await api.sendAgreementDMs(meetingID: meeting.id, items: AgreementTriage.dmItems(plan.dms))
                AgreementTriage.applyDMResults(plan.dms, results: results, into: &result)
            } catch {
                result.failures.append(dmError(error))
            }
        }

        for row in plan.discards {
            if let id = row.agreement.storedID { result.triage[id] = "discarded" }
            result.discarded += 1
        }

        runner.applyTriage(result.triage)
        outcome = result
        phase = .done
        runner.session.notify(result.summaryLines.joined(separator: " "))
    }

    private func taskError(_ error: Error) -> String {
        switch PlannerSyncRules.status(of: error) {
        case 0: return "No se pudieron crear las tareas. Revisa tu conexión e inténtalo de nuevo."
        case 403: return "No tienes permiso para crear tareas en este canal."
        case 429: return "Hiciste muchos cambios seguidos. Espera unos segundos e inténtalo de nuevo."
        default: return error.asBardoError.message.flatMap(SessionRunner.orNull) ?? "No se pudieron crear las tareas. Inténtalo de nuevo."
        }
    }

    private func dmError(_ error: Error) -> String {
        let bardo = error.asBardoError
        switch (PlannerSyncRules.status(of: error), bardo.code ?? "") {
        case (0, _): return "No se enviaron los MD. Revisa tu conexión e inténtalo de nuevo."
        case (_, "bot_not_configured"): return "Bardo todavía no puede enviar MD en este servidor."
        case (_, "send_forbidden"), (403, _): return "Necesitas permiso para escribir en este canal para enviar acuerdos por MD."
        case (_, "too_many_agreements"): return "Selecciona hasta \(AgreementTriage.maxDMAgreements) acuerdos para enviar por MD a la vez."
        case (_, "too_many_people"): return "Selecciona hasta \(AgreementTriage.maxDMPeople) responsables para enviar por MD a la vez."
        case (429, _): return "Alcanzaste el límite de MD por hora. Inténtalo más tarde."
        default: return bardo.message.flatMap(SessionRunner.orNull) ?? "No se enviaron los MD. Inténtalo de nuevo."
        }
    }
}

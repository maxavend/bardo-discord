import SwiftUI

/// Edición de una reunión (PlannerSessionHeader en edición + PlannerAgendaView):
/// nombre, objetivo, horario con su zona, personas y la agenda. Cada cambio se
/// guarda solo, un segundo después.
struct MeetingEditorView: View {
    let session: MeetingSession

    @Environment(ChannelSpace.self) private var space
    @Environment(MeetingsStore.self) private var planner
    @FocusState private var titleFocused: Bool

    var body: some View {
        if let meeting = session.meeting {
            form(meeting)
        }
    }

    private func form(_ meeting: Meeting) -> some View {
        // Totales con la agenda calculada (bloque sin duración: 30 min; descanso: 10).
        let schedule = TimeEngine.plannedSchedule(TimeEngine.computePlannerTimes(meeting), live: session.live)
        let blocks = meeting.blocks ?? []
        return Form {
            let state = session.syncState
            if state != .idle {
                Section {
                    MeetingSyncStatusRow(state: state) { planner.sync?.retryNow() }
                }
            }

            Section("Reunión") {
                TextField("Nombre", text: Binding(get: { meeting.title ?? "" }, set: { session.setTitle($0) }),
                          prompt: Text("Nombre de la reunión"))
                    .font(.bardoDisplay(.title3))
                    .focused($titleFocused)
                    .submitLabel(.done)
                TextField("Objetivo", text: Binding(get: { meeting.description ?? "" }, set: { session.setDescription($0) }),
                          prompt: Text("Agrega el objetivo o el contexto de la reunión…"), axis: .vertical)
                    .lineLimit(2...6)
            }

            scheduleSection(meeting, schedule: schedule, hasBlocks: !blocks.isEmpty)

            Section("Personas") {
                MeetingPeopleField(label: "Facilita", pickerTitle: "Elegir quién facilita",
                                   prompt: "Quién facilita", style: .names,
                                   text: Binding(get: { meeting.hostName ?? "" }, set: { text in session.update { $0.hostName = text } }))
                MeetingPeopleField(label: "Participan", pickerTitle: "Elegir participantes",
                                   prompt: "@Persona @Rol", style: .mentions,
                                   text: Binding(get: { meeting.mentions ?? "" }, set: { text in session.update { $0.mentions = text } }))
            }

            agendaSection(meeting, blocks: blocks)
        }
        .scrollDismissesKeyboard(.interactively)
        .onAppear {
            // Reunión nueva: el nombre listo para escribir.
            if meeting.title == "Nueva reunión", (meeting.blocks ?? []).count <= 1 { titleFocused = true }
        }
    }

    // MARK: Horario

    @ViewBuilder
    private func scheduleSection(_ meeting: Meeting, schedule: TimeEngine.Schedule, hasBlocks: Bool) -> some View {
        let zoneID = meeting.timeZone
        let instant = PlannerClock.parse(meeting.scheduledAt) ?? PlannerClock.nowMs
        let repeated: [String] = {
            guard let zoneID, case .success(let resolved) = MeetingTime.resolve(date: meeting.date, startTime: meeting.startTime, timeZone: zoneID) else { return [] }
            return resolved.instants
        }()
        Section {
            DatePicker("Fecha", selection: Binding(
                get: { MeetingCivilDate.date(day: meeting.date, time: meeting.startTime) },
                set: { session.setSchedule(date: MeetingCivilDate.day($0), fallbackZone: space.timeZone) }
            ), displayedComponents: .date)
            DatePicker("Hora de inicio", selection: Binding(
                get: { MeetingCivilDate.date(day: meeting.date, time: meeting.startTime) },
                set: { session.setSchedule(startTime: MeetingCivilDate.time($0), fallbackZone: space.timeZone) }
            ), displayedComponents: .hourAndMinute)
            DatePicker("Término", selection: Binding(
                get: { MeetingCivilDate.date(day: meeting.date, time: schedule.plannedEnd) },
                set: { session.setEndTime(MeetingCivilDate.time($0)) }
            ), displayedComponents: .hourAndMinute)
            LabeledContent("Duración") {
                Text(PlannerCopy.formatMeetingDuration(Double(schedule.plannedMinutes)))
                    .monospacedDigit()
            }
            NavigationLink {
                MeetingTimeZonePicker(selection: zoneID, instant: instant) { zone in
                    session.setSchedule(timeZone: zone, fallbackZone: space.timeZone)
                }
            } label: {
                LabeledContent("Zona de la reunión", value: zoneID.map { MeetingTime.describe($0, at: instant) } ?? "Confirmar zona…")
            }
            if repeated.count > 1, let zoneID {
                Picker("Esta hora se repite.", selection: Binding(
                    get: { meeting.scheduledAt ?? repeated[0] },
                    set: { session.setSchedule(scheduledAt: $0, fallbackZone: space.timeZone) }
                )) {
                    ForEach(Array(repeated.enumerated()), id: \.element) { index, value in
                        Text("\(index == 0 ? "Primera" : "Segunda") · \(MeetingTime.describe(zoneID, at: PlannerClock.parse(value) ?? instant))")
                            .tag(value)
                    }
                }
            }
        } header: {
            Text("Horario")
        } footer: {
            VStack(alignment: .leading, spacing: 4) {
                if zoneID != nil {
                    Text(MeetingTime.timeLabel(meeting, viewerZone: TimeZone.current.identifier,
                                               spaceZone: space.timeZone.identifier, endTime: schedule.plannedEnd))
                }
                if schedule.targetMinutes > 0, schedule.overMinutes > 0 {
                    Text("Los bloques se pasan \(PlannerCopy.formatMeetingDuration(Double(schedule.overMinutes))) de lo reservado: la reunión terminaría a las \(schedule.plannedEnd).")
                        .foregroundStyle(.orange)
                } else if schedule.targetMinutes > 0, schedule.freeMinutes > 0 {
                    Text("Bloques: \(PlannerCopy.formatMeetingDuration(Double(schedule.blocksMinutes))) de \(PlannerCopy.formatMeetingDuration(Double(schedule.targetMinutes))) · quedan \(PlannerCopy.formatMeetingDuration(Double(schedule.freeMinutes))) libres")
                }
                if !hasBlocks {
                    Text("Agrega al menos un bloque para poder iniciar la reunión.")
                }
            }
        }
        .environment(\.timeZone, MeetingCivilDate.utc.timeZone)
    }

    // MARK: Agenda

    @ViewBuilder
    private func agendaSection(_ meeting: Meeting, blocks: [MeetingBlock]) -> some View {
        Section {
            if blocks.isEmpty {
                Text("Esta reunión todavía no tiene bloques")
                    .foregroundStyle(.secondary)
            }
            ForEach(Array(blocks.enumerated()), id: \.element.id) { index, block in
                NavigationLink(value: MeetingBlockRoute(meetingID: session.id, blockID: block.id)) {
                    MeetingEditorBlockRow(block: block)
                }
                .swipeActions(edge: .trailing) {
                    Button(block.isPause ? "Eliminar descanso" : "Eliminar bloque", systemImage: "trash", role: .destructive) {
                        session.deleteBlock(block.id)
                    }
                }
                .contextMenu {
                    Button("Mover arriba", systemImage: "arrow.up") { session.moveBlock(block.id, by: -1) }
                        .disabled(index == 0)
                    Button("Mover abajo", systemImage: "arrow.down") { session.moveBlock(block.id, by: 1) }
                        .disabled(index == blocks.count - 1)
                    Button(block.isPause ? "Eliminar descanso" : "Eliminar bloque", systemImage: "trash", role: .destructive) {
                        session.deleteBlock(block.id)
                    }
                }
                .accessibilityActions {
                    if index > 0 { Button("Mover arriba") { session.moveBlock(block.id, by: -1) } }
                    if index < blocks.count - 1 { Button("Mover abajo") { session.moveBlock(block.id, by: 1) } }
                    Button(block.isPause ? "Eliminar descanso" : "Eliminar bloque") { session.deleteBlock(block.id) }
                }
            }
            Button("Agregar bloque", systemImage: "plus.rectangle.on.rectangle") { _ = session.addBlock() }
            Button("Agregar descanso", systemImage: "cup.and.saucer") { _ = session.addBreak() }
        } header: {
            Text("Agenda")
        } footer: {
            if !blocks.isEmpty {
                Text("Toca un bloque para editar sus temas. Mantén presionado para moverlo.")
            }
        }
    }
}

/// Fila de un bloque en el editor: título, duración y temas.
private struct MeetingEditorBlockRow: View {
    let block: MeetingBlock

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: block.isPause ? "cup.and.saucer" : "square.stack")
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(block.displayTitle)
                Text(detail)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .monospacedDigit()
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var detail: String {
        let duration = PlannerCopy.formatMeetingDuration(Double(TimeEngine.effectiveDuration(block)))
        guard !block.isPause else { return duration }
        var parts = [duration, PlannerCopy.topicsCountLabel((block.subpoints ?? []).count)]
        if let leader = plannerNonEmpty(block.leader) { parts.append(PlannerCopy.facilitatorsText(leader)) }
        return parts.joined(separator: " · ")
    }
}

/// Un bloque de la agenda: título, duración, quién facilita, participantes,
/// contexto, temas y acuerdos.
struct MeetingBlockEditor: View {
    let meetingID: String
    let blockID: String

    @Environment(MeetingsStore.self) private var planner
    @Environment(\.dismiss) private var dismiss

    private var session: MeetingSession { planner.session(for: meetingID) }

    var body: some View {
        let session = self.session
        Group {
            if let meeting = session.meeting,
               let index = meeting.blocks?.firstIndex(where: { $0.id == blockID }),
               let block = meeting.blocks?[index] {
                form(block, index: index, count: meeting.blocks?.count ?? 0, session: session)
            } else {
                ContentUnavailableView("Este bloque ya no está en la agenda", systemImage: "square.stack")
            }
        }
        .navigationTitle(navigationTitle(session))
        .navigationBarTitleDisplayMode(.inline)
        .meetingToasts(planner)
    }

    private func navigationTitle(_ session: MeetingSession) -> String {
        let block = session.meeting?.blocks?.first { $0.id == blockID }
        return block?.isPause == true ? "Descanso" : "Bloque"
    }

    private func form(_ block: MeetingBlock, index: Int, count: Int, session: MeetingSession) -> some View {
        Form {
            Section {
                TextField("Título", text: Binding(get: { block.title ?? "" }, set: { text in session.updateBlock(blockID) { $0.title = text } }),
                          prompt: Text(block.isPause ? "Descanso" : "Título del bloque"))
                    .font(.bardoDisplay(.title3))
                MeetingDurationMenu(minutes: TimeEngine.effectiveDuration(block), isBreak: block.isPause) { minutes in
                    session.updateBlock(blockID) { $0.durationMinutes = minutes }
                }
            }

            if !block.isPause {
                Section("Personas") {
                    MeetingPeopleField(label: "Facilita", pickerTitle: "Elegir quién facilita", prompt: "Quién facilita",
                                       style: .names, allowsMultiple: false,
                                       text: Binding(get: { block.leader ?? "" }, set: { text in session.updateBlock(blockID) { $0.leader = text } }))
                    MeetingPeopleField(label: "Participan", pickerTitle: "Elegir participantes", prompt: "Nombres separados por coma",
                                       style: .names,
                                       text: Binding(get: { block.participants ?? "" }, set: { text in session.updateBlock(blockID) { $0.participants = text } }))
                }

                Section("Contexto") {
                    TextField("Contexto", text: Binding(get: { block.introDesc ?? "" }, set: { text in session.updateBlock(blockID) { $0.introDesc = text } }),
                              prompt: Text("Agrega el contexto o la descripción del bloque…"), axis: .vertical)
                        .lineLimit(2...6)
                }

                topicsSection(block, session: session)
                agreementsSection(block, session: session)
            }

            Section {
                Button("Mover arriba", systemImage: "arrow.up") { session.moveBlock(blockID, by: -1) }
                    .disabled(index == 0)
                Button("Mover abajo", systemImage: "arrow.down") { session.moveBlock(blockID, by: 1) }
                    .disabled(index >= count - 1)
                Button(block.isPause ? "Eliminar descanso" : "Eliminar bloque", systemImage: "trash", role: .destructive) {
                    dismiss()
                    session.deleteBlock(blockID)
                }
            }
        }
        .scrollDismissesKeyboard(.interactively)
    }

    @ViewBuilder
    private func topicsSection(_ block: MeetingBlock, session: MeetingSession) -> some View {
        let topics = block.subpoints ?? []
        Section {
            ForEach(Array(topics.enumerated()), id: \.element.id) { index, point in
                VStack(alignment: .leading, spacing: 8) {
                    HStack(alignment: .firstTextBaseline) {
                        TextField("Tema", text: Binding(get: { point.title ?? "" }, set: { text in session.updateTopic(blockID, point.id) { $0.title = text } }),
                                  prompt: Text("Título del tema…"), axis: .vertical)
                            .font(.body.weight(.medium))
                        Menu("Opciones del tema", systemImage: "ellipsis.circle") {
                            Button("Mover arriba", systemImage: "arrow.up") { session.moveTopic(blockID, point.id, by: -1) }
                                .disabled(index == 0)
                            Button("Mover abajo", systemImage: "arrow.down") { session.moveTopic(blockID, point.id, by: 1) }
                                .disabled(index == topics.count - 1)
                            Button("Eliminar tema", systemImage: "trash", role: .destructive) { session.deleteTopic(blockID, point.id) }
                        }
                        .labelStyle(.iconOnly)
                        .buttonStyle(.borderless)
                    }
                    MeetingPeopleField(label: "Responsable", pickerTitle: "Elegir responsable", prompt: "Responsable",
                                       style: .names,
                                       text: Binding(get: { point.presenter ?? "" }, set: { text in session.updateTopic(blockID, point.id) { $0.presenter = text } }))
                        .font(.subheadline)
                    TextField("Detalle", text: Binding(get: { point.description ?? "" }, set: { text in session.updateTopic(blockID, point.id) { $0.description = text } }),
                              prompt: Text("Agrega una descripción o un detalle…"), axis: .vertical)
                        .font(.subheadline)
                        .lineLimit(1...5)
                }
                .padding(.vertical, 4)
                .swipeActions(edge: .trailing) {
                    Button("Eliminar tema", systemImage: "trash", role: .destructive) { session.deleteTopic(blockID, point.id) }
                }
            }
            Button("Agregar tema", systemImage: "plus") { _ = session.addTopic(to: blockID) }
        } header: {
            Text("Temas")
        }
    }

    @ViewBuilder
    private func agreementsSection(_ block: MeetingBlock, session: MeetingSession) -> some View {
        let agreements = block.decisions ?? []
        if !agreements.isEmpty {
            Section("Acuerdos") {
                ForEach(agreements) { decision in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(decision.content)
                        if let owner = plannerNonEmpty(decision.owner) {
                            Text("Responsable: \(owner)")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .swipeActions(edge: .trailing) {
                        Button("Eliminar acuerdo", systemImage: "trash", role: .destructive) {
                            session.deleteAgreement(blockID, decision.id)
                        }
                    }
                    .accessibilityAction(named: Text("Eliminar acuerdo")) { session.deleteAgreement(blockID, decision.id) }
                }
            }
        }
    }
}

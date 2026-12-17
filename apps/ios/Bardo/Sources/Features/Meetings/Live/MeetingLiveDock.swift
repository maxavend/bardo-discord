import SwiftUI

/// Controles de la reunión en curso, abajo y al alcance del pulgar (SessionDock
/// de la web): bloque y tema, el reloj grande del bloque, pausa, grabar, la
/// acción principal y el resto en «Más acciones». Antes de empezar muestra
/// «Iniciar reunión».
struct MeetingLiveDock: View {
    @Bindable var runner: MeetingLiveController
    /// Abre «Nuevo acuerdo».
    var captureAgreement: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    @Namespace private var glass

    var body: some View {
        Group {
            if runner.isActive, let meeting = runner.meeting, let live = runner.live {
                TimelineView(.periodic(from: .now, by: 1)) { timeline in
                    running(meeting, live, now: timeline.date)
                }
            } else if runner.canStart {
                startButton
            }
        }
        .padding(.horizontal)
        .padding(.bottom, 8)
        .sensoryFeedback(.impact(weight: .medium), trigger: runner.blockChangeTick)
        .sensoryFeedback(.warning, trigger: runner.warningTick)
        .sensoryFeedback(.selection, trigger: runner.stepTick)
    }

    // MARK: Antes de empezar

    private var startButton: some View {
        Button {
            runner.start()
        } label: {
            Label("Iniciar reunión", systemImage: "play.fill")
                .font(.headline)
                .frame(maxWidth: .infinity, minHeight: 34)
        }
        .buttonStyle(.glassProminent)
        .controlSize(.large)
        .keyboardShortcut(.return, modifiers: .command)
        .accessibilityHint("Empieza el reloj del primer bloque y avisa a quienes siguen la reunión.")
    }

    // MARK: En curso

    @ViewBuilder
    private func running(_ meeting: Meeting, _ live: MeetingLiveState, now: Date) -> some View {
        let nowMs = PlannerClock.ms(now)
        let leftOpen = MeetingLiveRules.isLeftOpen(meeting, live, now: nowMs)
        let block = SessionRunner.activeBlock(meeting, live)
        let point = SessionRunner.activePoint(meeting, live)
        let clock = SessionAssistant.blockClock(meeting, live, now: nowMs)
        let primary = SessionAssistant.primaryAction(meeting, live)

        GlassEffectContainer(spacing: 12) {
            VStack(alignment: .leading, spacing: 12) {
                if leftOpen {
                    leftOpenBanner(live)
                } else if runner.showsRecordingPrompt {
                    recordingPrompt
                }
                if runner.recorder.isActive {
                    recordingRow
                }

                header(block: block, point: point, clock: clock, leftOpen: leftOpen, live: live, nowMs: nowMs)

                controls(primary: primary, leftOpen: leftOpen, hasPoint: point != nil)
            }
            .padding(16)
            .glassEffect(.regular, in: .rect(cornerRadius: 28))
            .glassEffectID("dock", in: glass)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Controles de la reunión en curso")
    }

    private func header(block: MeetingBlock?, point: MeetingPoint?, clock: SessionAssistant.BlockClock,
                        leftOpen: Bool, live: MeetingLiveState, nowMs: Double) -> some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
            : AnyLayout(HStackLayout(alignment: .center, spacing: 12))
        return layout {
            VStack(alignment: .leading, spacing: 2) {
                Text(block.map { TimeEngine.isBreakBlock($0) ? "Descanso" : $0.displayTitle } ?? "Reunión en curso")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
                if let point {
                    Text(point.displayTitle)
                        .font(.bardoDisplay(.title3))
                        .lineLimit(3)
                } else if runner.isPaused {
                    Text("En pausa")
                        .font(.bardoDisplay(.title3))
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)

            VStack(alignment: typeSize.isAccessibilitySize ? .leading : .trailing, spacing: 2) {
                Text(leftOpen ? "Abierta" : clockValue(clock))
                    .font(.system(.largeTitle, design: .rounded, weight: .semibold))
                    .monospacedDigit()
                    .contentTransition(reduceMotion ? .identity : .numericText(countsDown: clock.mode == .remaining))
                    .foregroundStyle(clock.mode == .overtime ? AnyShapeStyle(.orange) : clock.isWarning ? AnyShapeStyle(.orange) : AnyShapeStyle(.primary))
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                Text(clockCaption(clock, leftOpen: leftOpen))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(leftOpen ? "Reunión abierta desde hace mucho" : clockAccessibility(clock))
            .accessibilityAddTraits(.updatesFrequently)
        }
    }

    private func clockValue(_ clock: SessionAssistant.BlockClock) -> String {
        switch clock.mode {
        case .overtime: "+\(SessionAssistant.formatMsToClock(clock.ms))"
        default: SessionAssistant.formatMsToClock(clock.ms)
        }
    }

    private func clockCaption(_ clock: SessionAssistant.BlockClock, leftOpen: Bool) -> String {
        if leftOpen { return "Sigue abierta" }
        if clock.isPaused { return "En pausa" }
        switch clock.mode {
        case .remaining: return "Quedan"
        case .overtime: return "Tiempo cumplido"
        case .unlimited: return "Sin límite"
        case .elapsed: return "Duración"
        }
    }

    private func clockAccessibility(_ clock: SessionAssistant.BlockClock) -> String {
        let total = Int(clock.ms / 1000)
        let spoken = "\(total / 60) min \(total % 60) s"
        let state = clock.isPaused ? ", en pausa" : ""
        switch clock.mode {
        case .remaining: return "Quedan \(spoken) en el bloque\(state)"
        case .overtime: return "El bloque se pasó \(spoken)\(state)"
        case .unlimited: return "Bloque sin límite, lleva \(spoken)\(state)"
        case .elapsed: return "La reunión lleva \(spoken)\(state)"
        }
    }

    // MARK: Controles

    private func controls(primary: SessionAssistant.PrimaryAction, leftOpen: Bool, hasPoint: Bool) -> some View {
        HStack(spacing: 10) {
            if !leftOpen {
                Button {
                    runner.togglePause()
                } label: {
                    Label(runner.isPaused ? "Reanudar" : "Pausar", systemImage: runner.isPaused ? "play.fill" : "pause.fill")
                        .labelStyle(.iconOnly)
                        .frame(width: 24, height: 30)
                }
                .buttonStyle(.glass)
                .buttonBorderShape(.circle)
                .controlSize(.large)
                .keyboardShortcut("p", modifiers: .command)
                .accessibilityLabel(runner.isPaused ? "Reanudar" : "Pausar")

                if !runner.recorder.isActive {
                    Button {
                        Task { await runner.startRecording() }
                    } label: {
                        Label("Grabar", systemImage: "record.circle")
                            .labelStyle(.iconOnly)
                            .foregroundStyle(.red)
                            .frame(width: 24, height: 30)
                    }
                    .buttonStyle(.glass)
                    .buttonBorderShape(.circle)
                    .controlSize(.large)
                    .disabled(runner.recorder.engine.phase == .opening)
                    .accessibilityLabel("Grabar")
                    .accessibilityHint("Graba el audio de este tema en el iPhone")
                }
            }

            moreMenu(leftOpen: leftOpen, hasPoint: hasPoint)

            if leftOpen {
                Button(role: .destructive) {
                    runner.requestFinish(.finish)
                } label: {
                    Text("Terminar reunión")
                        .font(.headline)
                        .frame(maxWidth: .infinity, minHeight: 30)
                }
                .buttonStyle(.glassProminent)
                .controlSize(.large)
            } else if runner.isPaused {
                Button {
                    runner.resume()
                } label: {
                    Label("Reanudar", systemImage: "play.fill")
                        .font(.headline)
                        .frame(maxWidth: .infinity, minHeight: 30)
                }
                .buttonStyle(.glassProminent)
                .controlSize(.large)
            } else {
                Button {
                    runner.primary()
                } label: {
                    Text(primary.label)
                        .font(.headline)
                        .lineLimit(1)
                        .minimumScaleFactor(0.55)
                        .frame(maxWidth: .infinity, minHeight: 30)
                }
                .buttonStyle(.glassProminent)
                .controlSize(.large)
                .keyboardShortcut(.rightArrow, modifiers: .command)
                .accessibilityHint(primaryHint(primary))
            }
        }
    }

    private func primaryHint(_ primary: SessionAssistant.PrimaryAction) -> String {
        if let point = primary.nextPoint { return "Marca este tema como tratado y pasa a «\(point.displayTitle)»." }
        if let block = primary.nextBlock { return "Pasa a «\(block.displayTitle)»." }
        return "Pide confirmación antes de terminar."
    }

    private func moreMenu(leftOpen: Bool, hasPoint: Bool) -> some View {
        Menu {
            if !leftOpen {
                Section {
                    if hasPoint {
                        Button("Saltar tema", systemImage: "forward") { runner.skipPoint() }
                    }
                    Button("Saltar bloque", systemImage: "forward.end") { runner.skipBlock() }
                }
                Section {
                    Button("Sumar 5 min al bloque", systemImage: "plus.circle") { runner.extendBlock() }
                    if !runner.activeBlockIsUnlimited {
                        Button("Quitar límite de tiempo", systemImage: "infinity") { runner.removeTimeLimit() }
                    }
                }
            }
            Section {
                Button("Anotar acuerdo", systemImage: "checkmark.seal") { captureAgreement() }
            }
            Section {
                Button("Terminar reunión", systemImage: "stop.circle", role: .destructive) { runner.requestFinish(.finish) }
            }
        } label: {
            Label("Más acciones de la reunión", systemImage: "ellipsis")
                .labelStyle(.iconOnly)
                .frame(width: 24, height: 30)
        }
        .buttonStyle(.glass)
        .buttonBorderShape(.circle)
        .controlSize(.large)
        .accessibilityLabel("Más acciones de la reunión")
    }

    // MARK: Grabación

    private var recordingPrompt: some View {
        HStack(spacing: 10) {
            Image(systemName: "mic")
                .foregroundStyle(.tint)
                .accessibilityHidden(true)
            Text("¿Grabar este tema?")
                .font(.subheadline.weight(.medium))
                .frame(maxWidth: .infinity, alignment: .leading)
            Button("Ahora no") { runner.dismissRecordingPrompt() }
                .buttonStyle(.borderless)
                .font(.subheadline)
            Button("Grabar") { Task { await runner.startRecording() } }
                .buttonStyle(.glass)
                .font(.subheadline.weight(.semibold))
        }
    }

    private var recordingRow: some View {
        HStack(spacing: 10) {
            // La forma que muta en rojo mientras graba (SessionDock de la web);
            // en pausa se congela y pasa a gris.
            MorphShape(size: 12, tone: .danger, isPaused: runner.recorder.isPaused)
                .saturation(runner.recorder.isPaused ? 0 : 1)
                .opacity(runner.recorder.isPaused ? 0.6 : 1)
                .animation(.easeInOut(duration: 0.25), value: runner.recorder.isPaused)
            VStack(alignment: .leading, spacing: 0) {
                Text(runner.recorder.isPaused ? "Grabación en pausa" : "Grabando")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(runner.recorder.isPaused ? AnyShapeStyle(.secondary) : AnyShapeStyle(.red))
                Text(runner.recordingName ?? "Grabación")
                    .font(.subheadline)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Text(SessionAssistant.formatMsToClock(runner.recorder.elapsed * 1000))
                .font(.subheadline.monospacedDigit())
                .foregroundStyle(.secondary)
            Button {
                runner.toggleRecordingPause()
            } label: {
                Label(runner.recorder.isPaused ? "Reanudar grabación" : "Pausar grabación",
                      systemImage: runner.recorder.isPaused ? "mic.fill" : "pause")
                    .labelStyle(.iconOnly)
            }
            .buttonStyle(.borderless)
            Button {
                runner.stopRecording()
            } label: {
                Label("Detener y guardar grabación", systemImage: "stop.fill")
                    .labelStyle(.iconOnly)
                    .foregroundStyle(.red)
            }
            .buttonStyle(.borderless)
        }
        .accessibilityElement(children: .contain)
    }

    private func leftOpenBanner(_ live: MeetingLiveState) -> some View {
        Label(MeetingLiveRules.leftOpenNotice(live), systemImage: "exclamationmark.circle")
            .font(.footnote)
            .foregroundStyle(.secondary)
    }
}

// MARK: Nuevo acuerdo

/// «Nuevo acuerdo» (PlannerCaptureModal): el texto, el bloque y un responsable opcional.
struct CaptureAgreementSheet: View {
    let runner: MeetingLiveController
    let blocks: [MeetingBlock]
    let initialBlockID: String?

    @Environment(\.dismiss) private var dismiss
    @State private var content = ""
    @State private var blockID = ""
    @State private var owner: [DiscordMember] = []
    @State private var pickingOwner = false
    @FocusState private var focused: Bool

    private var block: MeetingBlock? { blocks.first { $0.id == blockID } }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Acuerdo", text: $content,
                              prompt: Text("Escribe el acuerdo al que llegaron en «\(block?.displayTitle ?? "este bloque")»…"),
                              axis: .vertical)
                        .lineLimit(3...8)
                        .focused($focused)
                }
                if blocks.count > 1 {
                    Picker("Bloque", selection: $blockID) {
                        ForEach(blocks) { block in
                            Text(block.displayTitle).tag(block.id)
                        }
                    }
                }
                Section {
                    Button {
                        pickingOwner = true
                    } label: {
                        LabeledContent("Responsable (opcional)") {
                            Text(owner.first?.displayName ?? "Elegir responsable")
                                .foregroundStyle(owner.isEmpty ? .secondary : .primary)
                        }
                    }
                    .tint(.primary)
                }
            }
            .navigationTitle("Nuevo acuerdo")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancelar", role: .cancel) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Guardar acuerdo") {
                        runner.captureAgreement(content, owner: owner.first, blockID: blockID)
                        dismiss()
                    }
                    .disabled(content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || block == nil)
                }
            }
            .sheet(isPresented: $pickingOwner) {
                PeoplePickerSheet(title: "Responsable", selection: $owner)
            }
            .onAppear {
                blockID = initialBlockID ?? blocks.first?.id ?? ""
                focused = true
            }
        }
        .presentationDetents([.medium, .large])
    }
}

// MARK: Grabación terminada

/// «Grabación terminada» (RecordingSaveModal): ya está guardada; aquí se nombra o se descarta.
struct MeetingRecordingSavedSheet: View {
    let runner: MeetingLiveController
    let recording: MeetingRecording

    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var confirmingDiscard = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Nombre de la grabación", text: $name)
                        .submitLabel(.done)
                        .onSubmit(save)
                } header: {
                    Text("Nombre de la grabación")
                } footer: {
                    Text("Si cierras esta ventana, se guardará igual.")
                }
                Section {
                    LabeledContent("Duración", value: SessionAssistant.formatMsToClock(recording.durationMs ?? 0))
                    if let origin = [recording.blockTitle, recording.pointTitle].compactMap(plannerNonEmpty).joined(separator: " → ").nilIfEmpty {
                        LabeledContent("Tema", value: origin)
                    }
                }
                Section {
                    Button("Descartar", role: .destructive) { confirmingDiscard = true }
                }
            }
            .navigationTitle("Grabación terminada")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Guardar grabación", action: save)
                }
            }
            .confirmationDialog("¿Descartar esta grabación?", isPresented: $confirmingDiscard, titleVisibility: .visible) {
                Button("Descartar sin guardar", role: .destructive) {
                    runner.discardRecording(recording.id)
                    dismiss()
                }
            } message: {
                Text("Se borrará su audio de este iPhone.")
            }
            .onAppear { name = recording.displayName }
        }
        .presentationDetents([.medium])
        .interactiveDismissDisabled(false)
    }

    private func save() {
        runner.renameRecording(recording.id, to: name.isEmpty ? recording.displayName : name, saving: true)
        dismiss()
    }
}

private extension String {
    var nilIfEmpty: String? { isEmpty ? nil : self }
}

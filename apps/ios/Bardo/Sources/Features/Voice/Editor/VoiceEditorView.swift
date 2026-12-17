import SwiftUI

/// Editor de audio de una nota (ExcerptEditor.jsx): selecciona un tramo en la
/// onda, divide, quita, recorta, reemplaza, omite silencios, escucha la
/// selección y guarda el resultado como una nota nueva. La original no cambia.
struct VoiceEditorView: View {
    let note: VoiceNote

    @Environment(VoiceLibrary.self) private var library
    @Environment(\.dismiss) private var dismiss
    @State private var model: VoiceEditorModel
    @State private var replacing = false
    @FocusState private var nameFocused: Bool

    init(note: VoiceNote) {
        self.note = note
        _model = State(initialValue: VoiceEditorModel(note: note))
    }

    var body: some View {
        Group {
            switch model.phase {
            case .loading:
                // Esqueleto con la forma del editor: nombre, herramientas y onda.
                ScrollView {
                    VStack(alignment: .leading, spacing: 20) {
                        RoundedRectangle(cornerRadius: 12).fill(.fill.tertiary).frame(height: 44)
                        HStack(spacing: 8) {
                            ForEach(0..<3, id: \.self) { _ in
                                Capsule().fill(.fill.tertiary).frame(height: 36)
                            }
                        }
                        RoundedRectangle(cornerRadius: 12).fill(.fill.tertiary).frame(height: 160)
                        Capsule().fill(.fill.tertiary).frame(height: 28)
                    }
                    .padding()
                    .frame(maxWidth: 760)
                    .frame(maxWidth: .infinity)
                    .skeleton(label: "Preparando la forma de onda…")
                }
                .scrollDisabled(true)
                .transition(.opacity)
            case .failed:
                ContentUnavailableView {
                    Label("No pudimos abrir este audio para recortarlo. Puedes descargar la nota original.", systemImage: "waveform.slash")
                } actions: {
                    ShareLink(item: VoiceNoteTransfer(note: note, library: library),
                              preview: SharePreview(note.name, image: Image(systemName: "waveform"))) {
                        Label("Descargar audio", systemImage: "square.and.arrow.down")
                    }
                    .buttonStyle(.bordered)
                }
            case .ready:
                editor
            }
        }
        .animation(.smooth(duration: 0.3), value: model.phase)
        .navigationTitle("Editar audio")
        .navigationSubtitle(note.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { toolbar }
        .task {
            library.player.pause()
            let url = try? await library.audioURL(for: note.id)
            await model.load(url: url)
        }
        .onDisappear { model.stopPreview() }
        .sheet(isPresented: $replacing) {
            VoiceReplacementSheet(selectionLabel: selectionLabel) { clip in
                Task { await model.replaceSelection(with: clip) }
            }
        }
        .onChange(of: model.status) { _, text in
            if let text { AccessibilityNotification.Announcement(text).post() }
        }
        .onChange(of: model.error) { _, text in
            if let text { AccessibilityNotification.Announcement(text).post() }
        }
        .sensoryFeedback(.impact(weight: .light), trigger: model.marks.count) { old, new in new > old }
        .sensoryFeedback(.success, trigger: model.status)
        .sensoryFeedback(.error, trigger: model.error) { _, new in new != nil }
        .interactiveDismissDisabled(model.isSaving)
        .navigationBarBackButtonHidden(model.isSaving)
    }

    private var selectionLabel: String {
        "\(clock(model.start)) – \(clock(model.end))"
    }

    private func clock(_ seconds: Double) -> String {
        VoiceFormat.excerptClock(tenths: Int((seconds * 10).rounded(.toNearestOrAwayFromZero)))
    }

    // MARK: Barra

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        ToolbarItemGroup(placement: .topBarTrailing) {
            Button {
                model.undo()
            } label: {
                Label("Deshacer", systemImage: "arrow.uturn.backward")
            }
            .disabled(!model.canUndo || model.isWorking || model.isSaving)
            .keyboardShortcut("z", modifiers: .command)
            Button {
                model.redo()
            } label: {
                Label("Rehacer", systemImage: "arrow.uturn.forward")
            }
            .disabled(!model.canRedo || model.isWorking || model.isSaving)
            .keyboardShortcut("z", modifiers: [.command, .shift])
        }
        ToolbarSpacer(.fixed, placement: .topBarTrailing)
        ToolbarItem(placement: .confirmationAction) {
            if model.isSaving {
                ProgressView()
                    .accessibilityLabel(model.saveTitle)
            } else {
                Button(model.saveTitle, systemImage: "checkmark", role: .confirm) {
                    nameFocused = false
                    Task {
                        if await model.save(in: library) != nil { dismiss() }
                    }
                }
                .disabled(!model.canSave)
            }
        }
    }

    // MARK: Editor

    private var editor: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                nameField
                tools
                EditorTimeline(model: model)
                previewControls
                messages
            }
            .padding()
            .frame(maxWidth: 760)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .disabled(model.isSaving)
        .background {
            // Cmd-Y también rehace, como en la web.
            Button("Rehacer") { model.redo() }
                .keyboardShortcut("y", modifiers: .command)
                .disabled(!model.canRedo || model.isWorking || model.isSaving)
                .hidden()
                .accessibilityHidden(true)
        }
    }

    private var nameField: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(model.nameLabel)
                .font(.subheadline.weight(.medium))
            // Campo agrupado del sistema (no un recuadro negro en modo oscuro).
            NameField(title: LocalizedStringKey(model.nameLabel), text: $model.name, maxLength: 120, focus: $nameFocused)
                .accessibilityLabel(model.nameLabel)
                .padding(.horizontal, 14)
                .frame(minHeight: 44)
                .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 12))
            if model.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                Text("Escribe un nombre para guardar.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
    }

    private var tools: some View {
        VStack(alignment: .leading, spacing: 12) {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) { toolButtons }
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 140), spacing: 8)], spacing: 8) { toolButtons }
            }
            Toggle(isOn: Binding(get: { model.skipSilence }, set: { value in Task { await model.setSkipSilence(value) } })) {
                Text("Omitir silencios")
                Text("Quita las pausas largas al escuchar y al guardar.")
            }
        }
        .disabled(model.isWorking)
    }

    @ViewBuilder
    private var toolButtons: some View {
        Button {
            model.splitting.toggle()
        } label: {
            Label("Dividir", systemImage: "scissors")
                .frame(maxWidth: .infinity)
        }
        .buttonStyle(.bordered)
        .tint(model.splitting ? .accentColor : nil)
        .accessibilityAddTraits(model.splitting ? .isSelected : [])
        .accessibilityHint("Divide la pista donde pulses")
        Button {
            model.stopPreview()
            model.splitting = false
            replacing = true
        } label: {
            Label("Reemplazar", systemImage: "arrow.triangle.2.circlepath")
                .frame(maxWidth: .infinity)
        }
        .buttonStyle(.bordered)
        .disabled(!model.isValidSelection)
        Button {
            Task { await model.removeSelection() }
        } label: {
            Label("Quitar tramo", systemImage: "trash")
                .frame(maxWidth: .infinity)
        }
        .buttonStyle(.bordered)
        .disabled(!model.isPartial)
    }

    private var previewControls: some View {
        HStack(spacing: 12) {
            Button {
                Task { await model.togglePreview() }
            } label: {
                Label(model.isPreviewing ? "Detener selección" : "Escuchar selección",
                      systemImage: model.isPreviewing ? "stop.fill" : "play.fill")
                    .labelStyle(.iconOnly)
                    .frame(width: 28, height: 28)
            }
            .buttonStyle(.glassProminent)
            .buttonBorderShape(.circle)
            .disabled(!model.isValidSelection)
            Button {
                Task { await model.trimToSelection() }
            } label: {
                Label("Recortar", systemImage: "crop")
            }
            .buttonStyle(.bordered)
            .disabled(!model.isPartial)
            Spacer(minLength: 8)
            if model.isValidSelection {
                Text(model.clockLabel)
                    .font(.title3.monospacedDigit().weight(.medium))
                    .accessibilityLabel(model.isPreviewing ? "Tiempo transcurrido del extracto" : "Duración del extracto")
                    .accessibilityValue(model.clockLabel)
            }
        }
    }

    @ViewBuilder
    private var messages: some View {
        if model.phase == .ready, !model.isValidSelection {
            Label(VoiceEditorModel.invalidSelection, systemImage: "exclamationmark.triangle")
                .font(.subheadline)
                .foregroundStyle(.red)
        }
        if model.splitting {
            Label("Pulsa sobre la onda donde quieras dividir.", systemImage: "hand.tap")
                .font(.subheadline)
                .foregroundStyle(.secondary)
        }
        if let status = model.status {
            Text(status)
                .font(.subheadline)
                .foregroundStyle(.secondary)
        }
        if model.isWorking {
            ProgressView()
        }
        if let error = model.error {
            Label(error, systemImage: "exclamationmark.triangle")
                .font(.subheadline)
                .foregroundStyle(.red)
        }
    }
}

// MARK: Línea de tiempo

/// Onda con zoom (regla, divisiones, selección y cabezal), vista general con
/// la ventana visible y control para ir a un punto de la grabación.
private struct EditorTimeline: View {
    @Bindable var model: VoiceEditorModel

    @State private var scroll = ScrollPosition(edge: .leading)
    @State private var visibleWidth: CGFloat = 1
    @State private var scrollFraction: Double = 0
    @State private var zoomAnchor: Double = 0.5
    @State private var pinchBase: Double?
    @FocusState private var trackFocused: Bool

    private var contentWidth: CGFloat { visibleWidth * model.zoom }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            track
            overview
        }
        .onChange(of: model.zoom) { _, _ in
            let target = zoomAnchor * contentWidth - visibleWidth / 2
            scroll.scrollTo(x: max(0, min(target, contentWidth - visibleWidth)))
        }
        .onChange(of: model.splitting) { _, splitting in
            if splitting { trackFocused = true }
        }
    }

    // MARK: Onda con zoom

    private var track: some View {
        ScrollView(.horizontal) {
            WaveTrack(model: model, width: contentWidth)
                .frame(width: contentWidth, height: 150)
        }
        .scrollPosition($scroll)
        .scrollIndicators(model.zoom > 1 ? .visible : .hidden)
        .scrollDisabled(model.zoom <= 1)
        .frame(height: 150)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { visibleWidth = max($0, 1) }
        .onScrollGeometryChange(for: Double.self) { geometry in
            let travel = geometry.contentSize.width - geometry.containerSize.width
            return travel > 0 ? geometry.contentOffset.x / travel : 0
        } action: { _, fraction in
            scrollFraction = fraction
        }
        .simultaneousGesture(
            MagnifyGesture()
                .onChanged { value in
                    if pinchBase == nil { pinchBase = model.zoom }
                    let next = (pinchBase ?? model.zoom) * value.magnification
                    let stepped = pow(2, (log2(max(next, 1))).rounded())
                    if stepped != model.zoom { changeZoom(stepped) }
                }
                .onEnded { _ in pinchBase = nil }
        )
        .focusable(model.splitting)
        .focused($trackFocused)
        .onKeyPress(keys: [.leftArrow, .rightArrow, .return, .space, .escape]) { press in
            guard model.splitting else { return .ignored }
            switch press.key {
            case .escape: model.splitting = false
            case .leftArrow: model.nudgeCursor(by: -0.1)
            case .rightArrow: model.nudgeCursor(by: 0.1)
            default: model.splitAtCursor()
            }
            return .handled
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(model.splitting ? "Dividir activo. Usa las flechas y pulsa Intro para dividir." : "Línea de tiempo. Arrastra sobre la onda para seleccionar un tramo.")
        .accessibilityAction(named: "Dividir en el cursor") { model.splitAtCursor() }
        .accessibilityAction(named: "Seleccionar todo") { model.selectAll() }
    }

    private func changeZoom(_ next: Double) {
        let partial = model.isPartial && model.duration > 0
        zoomAnchor = partial
            ? (model.start + model.end) / (2 * model.duration)
            : (scrollFraction * Double(contentWidth - visibleWidth) + Double(visibleWidth) / 2) / Double(max(contentWidth, 1))
        model.setZoom(next)
    }

    // MARK: Vista general

    private var overview: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 4) {
                Image(systemName: "magnifyingglass")
                    .foregroundStyle(.secondary)
                    .accessibilityHidden(true)
                Button {
                    changeZoom(model.zoom / 2)
                } label: {
                    Label("Alejar línea de tiempo", systemImage: "minus")
                        .labelStyle(.iconOnly)
                }
                .disabled(model.zoom <= VoiceEditorRules.zoomRange.lowerBound)
                Text("×\(Int(model.zoom))")
                    .font(.footnote.monospacedDigit())
                    .foregroundStyle(.secondary)
                    .accessibilityLabel("Zoom")
                    .accessibilityValue("\(Int(model.zoom)) por")
                Button {
                    changeZoom(model.zoom * 2)
                } label: {
                    Label("Acercar línea de tiempo", systemImage: "plus")
                        .labelStyle(.iconOnly)
                }
                .disabled(model.zoom >= VoiceEditorRules.zoomRange.upperBound)
                Spacer()
                Button("Seleccionar todo") { model.selectAll() }
                    .font(.subheadline)
            }
            .buttonStyle(.borderless)
            OverviewWave(model: model, viewport: model.zoom > 1
                         ? (VoiceEditorRules.viewportOffset(scrollFraction: scrollFraction, zoom: model.zoom), 1 / model.zoom)
                         : nil)
                .frame(height: 44)
            Slider(value: Binding(get: { model.playhead }, set: { value in
                       centerScroll(on: value)
                       Task { await model.seek(to: value) }
                   }),
                   in: 0...max(model.duration, 0.1)) {
                Text("Ir a un punto de la grabación")
            }
            .accessibilityValue(VoiceFormat.timelineLabel(model.playhead))
        }
    }

    private func centerScroll(on time: Double) {
        guard model.zoom > 1, model.duration > 0 else { return }
        let target = time / model.duration * contentWidth - visibleWidth / 2
        scroll.scrollTo(x: max(0, min(target, contentWidth - visibleWidth)))
    }
}

/// La onda ampliada: regla, selección, barras, divisiones, cabezal y manijas.
/// Sin zoom, arrastrar selecciona; con zoom, el dedo desplaza y se usan las
/// manijas. Un toque elige el tramo entre divisiones o divide (modo Dividir).
private struct WaveTrack: View {
    @Bindable var model: VoiceEditorModel
    let width: CGFloat

    @State private var gesture: (time: Double, x: CGFloat, dragged: Bool)?

    var body: some View {
        GeometryReader { proxy in
            ZStack(alignment: .topLeading) {
                canvas
                    .gesture(pointerGesture, including: model.zoom <= 1 ? .all : .subviews)
                    .simultaneousGesture(tapGesture, including: model.zoom > 1 ? .all : .subviews)
                if !model.splitting {
                    handle(isStart: true, height: proxy.size.height)
                    handle(isStart: false, height: proxy.size.height)
                }
            }
            .coordinateSpace(.named("wave"))
        }
    }

    private func time(at x: CGFloat) -> Double {
        min(max(Double(x / max(width, 1)), 0), 1) * model.duration
    }

    private func x(for time: Double) -> CGFloat {
        model.duration > 0 ? CGFloat(time / model.duration) * width : 0
    }

    /// Como los eventos de puntero de la web: tocar, arrastrar y soltar.
    private var pointerGesture: some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .local)
            .onChanged { value in
                let now = time(at: value.location.x)
                if gesture == nil {
                    gesture = (time(at: value.startLocation.x), value.startLocation.x, false)
                    model.beginGesture(at: gesture!.time)
                }
                guard var active = gesture else { return }
                model.moveCursor(to: now)
                if model.splitting { return }
                if !active.dragged, abs(value.location.x - active.x) < 4 { return }
                active.dragged = true
                gesture = active
                model.select(from: active.time, to: now)
            }
            .onEnded { value in
                let active = gesture
                gesture = nil
                guard let active else { return }
                let now = time(at: value.location.x)
                if model.splitting {
                    model.split(at: now)
                } else if active.dragged {
                    model.endDrag()
                } else {
                    model.tap(at: now)
                }
            }
    }

    private var tapGesture: some Gesture {
        SpatialTapGesture().onEnded { value in
            model.tap(at: time(at: value.location.x))
        }
    }

    private var canvas: some View {
        Canvas { context, size in
            let rulerHeight: CGFloat = 18
            let waveTop = rulerHeight + 4
            let waveHeight = size.height - waveTop
            // Regla.
            let ruler = VoiceTimeline.rulerTicks(duration: model.duration, zoom: model.zoom)
            for tick in ruler.ticks {
                let tx = x(for: tick)
                context.fill(Path(CGRect(x: tx, y: rulerHeight - 6, width: 1, height: 6)), with: .style(.secondary))
                context.draw(Text(VoiceFormat.timelineLabel(tick)).font(.caption2).foregroundStyle(.secondary),
                             at: CGPoint(x: tx + 3, y: 0), anchor: .topLeading)
            }
            context.draw(Text(VoiceFormat.timelineLabel(model.duration)).font(.caption2).foregroundStyle(.secondary),
                         at: CGPoint(x: size.width - 2, y: 0), anchor: .topTrailing)
            // Selección.
            let partial = model.isPartial
            let selection = CGRect(x: x(for: model.start), y: waveTop,
                                   width: max(1, x(for: model.end) - x(for: model.start)), height: waveHeight)
            if partial {
                context.fill(Path(roundedRect: selection, cornerRadius: 6), with: .style(.tint.opacity(0.16)))
            }
            // Barras.
            let peaks = model.peaks
            if !peaks.isEmpty {
                let barCount = max(1, min(peaks.count, Int(size.width / 3)))
                let barWidth = size.width / CGFloat(barCount)
                for bar in 0..<barCount {
                    let from = bar * peaks.count / barCount
                    let to = max(from + 1, (bar + 1) * peaks.count / barCount)
                    let peak = peaks[from..<min(to, peaks.count)].max() ?? 0
                    let barHeight = max(2, waveHeight * CGFloat(peak) * 0.9)
                    let center = CGFloat(bar) * barWidth + barWidth / 2
                    let inside = !partial || (center >= selection.minX && center <= selection.maxX)
                    let rect = CGRect(x: CGFloat(bar) * barWidth + 0.5, y: waveTop + (waveHeight - barHeight) / 2,
                                      width: max(1, barWidth - 1), height: barHeight)
                    context.fill(Path(roundedRect: rect, cornerRadius: 1), with: inside ? .style(.tint) : .style(.secondary.opacity(0.5)))
                }
            }
            // Divisiones.
            for mark in model.marks {
                let mx = x(for: mark)
                var path = Path()
                path.move(to: CGPoint(x: mx, y: waveTop))
                path.addLine(to: CGPoint(x: mx, y: size.height))
                context.stroke(path, with: .style(.orange), style: StrokeStyle(lineWidth: 2, dash: [4, 3]))
            }
            // Cabezal.
            let px = x(for: model.playhead)
            context.fill(Path(CGRect(x: px - 1, y: waveTop, width: 2, height: waveHeight)),
                         with: model.isPreviewing ? .color(.red) : .style(.primary.opacity(0.7)))
        }
        .contentShape(.rect)
        .accessibilityHidden(true)
    }

    private func handle(isStart: Bool, height: CGFloat) -> some View {
        let value = isStart ? model.start : model.end
        return Capsule()
            .fill(.tint)
            .frame(width: 6, height: height - 30)
            .frame(width: 44, height: height - 22)
            .contentShape(.rect)
            .offset(x: x(for: value) - 22, y: 22)
            .highPriorityGesture(
                DragGesture(minimumDistance: 0, coordinateSpace: .named("wave"))
                    .onChanged { drag in
                        let t = time(at: drag.location.x)
                        if isStart { model.setStart(t) } else { model.setEnd(t) }
                    }
            )
            .accessibilityElement()
            .accessibilityLabel(isStart ? "Ajustar inicio" : "Ajustar fin")
            .accessibilityValue(String(format: "%.1f segundos", value))
            .accessibilityAdjustableAction { direction in
                // VoiceOver: pasos de 0,1 s (las flechas con Mayúsculas de la web).
                let step = direction == .increment ? 0.1 : -0.1
                if isStart { model.setStart(model.start + step) } else { model.setEnd(model.end + step) }
            }
    }
}

/// La nota entera: selección, cabezal, ventana visible con zoom y asas para
/// ajustar el inicio y el fin sin desplazar la onda ampliada.
private struct OverviewWave: View {
    @Bindable var model: VoiceEditorModel
    /// (inicio, ancho) de la ventana visible, en fracciones.
    let viewport: (Double, Double)?

    @State private var width: CGFloat = 1

    var body: some View {
        ZStack(alignment: .topLeading) {
            Canvas { context, size in
                let peaks = model.peaks
                guard !peaks.isEmpty, model.duration > 0 else { return }
                let bars = max(1, min(peaks.count, Int(size.width / 2)))
                let barWidth = size.width / CGFloat(bars)
                let start = CGFloat(model.start / model.duration) * size.width
                let end = CGFloat(model.end / model.duration) * size.width
                for bar in 0..<bars {
                    let from = bar * peaks.count / bars
                    let to = max(from + 1, (bar + 1) * peaks.count / bars)
                    let peak = peaks[from..<min(to, peaks.count)].max() ?? 0
                    let h = max(1.5, size.height * CGFloat(peak) * 0.85)
                    let center = CGFloat(bar) * barWidth + barWidth / 2
                    let rect = CGRect(x: CGFloat(bar) * barWidth, y: (size.height - h) / 2, width: max(1, barWidth - 0.5), height: h)
                    context.fill(Path(rect), with: center >= start && center <= end ? .style(.tint) : .style(.secondary.opacity(0.45)))
                }
                let selection = CGRect(x: start, y: 0, width: max(1, end - start), height: size.height)
                context.stroke(Path(roundedRect: selection, cornerRadius: 4), with: .style(.tint), lineWidth: 1.5)
                if let viewport {
                    let rect = CGRect(x: CGFloat(viewport.0) * size.width, y: 1, width: CGFloat(viewport.1) * size.width, height: size.height - 2)
                    context.stroke(Path(roundedRect: rect, cornerRadius: 4), with: .style(.primary.opacity(0.6)), lineWidth: 1)
                }
                let px = CGFloat(model.playhead / model.duration) * size.width
                context.fill(Path(CGRect(x: px - 1, y: 0, width: 2, height: size.height)),
                             with: model.isPreviewing ? .color(.red) : .style(.primary.opacity(0.7)))
            }
            if !model.splitting {
                grip(isStart: true)
                grip(isStart: false)
            }
        }
        .background(.fill.quaternary, in: .rect(cornerRadius: 6))
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = max($0, 1) }
        .coordinateSpace(.named("overview"))
        .accessibilityHidden(true)
    }

    private func grip(isStart: Bool) -> some View {
        let value = isStart ? model.start : model.end
        let x = model.duration > 0 ? CGFloat(value / model.duration) * width : 0
        return Image(systemName: isStart ? "chevron.compact.left" : "chevron.compact.right")
            .font(.caption.weight(.bold))
            .foregroundStyle(.tint)
            .frame(width: 32, height: 44)
            .contentShape(.rect)
            .offset(x: x - 16)
            .gesture(
                DragGesture(minimumDistance: 0, coordinateSpace: .named("overview"))
                    .onChanged { drag in
                        let t = min(max(Double(drag.location.x / width), 0), 1) * model.duration
                        if isStart { model.setStart(t) } else { model.setEnd(t) }
                    }
            )
    }
}

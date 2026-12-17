import SwiftUI

/// Detalle de una nota de voz (NoteDetail de la web): datos, reproductor con
/// onda real, acciones (editar, copiar para documento, compartir, cambiar
/// nombre, eliminar) y transcripción hecha en el dispositivo.
struct VoiceNoteDetailView: View {
    let note: VoiceNote

    @Environment(VoiceLibrary.self) private var library
    @Environment(DocsStore.self) private var docs: DocsStore?
    @Environment(\.dismiss) private var dismiss

    @State private var editing = false
    @State private var deleting = false
    /// Nombre en la barra, editable en el lugar con «Cambiar nombre».
    @State private var title = ""

    /// La versión al día (tras cambiar el nombre o transcribir).
    private var current: VoiceNote { library.note(id: note.id) ?? note }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                header
                VoiceNotePlayerSection(note: current)
                VoiceTranscriptSection(note: current, docs: docs)
            }
            .padding()
            .frame(maxWidth: 640, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        // El nombre es el título de la barra y se cambia en el lugar, como un
        // documento en Archivos o Pages: «Cambiar nombre» (RenameButton) en el
        // menú del título o en «Opciones de la nota».
        .navigationTitle($title)
        .onChange(of: current.name, initial: true) { _, name in title = name }
        // Se guarda al terminar de escribir (no en cada letra). Vacío: vuelve el anterior.
        .task(id: title) { await commitTitle() }
        .navigationBarTitleDisplayMode(.inline)
        .toolbarRole(.editor)
        .toolbarTitleMenu {
            RenameButton()
            ShareLink(item: VoiceNoteTransfer(note: current, library: library),
                      preview: SharePreview(current.name, image: Image(systemName: "waveform"))) {
                Label("Compartir audio", systemImage: "square.and.arrow.up")
            }
        }
        .toolbar { toolbar }
        .navigationDestination(isPresented: $editing) {
            VoiceEditorView(note: current)
        }
        .confirmationDialog("¿Eliminar esta nota?", isPresented: $deleting, titleVisibility: .visible) {
            Button("Eliminar nota", role: .destructive) {
                Task {
                    if await library.delete(current) { dismiss() }
                }
            }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text("Se eliminará «\(current.name)» de este dispositivo. Los documentos que la usan perderán acceso a este audio.")
        }
        .toastHost()
    }

    // MARK: Encabezado

    private func commitTitle() async {
        guard title != current.name else { return }
        try? await Task.sleep(for: .milliseconds(600))
        guard !Task.isCancelled else { return }
        let next = String(title.trimmingCharacters(in: .whitespacesAndNewlines).prefix(120))
        guard !next.isEmpty else {
            // Sin nombre no se guarda; si sigue vacío un rato, vuelve el anterior.
            try? await Task.sleep(for: .seconds(2))
            if !Task.isCancelled { title = current.name }
            return
        }
        guard next != current.name else { return }
        let saved = await library.rename(current, to: next)
        if !saved { title = current.name }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(meta)
                .font(.subheadline)
                .foregroundStyle(.secondary)
            if let excerpt = current.excerptOf {
                Label {
                    Text("De «\(excerpt.name)» · \(VoiceFormat.clock(ms: excerpt.startMs))–\(VoiceFormat.clock(ms: excerpt.endMs))")
                } icon: {
                    Image(systemName: "scissors")
                        .accessibilityHidden(true)
                }
                .font(.footnote)
                .foregroundStyle(.secondary)
            }
            if current.recovered {
                Label("Recuperada de una grabación interrumpida", systemImage: "arrow.uturn.backward.circle")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
    }

    /// «11 dic 2026 · Micrófono».
    private var meta: String {
        [BardoDates.dayMonthYear(current.createdAt), current.sourcesLabel.isEmpty ? nil : current.sourcesLabel]
            .compactMap { $0 }
            .joined(separator: " · ")
    }

    // MARK: Acciones

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        ToolbarItemGroup(placement: .primaryAction) {
            Button {
                library.player.pause()
                editing = true
            } label: {
                Label("Editar audio", systemImage: "scissors")
            }
            Button {
                library.copyReference(current)
            } label: {
                Label("Copiar para documento", systemImage: "doc.on.clipboard")
            }
            Menu {
                ShareLink(item: VoiceNoteTransfer(note: current, library: library),
                          preview: SharePreview(current.name, image: Image(systemName: "waveform"))) {
                    Label("Compartir audio", systemImage: "square.and.arrow.up")
                }
                RenameButton()
                Divider()
                Button(role: .destructive) {
                    deleting = true
                } label: {
                    Label("Eliminar nota", systemImage: "trash")
                }
            } label: {
                Label("Opciones de la nota", systemImage: "ellipsis")
            }
        }
    }
}

// MARK: Reproductor

/// Reproductor del detalle (NotePlayer de la web) sobre el reproductor único.
struct VoiceNotePlayerSection: View {
    let note: VoiceNote

    @Environment(VoiceLibrary.self) private var library
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .title) private var playSize: CGFloat = 64

    @State private var state: LoadPhase = .loading
    @State private var peaks: [Float]?

    enum LoadPhase: Equatable {
        case loading, ready, missing, unreadable
    }

    private var player: VoicePlayer { library.player }
    private var isMine: Bool { player.isCurrent(note.id) }
    private var duration: TimeInterval { isMine && player.duration > 0 ? player.duration : note.durationMs / 1000 }
    private var time: TimeInterval { isMine ? player.currentTime : 0 }
    private var failure: String? { isMine ? player.failure : nil }

    var body: some View {
        VStack(spacing: 20) {
            switch state {
            case .loading:
                // Esqueleto del reproductor: onda, barra y botón en su lugar.
                VStack(spacing: 20) {
                    RoundedRectangle(cornerRadius: 8)
                        .fill(.fill.tertiary)
                        .frame(height: 64)
                    Capsule()
                        .fill(.fill.tertiary)
                        .frame(height: 6)
                    Circle()
                        .fill(.fill.tertiary)
                        .frame(width: playSize, height: playSize)
                }
                .skeleton(label: "Cargando audio…")
                .transition(.opacity)
            case .missing:
                ContentUnavailableView("El audio no está disponible en este dispositivo.", systemImage: "waveform.slash")
            case .unreadable:
                ContentUnavailableView("No pudimos leer el audio de este dispositivo.", systemImage: "exclamationmark.triangle")
            case .ready:
                ready
            }
        }
        .animation(.smooth(duration: 0.3), value: state)
        .task(id: note.id) { await load() }
        .onDisappear { if isMine { player.pause() } }
        .sensoryFeedback(.selection, trigger: player.rate)
    }

    @ViewBuilder
    private var ready: some View {
        if let peaks {
            SeekableWaveform(peaks: peaks, progress: duration > 0 ? time / duration : 0, height: 64) { fraction in
                seek(to: fraction * duration)
            }
        }
        VStack(spacing: 6) {
            Slider(value: Binding(get: { min(time, duration) }, set: { seek(to: $0) }), in: 0...max(duration, 0.1)) {
                Text("Posición de reproducción")
            }
            .disabled(failure != nil)
            .accessibilityValue("\(VoiceFormat.clock(seconds: time)) de \(VoiceFormat.clock(seconds: duration))")
            HStack {
                Text(VoiceFormat.clock(seconds: time))
                Spacer()
                Text(VoiceFormat.clock(seconds: duration))
            }
            .font(.footnote)
            .monospacedDigit()
            .foregroundStyle(.secondary)
            .accessibilityHidden(true)
        }
        transport
        speedMenu
            .frame(maxWidth: .infinity)
        if let failure {
            Label(failure, systemImage: "exclamationmark.triangle")
                .font(.footnote)
                .foregroundStyle(.red)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var transport: some View {
        HStack(spacing: typeSize.isAccessibilitySize ? 16 : 36) {
            Button {
                ensureLoaded()
                player.skip(by: -5)
            } label: {
                Label("Retroceder 5 segundos", systemImage: "gobackward.5")
                    .labelStyle(.iconOnly)
                    .font(.title2)
            }
            .buttonStyle(.borderless)

            Button {
                ensureLoaded()
                player.toggle()
            } label: {
                Image(systemName: isMine && player.isPlaying ? "pause.fill" : "play.fill")
                    .font(.title)
                    .contentTransition(.symbolEffect(.replace))
                    .frame(width: min(playSize, 112), height: min(playSize, 112))
            }
            .buttonStyle(.glassProminent)
            .buttonBorderShape(.circle)
            .accessibilityLabel(isMine && player.isPlaying ? "Pausar audio" : "Reproducir audio")

            Button {
                ensureLoaded()
                player.skip(by: 5)
            } label: {
                Label("Avanzar 5 segundos", systemImage: "goforward.5")
                    .labelStyle(.iconOnly)
                    .font(.title2)
            }
            .buttonStyle(.borderless)
        }
        .disabled(failure != nil)
        .frame(maxWidth: .infinity)
    }

    private var speedMenu: some View {
        Menu {
            Picker("Velocidad de reproducción", selection: Binding(get: { player.rate }, set: { player.setRate($0) })) {
                ForEach(VoiceFormat.librarySpeeds, id: \.self) { speed in
                    Text(VoiceFormat.speedLabel(speed)).tag(speed)
                }
            }
        } label: {
            Label(VoiceFormat.speedLabel(player.rate), systemImage: "gauge.with.dots.needle.67percent")
                .monospacedDigit()
        }
        .buttonStyle(.bordered)
        .buttonBorderShape(.capsule)
        .accessibilityLabel("Velocidad de reproducción")
        .accessibilityValue(VoiceFormat.speedLabel(player.rate))
    }

    @State private var url: URL?

    private func load() async {
        do {
            guard let url = try await library.audioURL(for: note.id) else {
                state = .missing
                return
            }
            self.url = url
            state = .ready
            ensureLoaded()
            peaks = await library.peaks(for: note.id)
        } catch {
            state = .unreadable
        }
    }

    /// El reproductor es único: si otra nota sonaba, esta la reemplaza.
    private func ensureLoaded() {
        guard let url, !isMine else { return }
        player.load(id: note.id, url: url, title: note.name, knownDuration: note.durationMs / 1000)
    }

    private func seek(to seconds: TimeInterval) {
        ensureLoaded()
        player.seek(to: seconds)
    }
}

// MARK: Transcripción

/// Transcripción en el dispositivo: leerla, copiarla, transcribir y crear un
/// documento con ella (el audio no viaja a la web; el texto sí).
struct VoiceTranscriptSection: View {
    let note: VoiceNote
    let docs: DocsStore?

    @Environment(VoiceLibrary.self) private var library
    @State private var creating = false
    @State private var createdDocumentID: String?
    @State private var createError: String?

    private var transcript: String? {
        guard let text = note.transcript?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
        return text
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Transcripción")
                .font(.headline)
                .accessibilityAddTraits(.isHeader)
            if let transcript {
                Text(transcript)
                    .font(.body)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                actions(transcript)
            } else {
                missing
            }
        }
    }

    @ViewBuilder
    private var missing: some View {
        switch library.transcriptions[note.id] {
        case .preparingModel:
            ProgressView("Descargando el modelo de dictado en español…")
        case .running:
            ProgressView("Transcribiendo en este dispositivo…")
        case .failed(let message):
            Text(message)
                .font(.subheadline)
                .foregroundStyle(.red)
            transcribeButton("Volver a intentar")
        case nil:
            Text("Transcribe la nota para leerla, buscarla y llevar el texto a tus documentos. Se hace en este dispositivo.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
            transcribeButton("Transcribir")
        }
    }

    private func transcribeButton(_ title: String) -> some View {
        Button {
            Task { await library.transcribe(note.id) }
        } label: {
            Label(title, systemImage: "text.bubble")
        }
        .buttonStyle(.bordered)
    }

    private func actions(_ transcript: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            ViewThatFits(in: .horizontal) {
                HStack { actionButtons(transcript) }
                VStack(alignment: .leading) { actionButtons(transcript) }
            }
            if let createdDocumentID {
                NavigationLink(value: ChannelDestination.document(createdDocumentID)) {
                    Label("Abrir documento", systemImage: "doc.text")
                }
            }
            if let createError {
                Text(createError)
                    .font(.footnote)
                    .foregroundStyle(.red)
            }
        }
    }

    @ViewBuilder
    private func actionButtons(_ transcript: String) -> some View {
        Button {
            UIPasteboard.general.string = transcript
            library.post("Transcripción copiada.", style: .success)
        } label: {
            Label("Copiar texto", systemImage: "doc.on.doc")
        }
        .buttonStyle(.bordered)
        if let docs {
            Button {
                Task { await createDocument(docs, transcript: transcript) }
            } label: {
                Label(creating ? "Creando…" : "Crear documento", systemImage: "doc.badge.plus")
            }
            .buttonStyle(.bordered)
            .disabled(creating)
        }
    }

    private func createDocument(_ docs: DocsStore, transcript: String) async {
        creating = true
        createError = nil
        defer { creating = false }
        let markdown = VoiceTranscriptDocument.markdown(note: note, transcript: transcript)
        do {
            let document = try await docs.createDocument(title: note.name, markdown: markdown, personal: true)
            createdDocumentID = document.id
            library.post("Documento creado en tus documentos.")
        } catch {
            createError = (error as? LocalizedError)?.errorDescription ?? "No se pudo crear el documento."
        }
    }
}

/// Documento a partir de una transcripción: la nota (que suena en este
/// dispositivo) y el texto, que sí ven todos.
enum VoiceTranscriptDocument {
    static func markdown(note: VoiceNote, transcript: String) -> String {
        let paragraphs = transcript
            .components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
            .joined(separator: "\n\n")
        return """
        \(VoiceNoteReference(note).markdown)

        \(paragraphs)
        """
    }
}

#if DEBUG
#Preview("Nota de voz") {
    ChannelPreview(root: false) {
        if let note = PreviewData.voiceNote {
            VoiceNoteDetailView(note: note)
        }
    }
}
#endif

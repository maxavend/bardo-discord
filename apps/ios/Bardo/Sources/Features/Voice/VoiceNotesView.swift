import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// Abre el detalle de una nota dentro de cualquier pila de navegación (la
/// pestaña Voz de un canal o Mis servidores).
struct VoiceNoteLink: Hashable, Identifiable {
    let id: String
}

/// Biblioteca de notas de voz de la cuenta (VoiceLibrary.jsx): de la más
/// reciente a la más antigua y agrupadas por mes, con búsqueda, grabar,
/// importar y ajustes de sonido. Las notas viven en este dispositivo.
struct VoiceNotesView: View {
    @Environment(VoiceLibrary.self) private var library

    @State private var query = ""
    @State private var importing = false
    @State private var pickingVideo = false
    @State private var videoItem: PhotosPickerItem?
    @State private var soundSettings = false
    @State private var opened: VoiceNoteLink?
    @State private var renaming: VoiceNote?
    @State private var deleting: VoiceNote?
    @State private var newName = ""

    var body: some View {
        content
            .loadingTransition(library.notes.value == nil)
            .navigationTitle("Notas de voz")
            .navigationSubtitle(VoiceFormat.libraryCount(library.notes.value?.count ?? 0, device: UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone"))
            .searchable(text: $query, prompt: "Buscar por nombre")
            .refreshable { await library.reload() }
            .toolbar { toolbar }
            .task { await library.loadIfNeeded() }
            .navigationDestination(for: VoiceNoteLink.self) { link in
                VoiceNoteRouteView(noteID: link.id)
            }
            .navigationDestination(item: $opened) { link in
                VoiceNoteRouteView(noteID: link.id)
            }
            .onChange(of: library.focusedNoteID) { _, id in showFocused(id) }
            .onAppear { showFocused(library.focusedNoteID) }
            .fileImporter(isPresented: $importing, allowedContentTypes: VoiceImporter.contentTypes) { result in
                if case .success(let url) = result {
                    query = ""
                    library.importAudio(from: url)
                }
            }
            .dropDestination(for: ImportedMediaFile.self) { files, _ in
                guard let file = files.first else { return false }
                query = ""
                library.importAudio(from: file.url, temporary: true)
                for extra in files.dropFirst() { try? FileManager.default.removeItem(at: extra.url) }
                return true
            }
            .photosPicker(isPresented: $pickingVideo, selection: $videoItem, matching: .videos, preferredItemEncoding: .current)
            .onChange(of: videoItem) { _, item in
                guard let item else { return }
                videoItem = nil
                Task { await importVideo(item) }
            }
            .sheet(isPresented: $soundSettings) {
                NavigationStack { VoiceSoundSettingsView() }
            }
            .alert("Cambiar nombre", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
                TextField("Nombre de la nota", text: $newName)
                    .onChange(of: newName) { _, value in
                        if value.count > 120 { newName = String(value.prefix(120)) }
                    }
                Button("Cancelar", role: .cancel) {}
                Button("Guardar nombre") {
                    if let note = renaming { Task { await library.rename(note, to: newName) } }
                }
                .disabled(newName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .confirmationDialog("¿Eliminar esta nota?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                                titleVisibility: .visible, presenting: deleting) { note in
                Button("Eliminar nota", role: .destructive) {
                    Task { await library.delete(note) }
                }
                Button("Cancelar", role: .cancel) {}
            } message: { note in
                Text("Se eliminará «\(note.name)» de este dispositivo. Los documentos que la usan perderán acceso a este audio.")
            }
            .safeAreaInset(edge: .top) { importStatus }
            // Sin la hoja global (fuera de la app completa), la grabadora se abre aquí.
            .sheet(isPresented: localRecorderSheet) {
                VoiceRecorderSheet()
            }
            .toastHost()
    }

    private var localRecorderSheet: Binding<Bool> {
        Binding(
            get: { library.hostCount == 0 && library.recorder.presentation == .host && library.recorder.isSheetPresented },
            set: { if !$0 { library.recorder.dismiss() } }
        )
    }

    /// Un video de Fotos: se queda con su sonido (como la web con un WebM de solo audio).
    private func importVideo(_ item: PhotosPickerItem) async {
        do {
            guard let file = try await item.loadTransferable(type: ImportedMediaFile.self) else {
                library.importError = VoiceAudioError.unreadable.errorDescription
                return
            }
            query = ""
            library.importAudio(from: file.url, temporary: true)
        } catch {
            library.importError = VoiceAudioError.unreadable.errorDescription
        }
    }

    private func showFocused(_ id: String?) {
        guard let id, library.note(id: id) != nil else { return }
        query = ""
        opened = VoiceNoteLink(id: id)
        library.focusedNoteID = nil
    }

    // MARK: Barra

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .primaryAction) {
            Menu {
                Button {
                    importing = true
                } label: {
                    Label(library.isImporting ? "Importando…" : "Importar audio", systemImage: "square.and.arrow.down")
                }
                .disabled(library.isImporting || library.notes.value == nil)
                Button {
                    pickingVideo = true
                } label: {
                    Label("Sonido de un video", systemImage: "film")
                }
                .disabled(library.isImporting || library.notes.value == nil)
                Button {
                    soundSettings = true
                } label: {
                    Label("Ajustes de sonido", systemImage: "slider.horizontal.3")
                }
            } label: {
                Label("Más opciones", systemImage: "ellipsis")
            }
        }
        ToolbarItem(placement: .primaryAction) {
            Button {
                library.recorder.begin()
            } label: {
                Label("Grabar nota", systemImage: "mic")
            }
            .disabled(library.notes.value == nil)
        }
    }

    // MARK: Importación

    @ViewBuilder
    private var importStatus: some View {
        if library.isImporting {
            HStack(spacing: 12) {
                ProgressView()
                Text("Importando…")
                Spacer()
                Button("Cancelar") { library.cancelImport() }
            }
            .padding(12)
            .glassEffect(.regular, in: .rect(cornerRadius: 16))
            .padding(.horizontal)
        } else if let error = library.importError {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .foregroundStyle(.red)
                    .accessibilityHidden(true)
                Text(error)
                    .font(.subheadline)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button {
                    library.importError = nil
                } label: {
                    Label("Cerrar aviso", systemImage: "xmark")
                        .labelStyle(.iconOnly)
                }
            }
            .padding(12)
            .glassEffect(.regular, in: .rect(cornerRadius: 16))
            .padding(.horizontal)
            .accessibilityElement(children: .combine)
            .onAppear { AccessibilityNotification.Announcement(error).post() }
        }
    }

    // MARK: Contenido

    @ViewBuilder
    private var content: some View {
        switch library.notes {
        case .loading:
            List {
                Section {
                    ForEach(0..<5, id: \.self) { index in
                        VoiceNoteRow(note: VoiceNote(
                            id: "placeholder-\(index)",
                            name: "Nota de voz de ejemplo",
                            durationMs: 102_000,
                            sourcesLabel: "Micrófono",
                            createdAt: .now
                        ))
                        .skeleton(label: "Cargando notas…")
                        .accessibilityHidden(index > 0)
                    }
                }
            }
            .scrollDisabled(true)
        case .failed:
            ContentUnavailableView {
                Label("No pudimos leer tus notas en este dispositivo.", systemImage: "exclamationmark.triangle")
            } actions: {
                Button("Volver a intentar") {
                    Task { await library.retry() }
                }
                .buttonStyle(.glassProminent)
            }
        case .loaded(let notes) where notes.isEmpty:
            ContentUnavailableView {
                Label("Tu primera nota de voz", systemImage: "waveform")
            } description: {
                Text("Graba una idea o importa un audio. Después puedes recortarlo y llevar un extracto a tus documentos.")
            } actions: {
                Button {
                    library.recorder.begin()
                } label: {
                    Label("Grabar nota", systemImage: "mic")
                }
                .buttonStyle(.glassProminent)
                Button {
                    importing = true
                } label: {
                    Label(library.isImporting ? "Importando…" : "Importar audio", systemImage: "square.and.arrow.down")
                }
                .disabled(library.isImporting)
            }
        case .loaded(let notes):
            let groups = Self.monthGroups(notes.filter { VoiceFormat.matches($0, query: query) })
            if groups.isEmpty {
                ContentUnavailableView("No se encontraron notas con ese nombre.", systemImage: "magnifyingglass")
            } else {
                List {
                    ForEach(groups) { group in
                        Section(group.title) {
                            ForEach(group.notes) { note in
                                row(note)
                            }
                        }
                    }
                    if library.usedBytes > 0 {
                        Section {
                        } footer: {
                            Text("Ocupan \(library.usedBytes.formatted(.byteCount(style: .file))) en este dispositivo. Solo se reproducen en esta cuenta y dispositivo.")
                        }
                    }
                }
            }
        }
    }

    private func row(_ note: VoiceNote) -> some View {
        NavigationLink(value: VoiceNoteLink(id: note.id)) {
            VoiceNoteRow(note: note, isPlaying: library.player.isCurrent(note.id) && library.player.isPlaying)
        }
        .swipeActions(edge: .trailing) {
            Button(role: .destructive) {
                deleting = note
            } label: {
                Label("Eliminar", systemImage: "trash")
            }
        }
        .swipeActions(edge: .leading) {
            Button {
                newName = note.name
                renaming = note
            } label: {
                Label("Cambiar nombre", systemImage: "pencil")
            }
            .tint(.accentColor)
        }
        .contextMenu {
            Button {
                Task { await togglePlayback(note) }
            } label: {
                if library.player.isCurrent(note.id) && library.player.isPlaying {
                    Label("Pausar", systemImage: "pause")
                } else {
                    Label("Reproducir", systemImage: "play")
                }
            }
            ShareLink(item: VoiceNoteTransfer(note: note, library: library),
                      preview: SharePreview(note.name, image: Image(systemName: "waveform"))) {
                Label("Compartir audio", systemImage: "square.and.arrow.up")
            }
            Button {
                library.copyReference(note)
            } label: {
                Label("Copiar para documento", systemImage: "doc.on.clipboard")
            }
            Button {
                newName = note.name
                renaming = note
            } label: {
                Label("Cambiar nombre", systemImage: "pencil")
            }
            Divider()
            Button(role: .destructive) {
                deleting = note
            } label: {
                Label("Eliminar nota", systemImage: "trash")
            }
        }
        .draggable(VoiceNoteTransfer(note: note, library: library)) {
            Label(note.name, systemImage: "waveform")
                .padding(8)
        }
    }

    private func togglePlayback(_ note: VoiceNote) async {
        let player = library.player
        if player.isCurrent(note.id) {
            player.toggle()
            return
        }
        guard let url = try? await library.audioURL(for: note.id) else {
            library.post("El audio no está disponible en este dispositivo.", isError: true)
            return
        }
        player.play(id: note.id, url: url, title: note.name, knownDuration: note.durationMs / 1000)
    }

    // MARK: Datos

    fileprivate struct MonthGroup: Identifiable {
        let id: Date
        let title: String
        var notes: [VoiceNote]
    }

    /// Por mes («Diciembre de 2026»), de lo más reciente a lo más antiguo.
    fileprivate static func monthGroups(_ notes: [VoiceNote]) -> [MonthGroup] {
        let calendar = Calendar.current
        var groups: [MonthGroup] = []
        for note in VoiceFormat.sortedNewestFirst(notes) {
            let start = calendar.dateInterval(of: .month, for: note.createdAt)?.start ?? note.createdAt
            if let last = groups.indices.last, groups[last].id == start {
                groups[last].notes.append(note)
            } else {
                groups.append(MonthGroup(id: start, title: monthTitle(start), notes: [note]))
            }
        }
        return groups
    }

    private static func monthTitle(_ date: Date) -> String {
        let text = date.formatted(Date.FormatStyle(locale: BardoDates.locale).month(.wide).year())
        return text.prefix(1).uppercased() + text.dropFirst()
    }
}

/// Fila de la biblioteca: tijera si es un extracto, onda si no; nombre, fecha y duración.
struct VoiceNoteRow: View {
    let note: VoiceNote
    var isPlaying = false

    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .body) private var iconWidth: CGFloat = 28

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Image(systemName: isPlaying ? "speaker.wave.2.fill" : note.excerptOf == nil ? "waveform" : "scissors")
                .foregroundStyle(isPlaying ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
                .symbolEffect(.variableColor.iterative, isActive: isPlaying)
                .frame(width: iconWidth)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                // Con texto de accesibilidad el nombre va entero.
                Text(note.name)
                    .font(.body)
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                Text("\(BardoDates.dayMonthYear(note.createdAt)) · \(VoiceFormat.clock(ms: note.durationMs))")
                    .font(.subheadline)
                    .monospacedDigit()
                    .foregroundStyle(.secondary)
                if let excerpt = note.excerptOf {
                    Text("De «\(excerpt.name)»")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(isPlaying ? "Reproduciendo" : "")
    }
}

/// Busca la nota en la biblioteca de la cuenta y abre su detalle.
struct VoiceNoteRouteView: View {
    let noteID: String

    @Environment(VoiceLibrary.self) private var library

    var body: some View {
        if let note = library.note(id: noteID) {
            VoiceNoteDetailView(note: note)
        } else if library.notes.value == nil {
            ScrollView {
                SkeletonDocument(paragraphs: 2, label: "Cargando nota de voz…")
                    .padding()
            }
            .scrollDisabled(true)
            .navigationBarTitleDisplayMode(.inline)
            .task { await library.loadIfNeeded() }
        } else {
            ContentUnavailableView("Esta nota de voz no está disponible en esta cuenta o dispositivo.", systemImage: "waveform.slash")
        }
    }
}

#if DEBUG
#Preview("Notas de voz") {
    ChannelPreview { VoiceNotesView() }
}
#endif

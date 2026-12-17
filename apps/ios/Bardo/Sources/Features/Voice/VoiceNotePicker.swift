import SwiftUI

/// Hoja para elegir una nota de voz de la cuenta e insertarla en un documento
/// (la parte «Mis grabaciones» de AudioSourcesDialog): buscar, escuchar antes
/// de insertar o grabar una nota nueva y llevarla directo («Guardar e
/// insertar»). Devuelve la referencia lista para el Markdown; si se elige
/// «Incluir transcripción», la referencia la trae para escribirla debajo.
struct VoiceNotePicker: View {
    let onPick: (VoiceNoteReference) -> Void
    private let startsRecording: Bool

    @Environment(VoiceLibrary.self) private var library
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var recording = false
    @State private var includeTranscript = false
    @AppStorage("bardo-voice-picker-include-transcript") private var rememberTranscript = false

    init(onPick: @escaping (VoiceNoteReference) -> Void) {
        self.onPick = onPick
        self.startsRecording = false
    }

    /// Abre directo en la grabadora (por ejemplo, desde «Grabar audio» del editor).
    init(startsRecording: Bool, onPick: @escaping (VoiceNoteReference) -> Void) {
        self.onPick = onPick
        self.startsRecording = startsRecording
    }

    var body: some View {
        NavigationStack {
            content
                .navigationTitle("Insertar nota de voz")
                .navigationBarTitleDisplayMode(.inline)
                .searchable(text: $query, prompt: "Buscar por nombre")
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancelar", systemImage: "xmark", role: .cancel) { close() }
                    }
                    ToolbarItem(placement: .primaryAction) {
                        Button {
                            startRecording()
                        } label: {
                            Label("Grabar audio", systemImage: "mic")
                        }
                        .disabled(library.userID == nil)
                    }
                }
                // Sobre la barra inferior, sin taparla.
                .toastHost(.modal)
                // Barra inferior del sistema: con el efecto de borde al desplazar.
                .safeAreaBar(edge: .bottom) { footer }
                .navigationDestination(isPresented: $recording) {
                    // «Mis grabaciones» vuelve a la lista para elegir una nota guardada.
                    VoiceRecorderPanel(onShowLibrary: {
                        library.recorder.dismiss()
                        recording = false
                    })
                        .navigationBarBackButtonHidden(library.recorder.isCapturing || library.recorder.stage == .review)
                        .toastHost(.modal)
                }
                .task {
                    includeTranscript = rememberTranscript
                    await library.loadIfNeeded()
                    if startsRecording { startRecording() }
                }
                .onChange(of: recording) { _, isOpen in
                    // Volver atrás sin grabar suelta el micrófono.
                    if !isOpen, library.recorder.presentation == .embedded, !library.recorder.isCapturing, library.recorder.stage != .review {
                        library.recorder.dismiss()
                    }
                }
                .onChange(of: includeTranscript) { _, value in rememberTranscript = value }
        }
    }

    private var footer: some View {
        VStack(alignment: .leading, spacing: 8) {
            Toggle("Incluir transcripción", isOn: $includeTranscript)
                .font(.subheadline)
            Text("El audio solo se reproduce en esta cuenta y dispositivo.")
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
        .padding()
    }

    @ViewBuilder
    private var content: some View {
        switch library.notes {
        case .loading:
            SkeletonList(rows: 6, symbol: "waveform", subtitle: "11 dic 2026 · 1:42", label: "Cargando notas…")
        case .failed:
            ContentUnavailableView {
                Label("No pudimos leer tus notas en este dispositivo.", systemImage: "exclamationmark.triangle")
            } actions: {
                Button("Volver a intentar") { Task { await library.retry() } }
                    .buttonStyle(.glassProminent)
            }
        case .loaded(let notes):
            let matches = VoiceFormat.sortedNewestFirst(notes.filter { VoiceFormat.matches($0, query: query) })
            if notes.isEmpty {
                ContentUnavailableView {
                    Label("Tu primera nota de voz", systemImage: "waveform")
                } description: {
                    Text("Graba una idea y llévala a este documento.")
                } actions: {
                    Button {
                        startRecording()
                    } label: {
                        Label("Grabar audio", systemImage: "mic")
                    }
                    .buttonStyle(.glassProminent)
                }
            } else if matches.isEmpty {
                ContentUnavailableView("No se encontraron notas con ese nombre.", systemImage: "magnifyingglass")
            } else {
                List(matches) { note in
                    PickerRow(note: note) {
                        pick(note)
                    }
                }
            }
        }
    }

    private func pick(_ note: VoiceNote) {
        onPick(VoiceNoteReference(note, includeTranscript: includeTranscript))
        close()
    }

    private func startRecording() {
        let started = library.recorder.begin(presentation: .embedded) { reference in
            // «Guardar e insertar»: se inserta y se cierra la hoja.
            var value = reference
            if !includeTranscript { value.transcript = nil }
            onPick(value)
            dismiss()
        }
        if started || library.recorder.presentation == .embedded { recording = true }
    }

    private func close() {
        library.player.pause()
        if library.recorder.presentation == .embedded, !library.recorder.isCapturing, library.recorder.stage != .review {
            library.recorder.dismiss()
        }
        dismiss()
    }
}

/// Fila del selector: escuchar (sin salir) e insertar.
private struct PickerRow: View {
    let note: VoiceNote
    let onInsert: () -> Void

    @Environment(VoiceLibrary.self) private var library

    private var isPlaying: Bool { library.player.isCurrent(note.id) && library.player.isPlaying }

    var body: some View {
        HStack(spacing: 12) {
            Button(action: onInsert) {
                VoiceNoteRow(note: note, isPlaying: isPlaying)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityHint("Insertar en documento")
            Button {
                Task { await toggle() }
            } label: {
                Image(systemName: isPlaying ? "pause.circle.fill" : "play.circle")
                    .font(.title2)
                    .contentTransition(.symbolEffect(.replace))
            }
            .buttonStyle(.borderless)
            .accessibilityLabel(isPlaying ? "Pausar" : "Escuchar")
        }
    }

    private func toggle() async {
        let player = library.player
        if player.isCurrent(note.id) {
            player.toggle()
        } else if let url = try? await library.audioURL(for: note.id) {
            player.play(id: note.id, url: url, title: note.name, knownDuration: note.durationMs / 1000)
        } else {
            library.post("El audio no está disponible en este dispositivo.", isError: true)
        }
    }
}

#if DEBUG
#Preview("Insertar nota de voz") {
    ChannelPreview {
        Color.clear.sheet(isPresented: .constant(true)) {
            VoiceNotePicker { _ in }
        }
    }
}
#endif

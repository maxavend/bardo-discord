import AVFoundation
import SwiftUI

/// Grabaciones de la reunión agrupadas por bloque y tema (SessionRecapView):
/// las de este iPhone se escuchan, se comparten, se renombran, se guardan en
/// Notas de voz y se unen por bloque; las de otro dispositivo solo se listan.
struct MeetingRecordingsSection: View {
    let runner: MeetingLiveController
    let meeting: Meeting
    let live: MeetingLiveState

    @Environment(VoiceLibrary.self) private var voice
    @State private var renaming: MeetingRecording?
    @State private var newName = ""
    @State private var deleting: MeetingRecording?
    @State private var exporting: String?
    @State private var exported: ExportedAudio?

    struct ExportedAudio: Identifiable {
        let id = UUID()
        var title: String
        var url: URL
        var durationMs: Double
    }

    var body: some View {
        let recordings = live.recordings ?? []
        if !recordings.isEmpty {
            let groups = SessionAssistant.recap(meeting, live).groupedRecordings
            ForEach(groups, id: \.blockID) { group in
                let all = group.pointGroups.flatMap(\.recordings) + group.blockFallbackRecordings
                let local = all.compactMap { recording in runner.localAudio(recording).map { (recording, $0) } }
                Section {
                    ForEach(group.pointGroups, id: \.point.id) { pointGroup in
                        ForEach(pointGroup.recordings) { recording in
                            row(recording, topic: pointGroup.point.displayTitle)
                        }
                    }
                    ForEach(group.blockFallbackRecordings) { recording in
                        row(recording, topic: group.pointGroups.isEmpty ? nil : "Audios de temas anteriores")
                    }
                } header: {
                    HStack {
                        Text(group.blockTitle)
                        Spacer()
                        if local.count > 1 {
                            Button {
                                Task { await merge(local, title: group.blockTitle, key: group.blockID) }
                            } label: {
                                if exporting == group.blockID {
                                    ProgressView()
                                } else {
                                    Label("Unir audios del bloque", systemImage: "waveform.badge.plus")
                                        .labelStyle(.iconOnly)
                                }
                            }
                            .disabled(exporting != nil)
                            .accessibilityLabel("Unir audios de «\(group.blockTitle)»")
                        }
                    }
                }
            }
            .onAppear { VoicePlayerGuard.player = voice.player }
            .alert("Renombrar grabación", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
                TextField("Nombre de la grabación", text: $newName)
                Button("Cancelar", role: .cancel) {}
                Button("Guardar") {
                    if let renaming { runner.renameRecording(renaming.id, to: newName) }
                }
            }
            .confirmationDialog("¿Eliminar esta grabación?",
                                isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                                titleVisibility: .visible, presenting: deleting) { recording in
                Button("Eliminar grabación", role: .destructive) { runner.deleteRecording(recording.id) }
            } message: { recording in
                Text("«\(recording.displayName)» se quitará de la reunión para todos y su audio se borrará de este iPhone.")
            }
            .sheet(item: $exported) { audio in
                MeetingExportedAudioSheet(audio: audio)
            }
        }
    }

    private func row(_ recording: MeetingRecording, topic: String?) -> some View {
        MeetingRecordingPlayRow(recording: recording, topic: topic, audio: runner.localAudio(recording), player: voice.player)
            .contextMenu { menu(recording) }
            .swipeActions(edge: .trailing) {
                if runner.canControl {
                    Button("Eliminar", systemImage: "trash", role: .destructive) { deleting = recording }
                }
            }
    }

    @ViewBuilder
    private func menu(_ recording: MeetingRecording) -> some View {
        if runner.canControl {
            Button("Renombrar", systemImage: "pencil") {
                newName = recording.displayName
                renaming = recording
            }
        }
        if let url = runner.localAudio(recording) {
            ShareLink(item: url, preview: SharePreview(recording.displayName)) {
                Label("Compartir audio", systemImage: "square.and.arrow.up")
            }
            Button("Guardar en Notas de voz", systemImage: "waveform") {
                Task {
                    await voice.saveMeetingRecording(recordingID: recording.id, name: recording.displayName, audioFrom: url,
                                                     durationMs: recording.durationMs ?? 0)
                }
            }
        }
        if runner.canControl {
            Button("Eliminar", systemImage: "trash", role: .destructive) { deleting = recording }
        }
    }

    /// Une los audios del bloque en un solo M4A (en orden) para compartirlo.
    private func merge(_ items: [(MeetingRecording, URL)], title: String, key: String) async {
        exporting = key
        defer { exporting = nil }
        do {
            let output = FileManager.default.temporaryDirectory
                .appending(path: "Bardo-\(title.replacingOccurrences(of: "/", with: "-"))-\(UUID().uuidString.prefix(6)).m4a")
            let duration = try await MeetingAudioExport.merge(items.map(\.1), to: output)
            exported = ExportedAudio(title: title, url: output, durationMs: duration)
        } catch {
            runner.session.notify("No se pudieron unir los audios de este bloque. Inténtalo de nuevo.")
        }
    }
}

/// Una grabación: reproducir (si el audio está aquí), nombre, duración y tema.
private struct MeetingRecordingPlayRow: View {
    let recording: MeetingRecording
    let topic: String?
    let audio: URL?
    let player: VoicePlayer

    private var playerID: String { "meeting-audio-\(recording.id)" }

    var body: some View {
        let current = player.isCurrent(playerID)
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 12) {
                Button {
                    guard let audio else { return }
                    if current {
                        player.toggle()
                    } else {
                        player.play(id: playerID, url: audio, title: recording.displayName,
                                    knownDuration: (recording.durationMs ?? 0) / 1000)
                    }
                } label: {
                    Image(systemName: current && player.isPlaying ? "pause.circle.fill" : "play.circle.fill")
                        .font(.title)
                        .symbolRenderingMode(.hierarchical)
                        .contentTransition(.symbolEffect(.replace))
                }
                .buttonStyle(.borderless)
                .disabled(audio == nil)
                .accessibilityLabel(current && player.isPlaying ? "Pausar \(recording.displayName)" : "Reproducir \(recording.displayName)")
                .accessibilityHint(audio == nil ? "El audio está en el dispositivo que grabó la reunión." : "")

                VStack(alignment: .leading, spacing: 2) {
                    Text(recording.displayName)
                    Text(meta)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .monospacedDigit()
                    if audio == nil {
                        Text(recording.persistenceError ?? "El audio quedó en el dispositivo que grabó la reunión.")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }
                .accessibilityElement(children: .combine)
            }
            if current, audio != nil {
                ProgressView(value: player.progress)
                    .tint(.accentColor)
                    .accessibilityLabel("Avance de la reproducción")
                    .accessibilityValue("\(Int(player.progress * 100)) %")
            }
        }
    }

    private var meta: String {
        [recording.durationMs.map { BardoDuration.clock(ms: $0) }, topic, plannerNonEmpty(recording.sourcesLabel)]
            .compactMap { $0 }
            .joined(separator: " · ")
    }
}

/// El audio unido del bloque, listo para compartir o guardar.
private struct MeetingExportedAudioSheet: View {
    let audio: MeetingRecordingsSection.ExportedAudio
    @Environment(VoiceLibrary.self) private var voice
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    LabeledContent("Duración", value: BardoDuration.clock(ms: audio.durationMs))
                } footer: {
                    Text("Los audios del bloque, uno tras otro, en un solo archivo.")
                }
                Section {
                    ShareLink(item: audio.url, preview: SharePreview(audio.title)) {
                        Label("Compartir audio", systemImage: "square.and.arrow.up")
                    }
                    Button("Guardar en Notas de voz", systemImage: "waveform") {
                        Task {
                            await voice.saveMeetingRecording(recordingID: "block-\(UUID().uuidString.prefix(8).lowercased())",
                                                             name: audio.title, audioFrom: audio.url, durationMs: audio.durationMs)
                            dismiss()
                        }
                    }
                }
            }
            .navigationTitle(audio.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Listo", systemImage: "checkmark", role: .confirm) { dismiss() }
                }
            }
        }
        .presentationDetents([.medium])
    }
}

/// Une varios M4A en uno.
enum MeetingAudioExport {
    /// Devuelve la duración del resultado en milisegundos.
    static func merge(_ urls: [URL], to output: URL) async throws -> Double {
        let composition = AVMutableComposition()
        guard let track = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else {
            throw BardoError.unexpected
        }
        var cursor = CMTime.zero
        for url in urls {
            let asset = AVURLAsset(url: url)
            guard let source = try await asset.loadTracks(withMediaType: .audio).first else { continue }
            let duration = try await asset.load(.duration)
            try track.insertTimeRange(CMTimeRange(start: .zero, duration: duration), of: source, at: cursor)
            cursor = cursor + duration
        }
        guard cursor > .zero, let session = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetAppleM4A) else {
            throw BardoError.unexpected
        }
        try? FileManager.default.removeItem(at: output)
        try await session.export(to: output, as: .m4a)
        return cursor.seconds * 1000
    }
}

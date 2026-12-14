import Foundation
import Testing
@testable import Bardo

/// Reglas del editor de audio portadas de ExcerptEditor.jsx.
@Suite("Voz · editor de audio")
@MainActor
struct VoiceEditorTests {
    @Test func nombresPorDefectoComoLaWeb() {
        #expect(VoiceEditorRules.excerptName(of: "Idea") == "Extracto de Idea")
        #expect(VoiceEditorRules.editedName(of: "Idea") == "Edición de Idea")
        let long = String(repeating: "a", count: 130)
        #expect(VoiceEditorRules.excerptName(of: long).count == 120)
        // markEdited: solo cambia el nombre por defecto.
        #expect(VoiceEditorRules.name("Extracto de Idea", noteName: "Idea", edited: true) == "Edición de Idea")
        #expect(VoiceEditorRules.name("Mi corte", noteName: "Idea", edited: true) == "Mi corte")
        // restore: al deshacer hasta sin ediciones, vuelve a «Extracto de».
        #expect(VoiceEditorRules.name("Edición de Idea", noteName: "Idea", edited: false) == "Extracto de Idea")
        #expect(VoiceEditorRules.name("Edición de Idea", noteName: "Idea", edited: true) == "Edición de Idea")
    }

    @Test func copiaOExtracto() {
        // saveAsCopy = edited || (skipSilence && !partial)
        #expect(VoiceEditorRules.savesCopy(edited: true, skipSilence: false, partial: true))
        #expect(VoiceEditorRules.savesCopy(edited: false, skipSilence: true, partial: false))
        #expect(!VoiceEditorRules.savesCopy(edited: false, skipSilence: true, partial: true))
        #expect(!VoiceEditorRules.savesCopy(edited: false, skipSilence: false, partial: false))
        #expect(VoiceEditorRules.saveTitle(saving: false, copy: true) == "Guardar copia")
        #expect(VoiceEditorRules.saveTitle(saving: false, copy: false) == "Guardar extracto")
        #expect(VoiceEditorRules.saveTitle(saving: true, copy: false) == "Guardando…")
    }

    @Test func relojDeLaSeleccion() {
        // Mientras suena: décimas hacia abajo; si no, redondeadas; menos de 0,1 s: «< 0:00,1».
        #expect(VoiceEditorRules.clock(selectedSeconds: 10, previewElapsed: 1.29) == "0:01,2")
        #expect(VoiceEditorRules.clock(selectedSeconds: 61.26, previewElapsed: nil) == "1:01,3")
        #expect(VoiceEditorRules.clock(selectedSeconds: 0.05, previewElapsed: nil) == "< 0:00,1")
    }

    @Test func seleccionParcialYZoom() {
        let clip = AudioClip(channels: [[Float](repeating: 0.1, count: 1_000)], sampleRate: 1_000)
        #expect(!VoiceEditorRules.isPartial(clip, start: 0, end: 1))
        #expect(VoiceEditorRules.isPartial(clip, start: 0, end: 0.5))
        #expect(VoiceEditorRules.isPartial(clip, start: 0.2, end: 1))
        #expect(!VoiceEditorRules.isPartial(clip, start: 0.5, end: 0.5))
        #expect(VoiceEditorRules.initialZoom(duration: 30) == 1)
        #expect(VoiceEditorRules.initialZoom(duration: 31) == 2)
        #expect(abs(VoiceEditorRules.clampedStart(0.9, end: 0.5) - 0.499) < 1e-9)
        #expect(VoiceEditorRules.clampedStart(-1, end: 0.5) == 0)
        #expect(abs(VoiceEditorRules.clampedEnd(0.1, start: 0.5, duration: 1) - 0.501) < 1e-9)
        #expect(VoiceEditorRules.clampedEnd(3, start: 0.5, duration: 1) == 1)
        #expect(VoiceEditorRules.previewStart(cursor: 0.7, start: 0.5, end: 0.9) == 0.7)
        #expect(VoiceEditorRules.previewStart(cursor: 0.95, start: 0.5, end: 0.9) == 0.5)
        #expect(VoiceEditorRules.previewStart(cursor: nil, start: 0.5, end: 0.9) == 0.5)
        #expect(VoiceEditorRules.viewportOffset(scrollFraction: 1, zoom: 4) == 0.75)
        #expect(VoiceEditorRules.viewportOffset(scrollFraction: 0.5, zoom: 1) == 0)
    }

    @Test func editarCambiaElNombreYDeshacerLoDevuelve() async throws {
        let folder = URL.temporaryDirectory.appending(path: "voice-editor-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let samples: [Float] = (0..<32_000).map { Float(sin(Double($0) * 2 * .pi * 220 / 16_000)) * 0.4 }
        let url = folder.appending(path: "nota.m4a")
        try await VoiceAudioIO.encodeM4A(AudioClip(channels: [samples], sampleRate: 16_000), to: url, bitRate: 64_000)

        let note = VoiceNote(id: "rec-editor", name: "Idea", durationMs: 2_000, sourcesLabel: "Micrófono", createdAt: .now)
        let model = VoiceEditorModel(note: note)
        await model.load(url: url)
        #expect(model.phase == .ready)
        #expect(model.name == "Extracto de Idea")
        #expect(!model.savesCopy)
        let original = model.duration

        // Dividir cuenta como edición (markEdited), como en la web.
        model.split(at: 0.5)
        #expect(model.marks.count == 1)
        #expect(model.edited)
        #expect(model.name == "Edición de Idea")
        #expect(model.savesCopy)
        model.undo()
        #expect(model.marks.isEmpty)
        #expect(model.name == "Extracto de Idea")

        // Quitar un tramo deja todo seleccionado y la nota más corta.
        model.select(from: 0.5, to: 1.0)
        #expect(model.isPartial)
        await model.removeSelection()
        #expect(abs(model.duration - (original - 0.5)) < 0.01)
        #expect(model.start == 0)
        #expect(model.end == model.duration)
        #expect(model.canUndo)
        model.undo()
        #expect(abs(model.duration - original) < 0.001)
        #expect(model.canRedo)
        model.redo()
        #expect(abs(model.duration - (original - 0.5)) < 0.01)

        // Un toque sin divisiones solo mueve el cursor; con divisiones elige el tramo.
        model.selectAll()
        model.tap(at: 0.3)
        #expect(model.start == 0 && model.end == model.duration)
        model.split(at: 0.6)
        model.tap(at: 0.9)
        #expect(abs(model.start - 0.6) < 0.001)
        #expect(model.end == model.duration)
    }

    @Test func tomasInterrumpidasEnUnaCarpeta() throws {
        let folder = URL.temporaryDirectory.appending(path: "voice-takes-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let full = try CAFStreamWriter(url: folder.appending(path: "a.caf"), sampleRate: 16_000)
        let samples = [Float](repeating: 0.2, count: 800)
        samples.withUnsafeBufferPointer { full.append(interleaved: $0) }
        let active = try CAFStreamWriter(url: folder.appending(path: "b.caf"), sampleRate: 16_000)
        samples.withUnsafeBufferPointer { active.append(interleaved: $0) }
        _ = try CAFStreamWriter(url: folder.appending(path: "vacia.caf"), sampleRate: 16_000)
        try Data("{}".utf8).write(to: folder.appending(path: "a.json"))

        let takes = InterruptedTakes.find(in: folder, excluding: [active.url.standardizedFileURL])
        #expect(takes.map(\.url.lastPathComponent) == ["a.caf"])
        #expect(takes.first?.frames == 800)
        #expect(abs((takes.first?.durationMs ?? 0) - 50) < 0.01)
    }

    @Test func grabacionDeReunionSinDuplicar() async throws {
        let root = URL.temporaryDirectory.appending(path: "voice-meeting-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let audio = root.appending(path: "reunion.m4a")
        try Data([1, 2, 3]).write(to: audio)
        let library = VoiceLibrary(storage: DeviceVoiceNoteStorage(root: root))
        library.activate(userID: "123")
        let saved = await library.saveMeetingRecording(recordingID: "abc", name: "Reunión semanal", audioFrom: audio, durationMs: 1_000)
        #expect(saved?.id == "meeting-abc")
        #expect(FileManager.default.fileExists(atPath: audio.path))
        let again = await library.saveMeetingRecording(recordingID: "abc", name: "Otra", audioFrom: audio, durationMs: 1_000)
        #expect(again?.name == "Reunión semanal")
        #expect(library.allNotes.filter { $0.id == "meeting-abc" }.count == 1)
        #expect(library.usedBytes == 3)
    }
}

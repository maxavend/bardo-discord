import Foundation
import Testing
@testable import Bardo

@Suite("Notas de voz")
@MainActor
struct VoiceTests {
    @Test func referenciaComoLaWeb() {
        let reference = VoiceNoteReference(id: "vn-1", name: "Idea [beta] \\ final")
        #expect(reference.markdown == #"[Idea \[beta\] \\ final](bardo-voice:vn-1)"#)
        #expect(VoiceNoteReference(id: "vn-2", name: "  ").markdown == "[Nota de voz](bardo-voice:vn-2)")
        #expect(VoiceNoteReference(id: "vn-3", name: "Dos\n  líneas").name == "Dos líneas")
    }

    @Test func elLectorConservaElIdDeLaNota() {
        let reference = VoiceNoteReference(id: "vn-1", name: "Idea [beta]")
        let parsed = MarkdownParser.voiceNoteReference(reference.markdown)
        #expect(parsed?.id == "vn-1")
        #expect(parsed?.name == "Idea [beta]")
        #expect(MarkdownParser.voiceNoteReference("[Nota](bardo-voice:no válido)") == nil)
    }

    @Test func laBibliotecaEsPorCuenta() async {
        let library = VoiceLibrary(storage: DemoVoiceNoteStorage())
        library.activate(userID: DemoBardoAPI.user.id)
        await library.loadIfNeeded()
        let first = library.notes.value?.first
        #expect(first != nil)
        #expect(library.note(id: first?.id ?? "") != nil)
        library.activate(userID: "otra-persona")
        #expect(library.notes.value == nil)
        await library.reload()
        #expect(library.notes.value?.isEmpty == true)
    }
}

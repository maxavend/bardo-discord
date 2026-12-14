import Foundation
import Testing
import UIKit
@testable import Bardo

/// Menú «/», deshacer del documento, atajos de bloque y la cola de envío.
@Suite("Editor: comandos e historial")
@MainActor
struct EditorCommandsTests {
    // MARK: Menú «/»

    @Test func laBarraAbreElMenuSoloAlInicioOTrasUnEspacio() {
        #expect(EditorSlash.trigger(in: "/", caret: 1)?.query == "")
        #expect(EditorSlash.trigger(in: "Hola /tab", caret: 9)?.query == "tab")
        #expect(EditorSlash.trigger(in: "Hola /tab", caret: 9)?.range == NSRange(location: 5, length: 4))
        // «y/o», fechas y direcciones no lo abren.
        #expect(EditorSlash.trigger(in: "y/o", caret: 3) == nil)
        #expect(EditorSlash.trigger(in: "07/10", caret: 5) == nil)
        #expect(EditorSlash.trigger(in: "https://bardo.app", caret: 17) == nil)
        // Más de 24 letras ya no es una búsqueda.
        #expect(EditorSlash.trigger(in: "/" + String(repeating: "a", count: 25), caret: 26) == nil)
    }

    @Test func elFiltroIgnoraTildesYMayusculas() {
        let titulo = EditorSlashItem.matching("TÍTULO", canPickVoice: false, canRecordVoice: false)
        #expect(titulo.contains(.heading1))
        #expect(titulo.contains(.heading3))
        #expect(EditorSlashItem.matching("tabla", canPickVoice: false, canRecordVoice: false) == [.table])
        #expect(EditorSlashItem.matching("desplegable", canPickVoice: false, canRecordVoice: false).contains(.toggle))
        #expect(EditorSlashItem.matching("zzz", canPickVoice: true, canRecordVoice: true).isEmpty)
    }

    @Test func lasNotasDeVozSoloAparecenSiSePuedenUsar() {
        let sinVoz = EditorSlashItem.matching("", canPickVoice: false, canRecordVoice: false)
        #expect(!sinVoz.contains(.pickVoice))
        #expect(!sinVoz.contains(.recordVoice))
        let conVoz = EditorSlashItem.matching("voz", canPickVoice: true, canRecordVoice: true)
        #expect(conVoz.contains(.pickVoice))
        #expect(conVoz.contains(.recordVoice))
    }

    @Test func losNombresDeBloqueSonLosDeLaWeb() {
        #expect(EditorBlockChoice.text.title == "Texto")
        #expect(EditorBlockChoice.task.title == "Lista de pendientes")
        #expect(EditorBlockChoice.callout.title == "Nota destacada")
        #expect(EditorBlockChoice.code.title == "Bloque de código")
    }

    // MARK: Historial

    private func snapshot(_ body: String) -> EditorSnapshot {
        EditorSnapshot(title: "T", description: "", body: body)
    }

    @Test func deshacerYRehacerRecorrenLosEstados() {
        var history = EditorHistory()
        history.record(snapshot("a"))
        history.record(snapshot("ab"))
        #expect(history.canUndo)
        let first = history.undo(current: snapshot("abc"))
        #expect(first?.body == "ab")
        #expect(history.canRedo)
        let second = history.undo(current: snapshot("ab"))
        #expect(second?.body == "a")
        let again = history.redo(current: snapshot("a"))
        #expect(again?.body == "ab")
        // Un cambio nuevo borra lo que se podía rehacer.
        history.record(snapshot("ab"))
        history.record(snapshot("ax"))
        #expect(!history.canRedo)
    }

    @Test func elHistorialNoRepiteNiGuardaDeMas() {
        var history = EditorHistory()
        history.limit = 3
        for body in ["a", "a", "b", "c", "d", "e"] { history.record(snapshot(body)) }
        #expect(history.undoStack.map(\.body) == ["c", "d", "e"])
        // Un estado igual al actual se salta.
        #expect(history.undo(current: snapshot("e"))?.body == "d")
    }

    @Test func deshacerUnaTablaInsertadaVuelveAlTextoAnterior() {
        let editor = DocumentEditorModel(embeddedMarkdown: "Hola")
        editor.insertTable(at: nil)
        #expect(editor.bodyMarkdown.contains("| Encabezado 1 | Encabezado 2 |"))
        #expect(editor.canUndo)
        editor.undo()
        #expect(editor.bodyMarkdown == "Hola")
        #expect(editor.canRedo)
        editor.redo()
        #expect(editor.bodyMarkdown.contains("| Encabezado 1 | Encabezado 2 |"))
    }

    @Test func losAtajosDeMarkdownCambianElBloque() {
        let editor = DocumentEditorModel(embeddedMarkdown: "")
        let block = editor.blocks[0]
        block.text = NSAttributedString(string: "##Plan")
        #expect(editor.applyShortcut(in: block, cursor: 2, typedLength: 0))
        #expect(block.kind == .heading(2))
        #expect(block.text.string == "Plan")
        let other = DocumentEditorModel(embeddedMarkdown: "")
        let list = other.blocks[0]
        list.text = NSAttributedString(string: "3)Paso")
        #expect(other.applyShortcut(in: list, cursor: 2, typedLength: 0))
        #expect(list.text.string == "Paso")
        #expect(list.kind == .ordered)
        #expect(list.startNumber == 3)
        // Un cursor más allá del texto (pulsación que llega tarde) no rompe nada.
        let empty = other.blocks[0]
        empty.text = NSAttributedString()
        #expect(!other.applyShortcut(in: empty, cursor: 2, typedLength: 0))
    }

    @Test func introEnUnaTareaVaciaLaVuelveTexto() {
        let editor = DocumentEditorModel(embeddedMarkdown: "- [ ] Comprar\n- [ ] ")
        let empty = try! #require(editor.blocks.last)
        #expect(empty.kind == .task(checked: false))
        #expect(editor.returnPressed(in: empty, range: NSRange(location: 0, length: 0)) == false)
        #expect(empty.kind == .paragraph)
    }

    @Test func laSangriaLlegaHastaSeisNiveles() {
        let editor = DocumentEditorModel(embeddedMarkdown: (1...8).map { "- Ítem \($0)" }.joined(separator: "\n"))
        // El primer ítem no tiene de quién colgar: sangrarlo daría Markdown roto (bloque de código).
        editor.indent(editor.blocks[0], by: 1)
        #expect(editor.blocks[0].level == 0)
        // Cada ítem baja como mucho un nivel más que el anterior, hasta 6 niveles (0…5) como la web.
        for index in 1..<editor.blocks.count {
            for _ in 0..<10 { editor.indent(editor.blocks[index], by: 1) }
        }
        #expect(editor.blocks.map(\.level) == [0, 1, 2, 3, 4, 5, 5, 5])
        let last = editor.blocks[7]
        editor.indent(last, by: -1)
        #expect(last.level == 4)
    }

    @Test func laTranscripcionEntraBajoLaNotaDeVoz() {
        let editor = DocumentEditorModel(embeddedMarkdown: "Hola")
        let point = EditorInsertionPoint(blockID: editor.blocks[0].id, offset: 4)
        editor.insertVoiceNote(VoiceNoteReference(id: "nota_1", name: "Idea [beta]"), at: point,
                               transcript: "  Primera línea\n\nSegunda  ")
        let markdown = editor.bodyMarkdown
        let note = markdown.range(of: "[Idea \\[beta\\]](bardo-voice:nota_1)")
        let first = markdown.range(of: "> Primera línea")
        let second = markdown.range(of: "> Segunda")
        #expect(note != nil && first != nil && second != nil)
        if let note, let first, let second {
            #expect(note.upperBound <= first.lowerBound && first.upperBound <= second.lowerBound)
        }
        // Sin transcripción, solo la nota (y un id inválido no entra).
        let plain = DocumentEditorModel(embeddedMarkdown: "")
        plain.insertVoiceNote(VoiceNoteReference(id: "no válido", name: "X"), at: nil)
        #expect(!plain.bodyMarkdown.contains("bardo-voice"))
    }

    @Test func moverBloquesConservaElContenido() {
        let editor = DocumentEditorModel(embeddedMarkdown: "Uno\n\nDos\n\nTres")
        editor.moveBlocks(from: IndexSet(integer: 2), to: 0)
        #expect(editor.bodyMarkdown == "Tres\n\nUno\n\nDos")
        editor.move(editor.blocks[0], by: 1)
        #expect(editor.bodyMarkdown == "Uno\n\nTres\n\nDos")
    }

    // MARK: Cola de envío

    @Test func laFirmaIgnoraEspaciosDeMas() {
        let a = DocsSignature(title: "  Plan ", description: " Algo ", markdown: "# Plan\n\nTexto\n\n")
        let b = DocsSignature(title: "Plan", description: "Algo", markdown: "# Plan\n\nTexto")
        #expect(a == b)
        #expect(DocsSignature(title: "", description: "", markdown: "x").title == "Sin título")
    }

    @Test func unaCopiaEnConflictoCambiaSoloElTitulo() {
        let markdown = "# Plan\n\n# Plan de otra sección\n\nTexto"
        #expect(DocsOutbox.retitle(markdown, from: "Plan", to: "Plan (copia en conflicto)")
                == "# Plan (copia en conflicto)\n\n# Plan de otra sección\n\nTexto")
    }

    @Test func laColaSobreviveAReabrirLaApp() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "outbox-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: folder) }
        let entry = DocsOutboxEntry(id: "local-1", documentID: nil, clientID: "1", title: "Borrador", description: "",
                                    markdown: "# Borrador\n\nHola", baseUpdatedAt: nil, personal: false, savedAt: .now)
        let first = DocsOutbox(directory: folder)
        #expect(first.upsert(entry, in: "u/g/c"))
        let second = DocsOutbox(directory: folder)
        #expect(second.drafts(in: "u/g/c").map(\.title) == ["Borrador"])
        #expect(second.pendingChanges(in: "u/g/c").isEmpty)
        second.remove("local-1", in: "u/g/c")
        #expect(DocsOutbox(directory: folder).entries(in: "u/g/c").isEmpty)
    }
}

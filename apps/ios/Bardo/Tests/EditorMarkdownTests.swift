import Foundation
import Testing
import UIKit
@testable import Bardo

/// El editor no debe deformar documentos de la web: lo que no se toca se
/// guarda idéntico, y lo editado se escribe como lo haría bardo-markdown.js.
@Suite("Editor de documentos")
@MainActor
struct EditorMarkdownTests {
    private let web = """
    # Plan

    Párrafo con **negrita**, *cursiva*, ~~tachado~~, `código` y [un enlace](https://bardo.app).

    ## Datos

    - Uno
      - Uno punto uno
    - Dos

    5. Quinto
    6. Sexto

    - [x] Hecha
    - [ ] Pendiente

    > Una cita

    > [!NOTE]
    > Un destacado

    ```swift
    let x = 1
    ```

    | A | B |
    | --- | --- |
    | 1 | 2 |

    <details>
    <summary>Más</summary>

    Dentro

    </details>

    [Nota](bardo-voice:abc123)

    ***
    """

    private func roundTrip(_ markdown: String, title: String = "Plan") -> String {
        EditorMarkdown.markdown(title: title, blocks: EditorMarkdown.blocks(from: markdown, title: title))
    }

    @Test func sinCambiosQuedaIdentico() {
        #expect(roundTrip(web) == web)
    }

    @Test func reconoceCadaTipoDeBloque() {
        let blocks = EditorMarkdown.blocks(from: web, title: "Plan")
        let kinds = blocks.map(\.kind)
        #expect(kinds.contains(.heading(2)))
        #expect(kinds.contains(.ordered))
        #expect(kinds.contains(.task(checked: true)))
        #expect(kinds.contains(.quote))
        #expect(kinds.contains(.callout(marker: "[!NOTE]")))
        #expect(kinds.contains(.code(language: "swift")))
        #expect(kinds.contains(.table))
        #expect(kinds.contains(.toggle))
        #expect(kinds.contains(.voiceNote(id: "abc123", name: "Nota")))
        #expect(kinds.contains(.divider))
        #expect(blocks.first { $0.kind == .bullet && $0.level == 1 }?.text.string == "Uno punto uno")
    }

    @Test func elFormatoVaYVuelve() {
        let source = "Con **negrita**, *cursiva*, ~~tachado~~, <u>subrayado</u>, `código` y [enlace](https://bardo.app)."
        let text = EditorInline.attributed(source)
        #expect(text.string == "Con negrita, cursiva, tachado, subrayado, código y enlace.")
        #expect(EditorInline.markdown(text, lineBreak: "\n") == source)
    }

    @Test func escapaLoQueSeLeeriaComoFormato() {
        let text = NSAttributedString(string: "precio *especial* [hoy] a_b")
        #expect(EditorInline.markdown(text, lineBreak: "\n") == #"precio \*especial\* \[hoy\] a\_b"#)
        #expect(EditorMarkdown.escapeLineStarts("- no es lista\n1. tampoco\n# ni título") == "\\- no es lista\n1\\. tampoco\n\\# ni título")
    }

    @Test func unItemEditadoReescribeSuListaConLaSangriaDeLaWeb() {
        let blocks = EditorMarkdown.blocks(from: "- Uno\n  - Hijo\n- Dos\n\n3. Tres\n4. Cuatro", title: nil)
        blocks[2].text = NSAttributedString(string: "Dos editado")
        #expect(EditorMarkdown.markdown(title: "T", blocks: blocks) == "# T\n\n- Uno\n  - Hijo\n- Dos editado\n3. Tres\n4. Cuatro")
    }

    @Test func unaListaNuevaSeNumeraDesdeUno() {
        let blocks = [
            EditorBlock(kind: .ordered, text: NSAttributedString(string: "a")),
            EditorBlock(kind: .ordered, text: NSAttributedString(string: "b")),
            EditorBlock(kind: .task(checked: false), level: 1, text: NSAttributedString(string: "c")),
        ]
        #expect(EditorMarkdown.markdown(title: "T", blocks: blocks) == "# T\n\n1. a\n2. b\n   - [ ] c")
    }

    @Test func losBloquesConservadosNoCambianAunqueSeEditeAlrededor() {
        let blocks = EditorMarkdown.blocks(from: web, title: "Plan")
        blocks.first { $0.kind == .paragraph }?.text = NSAttributedString(string: "Nuevo")
        let saved = EditorMarkdown.markdown(title: "Plan", blocks: blocks)
        #expect(saved.contains("| A | B |\n| --- | --- |\n| 1 | 2 |"))
        #expect(saved.contains("<details>\n<summary>Más</summary>\n\nDentro\n\n</details>"))
        #expect(saved.contains("[Nota](bardo-voice:abc123)"))
        #expect(saved.contains("\n\nNuevo\n\n"))
    }

    @Test func elTituloNuevoReemplazaAlAnterior() {
        let blocks = EditorMarkdown.blocks(from: "# Viejo\n\nTexto", title: "Viejo")
        #expect(EditorMarkdown.markdown(title: "  Nuevo  ", blocks: blocks) == "# Nuevo\n\nTexto")
        #expect(EditorMarkdown.markdown(title: "", blocks: []) == "# Sin título")
    }

    @Test func noGuardaLosRenglonesVaciosDelFinal() {
        let blocks = [
            EditorBlock(kind: .ordered, text: NSAttributedString(string: "Abrir")),
            EditorBlock(kind: .ordered, text: NSAttributedString(string: "")),
            EditorBlock(kind: .paragraph, text: NSAttributedString(string: "")),
        ]
        #expect(EditorMarkdown.markdown(title: "T", blocks: blocks) == "# T\n\n1. Abrir")
    }

    // MARK: Formato en línea

    @Test func elSubrayadoYLasTeclasSeConservan() {
        let source = "Pulsa <kbd>⌘</kbd> + <kbd>K</kbd> y <u>listo</u>."
        let text = EditorInline.attributed(source)
        #expect(text.string == "Pulsa ⌘ + K y listo.")
        #expect(text.attribute(.bardoKbd, at: 6, effectiveRange: nil) as? Bool == true)
        #expect(EditorInline.markdown(text, lineBreak: "\n") == source)
    }

    @Test func soloEnlacesSeguros() {
        #expect(EditorLink.normalize("bardo.app") == "https://bardo.app")
        #expect(EditorLink.normalize("mailto:hola@bardo.app") == "mailto:hola@bardo.app")
        #expect(EditorLink.normalize("tel:+56912345678") == "tel:+56912345678")
        #expect(EditorLink.normalize("   ") == nil)
        #expect(EditorLink.isSafe("javascript:alert(1)") == false)
        #expect(EditorLink.pastedURL("https://bardo.app/docs") == "https://bardo.app/docs")
        #expect(EditorLink.pastedURL("no es un enlace") == nil)
        // Un enlace con esquema peligroso queda como texto.
        let text = EditorInline.attributed("[clic](javascript:alert(1))")
        #expect(text.attribute(.bardoLink, at: 0, effectiveRange: nil) == nil)
    }

    // MARK: Tablas

    @Test func unaTablaSinTocarSeGuardaIgual() {
        let source = "| Nombre | Rol |\n| --- | --- |\n| Ana \\| Bea | **Diseño** |\n| Tomás |  |"
        let blocks = EditorMarkdown.blocks(from: source, title: nil)
        #expect(blocks.count == 1)
        #expect(blocks[0].kind == .table)
        #expect(EditorMarkdown.body(blocks) == source)
    }

    @Test func laTablaNuevaEsDeDosPorDos() {
        let table = EditorTable.makeDefault()
        #expect(table.rows.count == 2)
        #expect(table.columnCount == 2)
        #expect(table.hasHeader)
        #expect(table.markdown() == "| Encabezado 1 | Encabezado 2 |\n| --- | --- |\n|  |  |")
    }

    @Test func filasYColumnasSeAgreganYQuitan() {
        let table = EditorTable.makeDefault()
        table.perform(.rowBelow, at: (row: 1, column: 0))
        table.perform(.columnRight, at: (row: 0, column: 1))
        #expect(table.rows.count == 3)
        #expect(table.columnCount == 3)
        table.rows[1][2].text = NSAttributedString(string: "x | y")
        #expect(table.markdown().contains("|  |  | x \\| y |"))
        table.perform(.deleteColumn, at: (row: 0, column: 0))
        #expect(table.columnCount == 2)
        #expect(table.rows[0][0].text.string == "Encabezado 2")
        // Borrar el encabezado deja la siguiente fila como cuerpo.
        table.perform(.deleteRow, at: (row: 0, column: 0))
        #expect(table.hasHeader == false)
        #expect(table.canPerform(.deleteRow))
        table.perform(.deleteRow, at: (row: 0, column: 0))
        table.perform(.deleteRow, at: (row: 0, column: 0))
        #expect(table.rows.count == 1)
        #expect(table.canPerform(.deleteRow) == false)
    }

    @Test func lasTablasGigantesSeConservanComoTexto() {
        let header = "| " + (1...129).map { "C\($0)" }.joined(separator: " | ") + " |"
        let separator = "| " + Array(repeating: "---", count: 129).joined(separator: " | ") + " |"
        let source = header + "\n" + separator
        let blocks = EditorMarkdown.blocks(from: source, title: nil)
        #expect(blocks.first?.kind == .preserved(.table))
        #expect(EditorMarkdown.body(blocks) == source)
        let wide = EditorTable.makeDefault()
        for _ in 0..<126 { wide.perform(.columnRight, at: (row: 0, column: 0)) }
        #expect(wide.columnCount == EditorTable.maxColumns)
        #expect(wide.canPerform(.columnRight) == false)
    }

    @Test func unaCeldaEditadaGuardaSusSaltosComoBr() {
        let blocks = EditorMarkdown.blocks(from: "| A |\n| --- |\n| 1 |", title: nil)
        let table = try! #require(blocks.first?.table)
        table.rows[1][0].text = NSAttributedString(string: "uno\ndos")
        #expect(EditorMarkdown.body(blocks) == "| A |\n| --- |\n| uno<br>dos |")
    }

    // MARK: Desplegables

    @Test func losDesplegablesSeLeenYSeEscribenComoLaWeb() {
        let source = "<details>\n<summary>Notas &amp; dudas</summary>\n\n- Uno\n- Dos\n\n</details>"
        let blocks = EditorMarkdown.blocks(from: source, title: nil)
        let toggle = try! #require(blocks.first?.toggle)
        #expect(toggle.summary == "Notas & dudas")
        #expect(toggle.body == "- Uno\n- Dos")
        #expect(EditorMarkdown.body(blocks) == source)
        toggle.summary = "Más <info>"
        #expect(EditorMarkdown.body(blocks) == "<details>\n<summary>Más &lt;info&gt;</summary>\n\n- Uno\n- Dos\n\n</details>")
        #expect(EditorToggle.makeDefault().markdown() == "<details>\n<summary>Detalles</summary>\n\n\n\n</details>")
    }

    // MARK: Notas de voz

    @Test func lasNotasDeVozSeReconocen() {
        #expect(EditorVoiceNote.parse("[Idea \\[1\\]](bardo-voice:n_1-a)")?.id == "n_1-a")
        #expect(EditorVoiceNote.parse("[Idea \\[1\\]](bardo-voice:n_1-a)")?.name == "Idea [1]")
        #expect(EditorVoiceNote.parse("[x](bardo-voice:con espacio)") == nil)
        #expect(EditorVoiceNote.idFromClipboard("  bardo-voice:abc123\n") == "abc123")
        #expect(EditorVoiceNote.idFromClipboard("https://bardo.app") == nil)
    }
}

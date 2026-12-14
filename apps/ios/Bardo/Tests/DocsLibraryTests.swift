import Foundation
import Testing
@testable import Bardo

/// Reglas de Documentos portadas de la web y del servidor: deben dar lo mismo
/// que allá (ejemplos sacados de export-format.js, minutes-doc.js,
/// docs-text.js y use-document-history.js).
@Suite("Biblioteca de documentos")
@MainActor
struct DocsLibraryTests {
    // MARK: Nombres de archivo

    @Test("El nombre de exportación sigue a exportFileName del servidor")
    func exportStem() {
        #expect(DocsFileNames.exportStem("Plan: Q3 / 2027?") == "Plan Q3 2027")
        // Como el servidor: los controles (el tabulador) se quitan, no se vuelven espacio.
        #expect(DocsFileNames.exportStem("  Acta   de\tla  reunión...  ") == "Acta dela reunión")
        #expect(DocsFileNames.exportStem("  Acta   de \n la  reunión...  ") == "Acta de la reunión")
        #expect(DocsFileNames.exportStem("") == "documento")
        #expect(DocsFileNames.exportStem(nil) == "documento")
        #expect(DocsFileNames.exportStem("<>:\"/\\|?*") == "documento")
        #expect(DocsFileNames.exportStem("Diseño ñandú") == "Diseño ñandú")
        // Hasta 96 puntos de código.
        let long = String(repeating: "á", count: 120)
        #expect(DocsFileNames.exportStem(long).unicodeScalars.count == 96)
        // Forma descompuesta → NFC.
        #expect(DocsFileNames.exportStem("Reunio\u{301}n") == "Reunión")
    }

    @Test("Content-Disposition: primero filename* con tildes, si no filename")
    func contentDisposition() {
        let both = "attachment; filename=\"Reunion.pdf\"; filename*=UTF-8''Reuni%C3%B3n%20de%20dise%C3%B1o.pdf"
        #expect(DocsFileNames.fileName(fromContentDisposition: both) == "Reunión de diseño.pdf")
        #expect(DocsFileNames.fileName(fromContentDisposition: "attachment; filename=\"Plan.docx\"") == "Plan.docx")
        #expect(DocsFileNames.fileName(fromContentDisposition: nil) == nil)
        #expect(DocsFileNames.fileName(fromContentDisposition: "attachment") == nil)
        // Nunca sale de su carpeta.
        #expect(DocsFileNames.fileName(fromContentDisposition: "attachment; filename=\"../../x.md\"") == "..-..-x.md")
        #expect(DocsFileNames.fallbackName(title: "Plan", format: .docx) == "Plan.docx")
        #expect(DocsFileNames.fallbackName(title: "Plan", format: .original) == "Plan")
    }

    // MARK: Tareas

    private let checklist = """
    # Lista

    - [ ] Uno
    - [x] Dos
      - [ ] Dos punto uno

    <details>
    <summary>Más</summary>

    - [ ] Tres

    </details>
    """

    @Test("Marcar tareas por índice, también dentro de un desplegable")
    func checklistApply() throws {
        #expect(MarkdownDocument(markdown: checklist).tasks.count == 4)
        let marked = try #require(DocsChecklist.apply([.init(index: 0, done: true), .init(index: 1, done: false)], to: checklist))
        #expect(marked.contains("- [x] Uno"))
        #expect(marked.contains("- [ ] Dos"))
        let nested = try #require(DocsChecklist.apply([.init(index: 2, done: true)], to: checklist))
        #expect(nested.contains("  - [x] Dos punto uno"))
        let inside = try #require(DocsChecklist.apply([.init(index: 3, done: true)], to: checklist))
        #expect(inside.contains("- [x] Tres"))
        // El resto queda idéntico.
        #expect(inside.replacingOccurrences(of: "- [x] Tres", with: "- [ ] Tres") == checklist)
    }

    @Test("Una tarea que ya no existe no se aplica")
    func checklistMissing() {
        #expect(DocsChecklist.apply([.init(index: 9, done: true)], to: checklist) == nil)
        #expect(DocsChecklist.apply([.init(index: -1, done: true)], to: checklist) == nil)
    }

    @Test("Una línea de tarea cambia solo su casilla")
    func setTask() {
        #expect(DocsChecklist.setTask("- [ ] Hola", done: true) == "- [x] Hola")
        #expect(DocsChecklist.setTask("  * [X] Hola", done: false) == "  * [ ] Hola")
        #expect(DocsChecklist.setTask("- Hola", done: true) == nil)
        #expect(DocsChecklist.setTask("Texto [ ]", done: true) == nil)
    }

    // MARK: Actas

    @Test("La huella de un acta coincide con minutesContentHash de la web")
    func minutesHash() {
        // Valores calculados con la función de planner/minutes-doc.js.
        #expect(DocsMinutes.contentHash("") == "0-811c9dc5")
        #expect(DocsMinutes.contentHash("# Acta\n\n- [ ] Revisar  presupuesto") == "w-b8b37511")
        #expect(DocsMinutes.contentHash("Reunión de diseño ñandú 🎉") == "q-9bbdf45a")
        #expect(DocsMinutes.contentHash("  hola\n\n mundo  ") == "a-5dfaaa76")
    }

    @Test("Guardar un acta: crear, actualizar o preguntar")
    func minutesPlan() {
        #expect(DocsMinutes.plan(existingBody: nil, generatedBody: "A", lastGeneratedHash: nil) == .create)
        let last = DocsMinutes.contentHash("Acta vieja")
        #expect(DocsMinutes.plan(existingBody: "Acta vieja", generatedBody: "Acta nueva", lastGeneratedHash: last) == .update)
        #expect(DocsMinutes.plan(existingBody: "Acta nueva", generatedBody: "Acta  nueva", lastGeneratedHash: nil) == .update)
        #expect(DocsMinutes.plan(existingBody: "Editada a mano", generatedBody: "Acta nueva", lastGeneratedHash: last) == .confirm)
    }

    // MARK: Historial

    @Test("Los conteos se piden solo en la primera página de un espacio")
    func queryItems() {
        func names(_ request: DocsPageRequest) -> [String: String] {
            Dictionary(uniqueKeysWithValues: DocsQuery.items(for: request).map { ($0.name, $0.value ?? "") })
        }
        let first = names(DocsPageRequest(space: .channel))
        #expect(first == ["space": "channel", "summary": "1", "counts": "1"])
        let next = names(DocsPageRequest(space: .personal, archived: true, query: "  plan  ", cursor: "abc"))
        #expect(next == ["space": "personal", "summary": "1", "archived": "1", "q": "plan", "cursor": "abc"])
        let all = names(DocsPageRequest(space: .all, limit: 500))
        #expect(all == ["space": "all", "summary": "1", "limit": "150"])
        let long = names(DocsPageRequest(space: .channel, query: String(repeating: "a", count: 300)))
        #expect(long["q"]?.count == 200)
        // Nunca `initial=1`: consume los «abrir» pendientes de Discord.
        #expect(DocsQuery.items(for: DocsPageRequest(space: .all)).allSatisfy { $0.name != "initial" })
    }

    private func doc(_ id: String, space: String = "channel", updated: String, archivedAt: String? = nil, archived: Bool = false) -> BardoDocument {
        var document = BardoDocument(
            id: id, space: space, role: space == "personal" ? "owner" : "channel", linkAccess: nil,
            title: id, updatedAt: updated, createdAt: updated, archived: archived
        )
        document.archivedAt = archivedAt
        return document
    }

    @Test("El historial se ordena como el servidor y no repite filas")
    func historyMerge() {
        let a = doc("a", updated: "2026-12-01T10:00:00Z")
        let b = doc("b", updated: "2026-12-02T10:00:00Z")
        let c = doc("c", updated: "2026-12-02T10:00:00Z")
        #expect(DocsHistoryMerge.sorted([a, b, c], archived: false).map(\.id) == ["c", "b", "a"])

        let oldArchive = doc("x", updated: "2026-12-05T00:00:00Z", archivedAt: "2026-11-01T00:00:00Z", archived: true)
        let newArchive = doc("y", updated: "2026-11-05T00:00:00Z", archivedAt: "2026-12-01T00:00:00Z", archived: true)
        #expect(DocsHistoryMerge.sorted([oldArchive, newArchive], archived: true).map(\.id) == ["y", "x"])

        var updatedA = a
        updatedA.description = "nueva"
        let merged = DocsHistoryMerge.appending([a, b], [updatedA, c])
        #expect(merged.map(\.id) == ["a", "b", "c"])
        #expect(merged.first?.description == "nueva")

        #expect(DocsHistoryMerge.belongs(a, space: .channel, archived: false))
        #expect(!DocsHistoryMerge.belongs(a, space: .personal, archived: false))
        #expect(!DocsHistoryMerge.belongs(oldArchive, space: .all, archived: false))
        #expect(DocsHistoryMerge.belongs(doc("p", space: "personal", updated: ""), space: .all, archived: false))
    }

    // MARK: Permisos

    @Test("Permisos como doc-space.js")
    func permissions() {
        let channel = doc("c", updated: "")
        #expect(channel.canEdit && channel.canManage && !channel.isSharedWithMe)
        let mine = BardoDocument(id: "m", space: "personal", role: nil, linkAccess: "none", title: "", updatedAt: nil, createdAt: nil, archived: false)
        #expect(mine.docRole == "owner" && mine.ownsPersonal && mine.spaceNote == "Solo tú")
        let viewer = BardoDocument(id: "v", space: "personal", role: "viewer", linkAccess: "read", title: "", updatedAt: nil, createdAt: nil, archived: false)
        #expect(!viewer.canEdit && !viewer.canManage && viewer.isSharedWithMe)
        #expect(viewer.spaceNote == "Compartido contigo · Solo lectura")
        let editor = BardoDocument(id: "e", space: "personal", role: "editor", linkAccess: "edit", title: "", updatedAt: nil, createdAt: nil, archived: false)
        #expect(editor.canEdit && !editor.canManage && editor.isSharedWithMe)
        #expect(editor.displayTitle == "Sin título")
    }

    // MARK: Texto

    @Test("Duplicar cambia el título del Markdown")
    func retitled() {
        let source = "# Plan\n\nCuerpo del plan."
        #expect(DocsText.retitled(source, from: "Plan", to: "Plan (copia)") == "# Plan (copia)\n\nCuerpo del plan.")
        // Sin título propio, el cuerpo queda entero.
        #expect(DocsText.retitled("Solo cuerpo.", from: "Plan", to: "Plan (copia)") == "# Plan (copia)\n\nSolo cuerpo.")
        #expect(DocsText.payloadMarkdown(title: "  ", body: "x") == "# Sin título\n\nx")
    }

    @Test("Copiar texto: viñetas, tareas y tablas como la web")
    func plainText() {
        let markdown = """
        # Plan

        Texto con **negrita**.

        - Uno
        1. Primero
        - [x] Hecha
        - [ ] Pendiente

        | A | B |
        | --- | --- |
        | 1 | 2 |

        ---
        """
        let text = DocsText.plainText(markdown: markdown, title: "Plan")
        #expect(!text.contains("# Plan"))
        #expect(text.contains("Texto con negrita."))
        #expect(text.contains("• Uno"))
        #expect(text.contains("1. Primero"))
        #expect(text.contains("☑ Hecha"))
        #expect(text.contains("☐ Pendiente"))
        #expect(text.contains("1 | 2"))
        #expect(text.contains("———"))
        #expect(!text.contains("\n\n\n"))
    }

    // MARK: Lector

    @Test("Cada bloque sabe su línea del Markdown, contando el título")
    func lineTracking() throws {
        let markdown = "# Plan\n\nIntro.\n\n## Parte\n\n- [ ] Tarea\n- Otra"
        let parsed = MarkdownDocument(markdown: markdown, title: "Plan")
        let lines = parsed.blocks.compactMap { parsed.lines[$0.id] }
        #expect(lines == [2, 4, 6])
        let task = try #require(parsed.tasks.first)
        #expect(task.line == 6)
        #expect(parsed.topLevelBlock(atOrBefore: 5).flatMap { parsed.lines[$0.id] } == 4)
        #expect(parsed.topLevelBlock(atOrBefore: 0).flatMap { parsed.lines[$0.id] } == 2)
        let anchor = MarkdownDocument.anchor(parsed.blocks[1].id)
        #expect(MarkdownDocument.blockID(fromAnchor: anchor) == parsed.blocks[1].id)
        #expect(parsed.heading(containing: parsed.blocks[2].id)?.text == "Parte")
    }

    @Test("<u> y <kbd> no se ven como etiquetas")
    func inlineTags() {
        let text = String(MarkdownInline.attributed("Pulsa <kbd>⌘K</kbd> y <u>subraya</u>").characters)
        #expect(text == "Pulsa ⌘K y subraya")
    }

    // MARK: Enlaces

    @Test("Enlace y mensaje para compartir como share-link.js")
    func shareLinks() throws {
        let url = DocsLinks.shareURL(documentID: "d-1", guildID: "g", channelID: "c", origin: URL(string: "https://bardo.app")!)
        #expect(url.absoluteString == "https://bardo.app/?guild=g&channel=c&document=d-1")
        #expect(DocsLinks.shareMessage(title: "Plan  Q3") == "Te comparto el documento «Plan Q3» en Bardo.")
        let long = DocsLinks.shareMessage(title: String(repeating: "a", count: 100))
        #expect(long.contains(String(repeating: "a", count: 79) + "…"))
        #expect(DocsFormat.channelLabel("general") == "#general")
        #expect(DocsFormat.channelLabel(nil) == "este canal")
    }

    // MARK: Demo

    @Test("Demo: archivo .docx con un ZIP válido")
    func storedZip() {
        #expect(StoredZip.crc32(Data("123456789".utf8)) == 0xCBF4_3926)
        let zip = StoredZip.archive([("a.txt", Data("hola".utf8))])
        #expect(zip.prefix(4) == Data([0x50, 0x4B, 0x03, 0x04]))
        #expect(zip.suffix(22).prefix(4) == Data([0x50, 0x4B, 0x05, 0x06]))
    }

    @Test("Demo: el historial pagina con cursor atado a la búsqueda")
    func demoPaging() throws {
        let store = DemoStore.shared
        let first = try store.documentPage(DocsPageRequest(space: .channel, limit: 2), in: "c-producto")
        #expect(first.documents.count == 2)
        #expect(first.counts != nil)
        #expect(first.documents.allSatisfy { $0.markdown == nil })
        let cursor = try #require(first.nextCursor)
        let second = try store.documentPage(DocsPageRequest(space: .channel, cursor: cursor, limit: 2), in: "c-producto")
        #expect(Set(first.documents.map(\.id)).isDisjoint(with: second.documents.map(\.id)))
        #expect(second.counts == nil)
        #expect(throws: BardoError.self) {
            try store.documentPage(DocsPageRequest(space: .channel, query: "otra", cursor: cursor), in: "c-producto")
        }
    }

    // MARK: Revisión

    private func readerDocument(archived: Bool = false, updatedAt: String = "2026-12-01T10:00:00.000Z") -> BardoDocument {
        var document = BardoDocument(
            id: "d-1", space: "channel", role: "channel", linkAccess: nil,
            title: "Plan", updatedAt: updatedAt, createdAt: updatedAt, archived: archived
        )
        document.markdown = "# Plan\n\n- [ ] Uno\n- [ ] Dos"
        return document
    }

    @Test("El lector toma lo que se hizo desde un menú (restaurar, mover)")
    func readerAbsorbsStoreChanges() {
        let model = DocumentReaderModel(documentID: "d-1", docs: DocsStore())
        model.adopt(readerDocument(archived: true))
        var restored = readerDocument(updatedAt: "2026-12-01T10:05:00.000Z")
        restored.markdown = "# Plan\n\n- [x] Uno\n- [ ] Dos"
        model.absorb(restored)
        #expect(model.loaded?.isArchived == false)
        #expect(model.loaded?.updatedAt == "2026-12-01T10:05:00.000Z")
        #expect(model.content?.tasks.first?.kind == .task(checked: true))
    }

    @Test("Con tareas sin guardar, el lector conserva su contenido y su versión base")
    func readerKeepsPendingTicks() {
        let model = DocumentReaderModel(documentID: "d-1", docs: DocsStore())
        model.adopt(readerDocument())
        model.toggleTask(1, done: true)
        var moved = readerDocument(updatedAt: "2026-12-01T10:05:00.000Z")
        moved = moved.replacing(space: "personal", role: .some("owner"), linkAccess: .some("none"))
        model.absorb(moved)
        #expect(model.loaded?.isPersonal == true)
        // La versión base no cambia: si el servidor tiene otra, el 409 reaplica las tareas.
        #expect(model.loaded?.updatedAt == "2026-12-01T10:00:00.000Z")
        #expect(model.loaded?.markdown?.contains("- [x] Dos") == true)
    }

    @Test("Actualizar la biblioteca pide la lista visible una sola vez y trae los conteos de «Todos»")
    func refreshAndCounts() async {
        let docs = DocsStore()
        docs.attach(DemoChannelAPI(channelID: "c-producto"))
        let recent = docs.page(space: .all, archived: false, query: "")
        let archived = docs.page(space: .channel, archived: true, query: "")
        await docs.loadFirstPage(archived)
        #expect(archived.isStale == false)
        await docs.refresh(recent)
        #expect(recent.isStale == false)
        #expect(archived.isStale == true)
        #expect(docs.documents.value?.map(\.id) == recent.rows.map(\.id))
        await docs.loadCounts()
        #expect(docs.spaceCounts[.channel] != nil)
        #expect(docs.spaceCounts[.personal] != nil)
    }
}

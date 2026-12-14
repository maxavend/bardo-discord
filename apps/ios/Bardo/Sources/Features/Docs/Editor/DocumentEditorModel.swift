import SwiftUI
import UIKit
import Observation

struct EditorFocusRequest: Equatable {
    enum Position: Equatable {
        case start
        case end
        case offset(Int)
    }

    let blockID: UUID
    let position: Position
    let token = UUID()
}

/// El diálogo de enlace: agregar, o editar, abrir y quitar uno existente.
struct EditorLinkPrompt: Identifiable, Equatable {
    let id = UUID()
    let blockID: UUID
    /// Lo que se convierte en enlace (o el enlace que se edita).
    let range: NSRange
    let url: String
    let isEditing: Bool
}

/// Dónde insertar una nota de voz elegida o grabada (el cursor al pedirla).
struct EditorInsertionPoint: Equatable {
    let blockID: UUID
    let offset: Int
}

/// Un documento en edición: sus bloques, el foco, el historial y el guardado.
/// Guarda solo, poco después de cada cambio, con las reglas de la web
/// (production-docs-sync.js): nunca pisa lo que guardó otra persona (guarda
/// tu versión como «copia en conflicto»), y lo escrito queda en el diario del
/// dispositivo (`DocsOutbox`) hasta que Bardo lo confirma.
@Observable
final class DocumentEditorModel {
    enum SaveStatus: Equatable {
        case saved
        case unsaved
        case saving
        /// Sin conexión: queda en el dispositivo y se envía al volver la red.
        case offline
        /// Esperando para reintentar (429, importación en curso…).
        case waiting(String)
        case failed(BardoError)
    }

    /// Un aviso que se muestra una vez sobre el editor.
    enum Notice: Equatable {
        case conflictCopy(title: String)
        case recreated
        case savedAsPersonal
        case storageFull

        var message: String {
            switch self {
            case .conflictCopy(let title):
                "Otra persona editó este documento al mismo tiempo. Guardamos tu versión como «\(title)»."
            case .recreated:
                "Ya no tienes acceso a ese documento. Guardamos tus cambios en un documento nuevo."
            case .savedAsPersonal:
                "No tienes permiso para crear documentos en este canal. Lo guardamos en tus documentos personales."
            case .storageFull:
                "No pudimos guardar una copia en este dispositivo. Libera espacio para no perder cambios sin conexión."
            }
        }

        var systemImage: String {
            switch self {
            case .storageFull: "externaldrive.badge.exclamationmark"
            default: "doc.on.doc"
            }
        }
    }

    enum HeaderField: Equatable {
        case title, description
    }

    /// nil: editor de un desplegable (no guarda por su cuenta).
    @ObservationIgnored let docs: DocsStore?
    private(set) var documentID: String?
    /// Al crear: lo deja en tus documentos personales.
    private(set) var personal: Bool
    var title: String {
        didSet { if title != oldValue { textEdited() } }
    }
    /// Descripción opcional bajo el título (≤1000 caracteres).
    var documentDescription: String {
        didSet { if documentDescription != oldValue { textEdited() } }
    }
    private(set) var blocks: [EditorBlock]
    private(set) var status: SaveStatus = .saved
    private(set) var notice: Notice?
    /// La última versión guardada, para volver al lector.
    private(set) var savedDocument: BardoDocument?

    // Foco y barra de formato
    private(set) var activeID: UUID?
    private(set) var activeMarks: Set<InlineMark> = []
    private(set) var focusRequest: EditorFocusRequest?
    private(set) var headerFocusRequest: (field: HeaderField, token: UUID)?
    /// El diálogo de enlace abierto (lo muestra la vista).
    var linkPrompt: EditorLinkPrompt?

    // Menú «/»
    private(set) var slash: EditorSlashTrigger?
    private(set) var slashSelection = 0
    /// Lo pone la vista según lo que ofrezca el módulo de Voz.
    var canPickVoice = false
    var canRecordVoice = false
    /// Pide a la vista la hoja de notas de voz o la grabadora.
    var voicePickerPoint: EditorInsertionPoint?
    var voiceRecorderPoint: EditorInsertionPoint?
    /// Nombre de una nota de voz por su id (lo da la biblioteca de Voz).
    @ObservationIgnored var voiceNoteName: ((String) -> String?)?
    /// Desplegable cuyo contenido se edita en una hoja.
    var editingToggle: EditorBlock?
    /// Bloque de primer nivel visible más arriba (lo informa el lienzo).
    @ObservationIgnored var topVisibleBlockID: UUID?

    // Historial
    private(set) var history = EditorHistory()
    @ObservationIgnored private var stable: EditorSnapshot
    @ObservationIgnored private var pendingTyping = false
    @ObservationIgnored private var settleTask: Task<Void, Never>?
    @ObservationIgnored private var restoring = false

    @ObservationIgnored private var views: [UUID: WeakTextView] = [:]
    @ObservationIgnored private weak var activeView: BlockUITextView?
    @ObservationIgnored private var dismissedSlashKey: String?

    // Guardado
    @ObservationIgnored private var baseUpdatedAt: String?
    @ObservationIgnored private var saved: DocsSignature
    @ObservationIgnored private var saveTask: Task<Void, Never>?
    @ObservationIgnored private var retryTask: Task<Void, Never>?
    @ObservationIgnored private var retryAttempt = 0
    @ObservationIgnored private var isSaving = false
    @ObservationIgnored private var saveAgain = false
    @ObservationIgnored private let clientID: String
    /// Firmas de lo que este editor envió: un 409 con una de ellas no es un conflicto.
    @ObservationIgnored private var sentSignatures: [DocsSignature] = []
    @ObservationIgnored private var recreated = false

    // Diario en el dispositivo
    @ObservationIgnored private var scope: String?
    @ObservationIgnored private let outbox: DocsOutbox
    @ObservationIgnored private var outboxID: String?

    var isNew: Bool { documentID == nil }
    var isEmbedded: Bool { docs == nil }

    /// Documento existente.
    init(document: BardoDocument, docs: DocsStore, outbox: DocsOutbox = .shared) {
        self.docs = docs
        self.outbox = outbox
        personal = document.isPersonal
        documentID = document.id
        clientID = document.id
        let title = document.displayTitle
        self.title = title
        documentDescription = document.description ?? ""
        let parsed = EditorMarkdown.blocks(from: document.markdown ?? "", title: title)
        let blocks = parsed.isEmpty ? [EditorBlock(kind: .paragraph)] : parsed
        self.blocks = blocks
        baseUpdatedAt = document.updatedAt
        savedDocument = document
        let markdown = EditorMarkdown.markdown(title: title, blocks: blocks)
        saved = DocsSignature(title: title, description: document.description ?? "", markdown: markdown)
        stable = EditorSnapshot(title: title, description: document.description ?? "", body: EditorMarkdown.body(blocks))
    }

    /// Documento nuevo: no existe en Bardo hasta que escribes algo.
    init(newIn docs: DocsStore, personal: Bool, outbox: DocsOutbox = .shared) {
        self.docs = docs
        self.outbox = outbox
        self.personal = personal
        clientID = UUID().uuidString.lowercased()
        title = ""
        documentDescription = ""
        blocks = [EditorBlock(kind: .paragraph)]
        saved = DocsSignature(title: "", description: "", markdown: "")
        stable = EditorSnapshot(title: "", description: "", body: "")
    }

    /// Borrador de un documento nuevo que quedó en el dispositivo.
    init(draft: DocsOutboxEntry, docs: DocsStore, outbox: DocsOutbox = .shared) {
        self.docs = docs
        self.outbox = outbox
        personal = draft.personal
        clientID = draft.clientID
        title = draft.title
        documentDescription = draft.description
        let parsed = EditorMarkdown.blocks(from: draft.markdown, title: EditorMarkdown.displayTitle(draft.title))
        blocks = parsed.isEmpty ? [EditorBlock(kind: .paragraph)] : parsed
        saved = DocsSignature(title: "", description: "", markdown: "")
        stable = EditorSnapshot(title: draft.title, description: draft.description, body: EditorMarkdown.body(parsed))
        outboxID = draft.id
        status = .unsaved
    }

    /// Contenido de un desplegable, editado en su propia hoja.
    init(embeddedMarkdown: String) {
        docs = nil
        outbox = .shared
        personal = false
        clientID = ""
        title = ""
        documentDescription = ""
        let parsed = EditorMarkdown.blocks(from: embeddedMarkdown, title: nil)
        blocks = parsed.isEmpty ? [EditorBlock(kind: .paragraph)] : parsed
        saved = DocsSignature(title: "", description: "", markdown: "")
        stable = EditorSnapshot(title: "", description: "", body: EditorMarkdown.body(parsed))
    }

    var activeBlock: EditorBlock? { activeID.flatMap(locate) }

    /// Markdown del cuerpo (sin título): lo usa el editor de un desplegable.
    var bodyMarkdown: String { EditorMarkdown.body(blocks) }

    // MARK: Números de las listas numeradas

    /// Número visible de cada ítem numerado, como lo mostrará la web.
    var orderedNumbers: [UUID: Int] {
        var result: [UUID: Int] = [:]
        var counters: [Int: Int] = [:]
        for block in blocks {
            guard block.kind.isList else {
                counters = [:]
                continue
            }
            counters = counters.filter { $0.key <= block.level }
            if block.kind == .ordered {
                let number = counters[block.level].map { $0 + 1 } ?? block.startNumber ?? 1
                counters[block.level] = number
                result[block.id] = number
            } else {
                counters[block.level] = nil
            }
        }
        return result
    }

    // MARK: Campos de texto y foco

    func register(_ view: BlockUITextView, for id: UUID) {
        views[id] = WeakTextView(view: view)
    }

    func unregister(_ view: BlockUITextView, for id: UUID) {
        if views[id]?.view === view { views[id] = nil }
    }

    func activate(_ id: UUID, view: BlockUITextView?) {
        activeID = id
        activeView = view
        if let view { selectionChanged(in: view) }
    }

    func deactivate(_ id: UUID) {
        // Al pasar de un bloque a otro llega primero este aviso: se espera un
        // instante para no esconder y volver a mostrar la barra.
        DispatchQueue.main.async { [weak self] in
            guard let self, self.activeID == id, self.activeView?.isFirstResponder != true else { return }
            self.activeID = nil
            self.activeView = nil
            self.slash = nil
        }
    }

    func focus(_ block: EditorBlock, at position: EditorFocusRequest.Position) {
        focusRequest = EditorFocusRequest(blockID: block.id, position: position)
    }

    func focusHandled(_ request: EditorFocusRequest) {
        if focusRequest == request { focusRequest = nil }
    }

    func focusHeader(_ field: HeaderField) {
        headerFocusRequest = (field, UUID())
    }

    func headerFocusHandled(_ token: UUID) {
        if headerFocusRequest?.token == token { headerFocusRequest = nil }
    }

    /// Lo que se escribe justo después de Intro, antes de que el bloque nuevo
    /// tenga el foco, se procesa como si ya estuviera ahí: el texto entra en
    /// orden, e Intro y los atajos funcionan igual.
    func redirectTyping(from block: EditorBlock?, text: String) -> Bool {
        guard let request = focusRequest, request.blockID != block?.id, !text.isEmpty,
              let target = locate(request.blockID), target.kind.isText else { return false }
        let offset: Int = switch request.position {
        case .start: 0
        case .end: target.text.length
        case .offset(let value): min(max(value, 0), target.text.length)
        }
        if text == "\n", !returnPressed(in: target, range: NSRange(location: offset, length: 0)) {
            return true
        }
        if text == " ", applyShortcut(in: target, cursor: offset, typedLength: 0) {
            return true
        }
        let updated = NSMutableAttributedString(attributedString: target.text)
        updated.insert(NSAttributedString(string: text), at: offset)
        target.text = updated
        focusRequest = EditorFocusRequest(blockID: target.id, position: .offset(offset + (text as NSString).length))
        textEdited()
        return true
    }

    /// Toque bajo el último bloque: sigue escribiendo al final.
    func focusEnd() {
        if let last = blocks.last, last.kind.isText, !last.kind.isCode {
            focus(last, at: .end)
        } else {
            structural {
                let block = EditorBlock(kind: .paragraph)
                blocks.append(block)
                focus(block, at: .start)
            }
        }
    }

    func focusFirstBlock() {
        if let first = blocks.first(where: { $0.kind.isText }) {
            focus(first, at: .start)
        } else {
            let block = EditorBlock(kind: .paragraph)
            blocks.insert(block, at: 0)
            focus(block, at: .start)
        }
    }

    func hideKeyboard() {
        activeView?.resignFirstResponder()
    }

    func selectionChanged(in textView: UITextView) {
        let range = textView.selectedRange
        var marks: Set<InlineMark> = []
        if range.length == 0 {
            marks = Set(InlineMark.allCases.filter { textView.typingAttributes[$0.key] as? Bool == true })
        } else if textView.attributedText.length > 0 {
            let attributes = textView.attributedText.attributes(at: min(range.location, textView.attributedText.length - 1), effectiveRange: nil)
            marks = Set(InlineMark.allCases.filter { attributes[$0.key] as? Bool == true })
        }
        if marks != activeMarks { activeMarks = marks }
        if let id = activeID, let block = locate(id) { updateSlash(for: block, in: textView) }
    }

    // MARK: Formato

    func toggle(_ mark: InlineMark) {
        guard let view = activeView, let block = activeBlock, block.kind.allowsInlineFormat else { return }
        let range = view.selectedRange
        let dimmed = block.kind == .task(checked: true)
        if range.length == 0 {
            var typing = view.typingAttributes
            typing[mark.key] = typing[mark.key] as? Bool == true ? nil : true
            view.typingAttributes = EditorStyle.attributes(typing, kind: block.kind, dimmed: dimmed, traits: view.traitCollection)
            selectionChanged(in: view)
            return
        }
        let storage = view.textStorage
        var allOn = true
        storage.enumerateAttribute(mark.key, in: range) { value, _, stop in
            if value as? Bool != true {
                allOn = false
                stop.pointee = true
            }
        }
        structural {
            storage.beginEditing()
            if allOn {
                storage.removeAttribute(mark.key, range: range)
            } else {
                storage.addAttribute(mark.key, value: true, range: range)
                // Código y el resto no se mezclan, como en la web.
                if mark == .code { storage.removeAttribute(.bardoLink, range: range) }
            }
            EditorStyle.restyle(storage, in: range, kind: block.kind, dimmed: dimmed, traits: view.traitCollection)
            storage.endEditing()
            view.selectedRange = range
            view.commit?()
        }
    }

    /// «Quitar formato»: negrita, cursiva, subrayado, tachado y código (los
    /// enlaces y las teclas se quedan, como en la web).
    func clearFormatting() {
        guard let view = activeView, let block = activeBlock, block.kind.allowsInlineFormat else { return }
        let range = view.selectedRange
        let dimmed = block.kind == .task(checked: true)
        if range.length == 0 {
            var typing = view.typingAttributes
            for mark in InlineMark.allCases { typing[mark.key] = nil }
            view.typingAttributes = EditorStyle.attributes(typing, kind: block.kind, dimmed: dimmed, traits: view.traitCollection)
            selectionChanged(in: view)
            return
        }
        structural {
            let storage = view.textStorage
            storage.beginEditing()
            for mark in InlineMark.allCases { storage.removeAttribute(mark.key, range: range) }
            EditorStyle.restyle(storage, in: range, kind: block.kind, dimmed: dimmed, traits: view.traitCollection)
            storage.endEditing()
            view.selectedRange = range
            view.commit?()
        }
    }

    /// Abre el diálogo de enlace. Con el cursor en un enlace, lo edita.
    func requestLink() {
        guard let view = activeView, let block = activeBlock, block.kind.allowsInlineFormat else { return }
        if let link = linkRange(in: view) {
            linkPrompt = EditorLinkPrompt(blockID: block.id, range: link.range, url: link.url, isEditing: true)
        } else {
            linkPrompt = EditorLinkPrompt(blockID: block.id, range: view.selectedRange, url: "", isEditing: false)
        }
    }

    /// El enlace bajo el cursor o la selección, con su tramo completo.
    func linkRange(in view: UITextView) -> (range: NSRange, url: String)? {
        let text = view.attributedText ?? NSAttributedString()
        guard text.length > 0 else { return nil }
        let selection = view.selectedRange
        var probes = [selection.location]
        if selection.length == 0, selection.location > 0 { probes.append(selection.location - 1) }
        for location in probes where location < text.length {
            var effective = NSRange()
            if let url = text.attribute(.bardoLink, at: location, longestEffectiveRange: &effective,
                                        in: NSRange(location: 0, length: text.length)) as? String, !url.isEmpty {
                return (effective, url)
            }
        }
        return nil
    }

    /// Guarda el enlace: edita el existente, convierte lo seleccionado o, sin
    /// selección, inserta la dirección como texto (como la web).
    func applyLink(_ raw: String, prompt: EditorLinkPrompt) {
        guard let url = EditorLink.normalize(raw), let block = locate(prompt.blockID) else { return }
        structural {
            let text = NSMutableAttributedString(attributedString: block.text)
            var range = clamp(prompt.range, to: text.length)
            if range.length == 0 && !prompt.isEditing {
                text.insert(NSAttributedString(string: url), at: range.location)
                range = NSRange(location: range.location, length: (url as NSString).length)
            }
            text.removeAttribute(.bardoCode, range: range)
            text.addAttribute(.bardoLink, value: url, range: range)
            block.text = text
            focus(block, at: .offset(range.location + range.length))
        }
    }

    func removeLink(_ prompt: EditorLinkPrompt) {
        guard let block = locate(prompt.blockID) else { return }
        structural {
            let text = NSMutableAttributedString(attributedString: block.text)
            text.removeAttribute(.bardoLink, range: clamp(prompt.range, to: text.length))
            block.text = text
            focus(block, at: .offset(prompt.range.location + prompt.range.length))
        }
    }

    private func clamp(_ range: NSRange, to length: Int) -> NSRange {
        let location = min(max(range.location, 0), length)
        return NSRange(location: location, length: min(max(range.length, 0), length - location))
    }

    // MARK: Tipo y estructura

    func setKind(_ choice: EditorBlockChoice, for block: EditorBlock) {
        structural { applyKind(choice, to: block) }
    }

    private func applyKind(_ choice: EditorBlockChoice, to block: EditorBlock) {
        guard !block.isCell else { return }
        var kind = choice.kind
        // Cambiar entre tipos de lista conserva lo marcado de una tarea.
        if case .task(let checked) = block.kind, choice == .task { kind = .task(checked: checked) }
        if case .callout = block.kind, choice == .callout { kind = block.kind }
        if case .code = block.kind, choice == .code { kind = block.kind }
        guard kind != block.kind else { return }
        if !kind.isList { block.level = 0 }
        if kind.isCode || block.kind.isCode {
            // El código no lleva formato; al salir de él, el texto queda simple.
            block.text = NSAttributedString(string: block.text.string)
        }
        block.kind = kind
    }

    func toggleTask(_ block: EditorBlock) {
        guard case .task(let checked) = block.kind else { return }
        structural { block.kind = .task(checked: !checked) }
    }

    /// Tab / ⇧Tab y los botones de sangría. Como la web: hasta 6 niveles.
    func indent(_ block: EditorBlock, by delta: Int) {
        guard block.kind.isList, let index = index(of: block) else { return }
        // Como mucho un nivel más que el ítem anterior.
        let previous = index > 0 && blocks[index - 1].kind.isList ? blocks[index - 1].level : -1
        let level = min(max(block.level + delta, 0), previous + 1, 5)
        guard level != block.level else { return }
        structural { block.level = level }
    }

    func insertDivider(after block: EditorBlock?) {
        structural {
            let position = block.flatMap { topLevel(of: $0) }.flatMap { index(of: $0) }.map { $0 + 1 } ?? blocks.count
            let paragraph = EditorBlock(kind: .paragraph)
            blocks.insert(contentsOf: [EditorBlock(kind: .divider), paragraph], at: position)
            focus(paragraph, at: .start)
        }
    }

    func insertTable(at point: EditorInsertionPoint?) {
        structural {
            let table = EditorBlock.table(EditorTable.makeDefault())
            insert(table, at: point)
            if let first = table.table?.rows.dropFirst().first?.first ?? table.table?.rows.first?.first {
                focus(first, at: .start)
            }
        }
    }

    func insertToggle(at point: EditorInsertionPoint?) {
        let toggle = EditorBlock.toggle(EditorToggle.makeDefault())
        structural { insert(toggle, at: point) }
        editingToggle = toggle
    }

    /// Dónde está el cursor ahora (para insertar algo ahí).
    var currentInsertionPoint: EditorInsertionPoint? {
        guard let block = activeBlock else { return blocks.last.map { EditorInsertionPoint(blockID: $0.id, offset: $0.text.length) } }
        return EditorInsertionPoint(blockID: block.id, offset: activeView?.selectedRange.location ?? block.text.length)
    }

    /// Inserta una nota de voz donde estaba el cursor al pedirla (o al final).
    /// Con `transcript`, la transcripción entra debajo como texto: el audio vive
    /// solo en este dispositivo, pero el texto llega a la web y a los demás.
    func insertVoiceNote(_ reference: VoiceNoteReference, at point: EditorInsertionPoint?, transcript: String? = nil) {
        guard VoiceNoteReference.isValidID(reference.id) else { return }
        structural {
            let block = EditorBlock(kind: .voiceNote(id: reference.id, name: reference.name))
            insert(block, at: point)
            let text = transcript?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            guard !text.isEmpty, let index = blocks.firstIndex(where: { $0.id == block.id }) else { return }
            let paragraphs = text.components(separatedBy: .newlines)
                .map { $0.trimmingCharacters(in: .whitespaces) }
                .filter { !$0.isEmpty }
                .map { EditorBlock(kind: .quote, text: NSAttributedString(string: $0)) }
            blocks.insert(contentsOf: paragraphs, at: index + 1)
            if let last = paragraphs.last { focus(last, at: .end) }
        }
    }

    /// Como insertVoiceNote() de la web: en un párrafo se parte en el cursor;
    /// en otro bloque (lista, tabla…) se agrega debajo. Si lo siguiente no es
    /// texto, queda un párrafo vacío para seguir escribiendo.
    private func insert(_ newBlock: EditorBlock, at point: EditorInsertionPoint?) {
        var position = blocks.count
        if let point, let anchor = locate(point.blockID), let top = topLevel(of: anchor), let index = index(of: top) {
            position = index + 1
            if anchor === top, anchor.kind == .paragraph {
                let offset = min(max(point.offset, 0), anchor.text.length)
                if anchor.isEmpty {
                    blocks.remove(at: index)
                    position = index
                } else if offset == 0 {
                    position = index
                } else if offset < anchor.text.length {
                    let right = anchor.text.attributedSubstring(from: NSRange(location: offset, length: anchor.text.length - offset))
                    anchor.text = anchor.text.attributedSubstring(from: NSRange(location: 0, length: offset))
                    blocks.insert(EditorBlock(kind: .paragraph, text: right), at: index + 1)
                }
            }
        }
        blocks.insert(newBlock, at: position)
        let next = position + 1 < blocks.count ? blocks[position + 1] : nil
        if next == nil || next?.kind.isText == false {
            let paragraph = EditorBlock(kind: .paragraph)
            blocks.insert(paragraph, at: position + 1)
            if newBlock.kind.isText == false, newBlock.kind != .table { focus(paragraph, at: .start) }
        } else if let next, newBlock.kind != .table, newBlock.kind != .toggle {
            focus(next, at: .start)
        }
    }

    func move(_ block: EditorBlock, by delta: Int) {
        guard let index = index(of: block) else { return }
        let target = index + delta
        guard blocks.indices.contains(target) else { return }
        structural {
            blocks.swapAt(index, target)
            // Lo movido cuenta como cambiado: así su lista se escribe de nuevo.
            block.touch()
            markStructureChanged(around: [index, target])
        }
    }

    /// Arrastrar un bloque: lo deja antes del bloque `target` (o al final).
    func move(_ id: UUID, before target: UUID?) {
        guard let from = blocks.firstIndex(where: { $0.id == id }), id != target else { return }
        structural {
            let block = blocks.remove(at: from)
            let to = target.flatMap { id in blocks.firstIndex { $0.id == id } } ?? blocks.count
            blocks.insert(block, at: to)
            block.touch()
            markStructureChanged(around: [from - 1, from, to - 1, to, to + 1])
        }
    }

    /// Reordenar desde la lista de bloques (List.onMove).
    func moveBlocks(from offsets: IndexSet, to destination: Int) {
        structural {
            let moved = offsets.map { blocks[$0] }
            blocks.move(fromOffsets: offsets, toOffset: destination)
            for block in moved { block.touch() }
            markStructureChanged(around: Array(blocks.indices))
        }
    }

    func remove(_ block: EditorBlock) {
        guard let index = index(of: block) else { return }
        structural {
            blocks.remove(at: index)
            if blocks.isEmpty { blocks = [EditorBlock(kind: .paragraph)] }
            markStructureChanged(around: [index - 1, index])
            if let neighbor = (index > 0 ? blocks[index - 1] : blocks.first), neighbor.kind.isText {
                focus(neighbor, at: .end)
            }
        }
    }

    func canMove(_ block: EditorBlock, by delta: Int) -> Bool {
        guard let index = index(of: block) else { return false }
        return blocks.indices.contains(index + delta)
    }

    // MARK: Tablas y desplegables

    /// La celda activa y su tabla, para «Opciones de tabla».
    var activeCell: (block: EditorBlock, table: EditorTable)? {
        guard let block = activeBlock, let table = block.containingTable else { return nil }
        return (block, table)
    }

    func performTable(_ action: EditorTable.Action, cell: EditorBlock) {
        guard let table = cell.containingTable, let position = table.position(of: cell),
              let tableBlock = blocks.first(where: { $0.table === table }) else { return }
        if action == .deleteTable {
            remove(tableBlock)
            return
        }
        structural {
            if let target = table.perform(action, at: position) { focus(target, at: .end) }
        }
    }

    /// Tab en una celda: a la siguiente (al final, agrega una fila como la web).
    func moveToNextCell(from cell: EditorBlock, backwards: Bool) {
        guard let table = cell.containingTable, let position = table.position(of: cell) else { return }
        let columns = table.columnCount
        var flat = position.row * columns + position.column + (backwards ? -1 : 1)
        if flat < 0 { flat = 0 }
        if flat >= table.rows.count * columns {
            performTable(.rowBelow, cell: table.rows[table.rows.count - 1][0])
            flat = table.rows.count * columns - columns
        }
        let target = table.rows[flat / columns][flat % columns]
        focus(target, at: .end)
    }

    func setToggleSummary(_ summary: String, for block: EditorBlock) {
        guard let toggle = block.toggle, toggle.summary != summary else { return }
        toggle.summary = String(summary.prefix(300))
        textEdited()
    }

    func setToggleBody(_ markdown: String, for block: EditorBlock) {
        guard let toggle = block.toggle, toggle.body != markdown else { return }
        structural { toggle.body = markdown }
    }

    // MARK: Menú «/»

    var slashItems: [EditorSlashItem] {
        guard let slash else { return [] }
        return EditorSlashItem.matching(slash.query, canPickVoice: canPickVoice, canRecordVoice: canRecordVoice)
    }

    var isSlashMenuVisible: Bool { slash != nil && !slashItems.isEmpty }

    private func updateSlash(for block: EditorBlock, in view: UITextView) {
        let selection = view.selectedRange
        guard block.kind.isText, !block.kind.isCode, !block.isCell, selection.length == 0,
              let found = EditorSlash.trigger(in: view.text ?? "", caret: selection.location) else {
            if slash != nil { slash = nil }
            if dismissedSlashKey?.hasPrefix(block.id.uuidString) == true, slash == nil { dismissedSlashKey = nil }
            return
        }
        let key = "\(block.id.uuidString):\(found.range.location)"
        guard dismissedSlashKey != key else {
            if slash != nil { slash = nil }
            return
        }
        let trigger = EditorSlashTrigger(blockID: block.id, range: found.range, query: found.query)
        if trigger != slash {
            if trigger.query != slash?.query || trigger.blockID != slash?.blockID { slashSelection = 0 }
            slash = trigger
        }
    }

    func moveSlashSelection(by delta: Int) {
        let count = slashItems.count
        guard count > 0 else { return }
        slashSelection = (slashSelection + delta + count) % count
    }

    /// Esc: cierra este menú (otra «/» más adelante lo vuelve a abrir).
    func dismissSlash() {
        guard let slash else { return }
        dismissedSlashKey = "\(slash.blockID.uuidString):\(slash.range.location)"
        self.slash = nil
    }

    func chooseSelectedSlashItem() {
        let items = slashItems
        guard items.indices.contains(slashSelection) else { return }
        choose(items[slashSelection])
    }

    /// Borra «/consulta» (solo eso) y aplica lo elegido.
    func choose(_ item: EditorSlashItem) {
        guard let trigger = slash, let block = locate(trigger.blockID) else { return }
        slash = nil
        dismissedSlashKey = nil
        var caret = trigger.range.location
        structural {
            let text = NSMutableAttributedString(attributedString: block.text)
            if NSMaxRange(trigger.range) <= text.length,
               (text.string as NSString).substring(with: trigger.range) == "/\(trigger.query)" {
                text.deleteCharacters(in: trigger.range)
                block.text = text
            } else {
                caret = min(caret, text.length)
            }
            let point = EditorInsertionPoint(blockID: block.id, offset: caret)
            if let choice = item.choice {
                applyKind(choice, to: block)
                focus(block, at: .offset(caret))
                return
            }
            switch item {
            case .table:
                let table = EditorBlock.table(EditorTable.makeDefault())
                insert(table, at: point)
                if let first = table.table?.rows.dropFirst().first?.first { focus(first, at: .start) }
            case .divider:
                if block.isEmpty, block.kind == .paragraph, let index = index(of: block) {
                    block.kind = .divider
                    let paragraph = EditorBlock(kind: .paragraph)
                    blocks.insert(paragraph, at: index + 1)
                    focus(paragraph, at: .start)
                } else {
                    let index = index(of: block) ?? blocks.count - 1
                    let paragraph = EditorBlock(kind: .paragraph)
                    blocks.insert(contentsOf: [EditorBlock(kind: .divider), paragraph], at: index + 1)
                    focus(paragraph, at: .start)
                }
            case .toggle:
                let toggle = EditorBlock.toggle(EditorToggle.makeDefault())
                insert(toggle, at: point)
                editingToggle = toggle
            case .pickVoice:
                focus(block, at: .offset(caret))
                voicePickerPoint = point
            case .recordVoice:
                focus(block, at: .offset(caret))
                voiceRecorderPoint = point
            default:
                break
            }
        }
    }

    // MARK: Teclado

    /// Intro: parte el bloque, sale de una lista vacía o cierra el código.
    func returnPressed(in block: EditorBlock, range: NSRange) -> Bool {
        if isSlashMenuVisible, slash?.blockID == block.id {
            chooseSelectedSlashItem()
            return false
        }
        // En una celda, Intro es un salto de línea («<br>» al guardar).
        if block.isCell { return true }
        guard let index = index(of: block) else { return false }
        let text = block.text
        let plain = text.string

        if block.kind.isCode || block.kind.isCallout {
            // Como la web: salto de línea; dos Intro seguidos al final salen a un párrafo.
            let atEnd = range.location == text.length && range.length == 0
            guard atEnd, plain.isEmpty || plain.hasSuffix("\n") else { return true }
            structural {
                if plain.hasSuffix("\n") {
                    block.text = text.attributedSubstring(from: NSRange(location: 0, length: text.length - 1))
                }
                insertParagraph(after: index)
            }
            return false
        }

        if block.kind.isList, plain.isEmpty {
            structural {
                if case .task = block.kind {
                    // Una tarea vacía vuelve a texto (bardo-editor-kit.js).
                    block.kind = .paragraph
                    block.level = 0
                } else if block.level > 0 {
                    block.level -= 1
                } else {
                    block.kind = .paragraph
                }
            }
            return false
        }

        if block.kind == .paragraph, plain.trimmingCharacters(in: .whitespaces) == "---" {
            structural {
                block.text = NSAttributedString()
                block.kind = .divider
                insertParagraph(after: index)
            }
            return false
        }

        // Al inicio de un bloque con texto: se abre uno vacío arriba.
        if range.location == 0, range.length == 0, !plain.isEmpty {
            structural {
                let above = EditorBlock(kind: block.kind.isList ? block.kind.next : .paragraph, level: block.level)
                blocks.insert(above, at: index)
            }
            return false
        }

        structural {
            let left = text.attributedSubstring(from: NSRange(location: 0, length: range.location))
            let rightStart = range.location + range.length
            let right = text.attributedSubstring(from: NSRange(location: rightStart, length: text.length - rightStart))
            let next = EditorBlock(kind: block.kind.next, level: block.kind.isList ? block.level : 0, text: right)
            block.text = left
            blocks.insert(next, at: index + 1)
            focus(next, at: .start)
        }
        return false
    }

    private func insertParagraph(after index: Int) {
        let paragraph = EditorBlock(kind: .paragraph)
        blocks.insert(paragraph, at: index + 1)
        focus(paragraph, at: .start)
    }

    /// Borrar al inicio: sube un nivel, vuelve a texto o se une al bloque anterior.
    func deleteAtStart(_ block: EditorBlock) {
        guard !block.isCell, let index = index(of: block) else { return }
        if block.kind.isList, block.level > 0 {
            structural { block.level -= 1 }
            return
        }
        if block.kind != .paragraph {
            setKind(.text, for: block)
            return
        }
        guard index > 0 else { return }
        let previous = blocks[index - 1]
        switch previous.kind {
        case .divider:
            structural { blocks.remove(at: index - 1) }
        case .preserved, .table, .toggle, .voiceNote:
            // Una tabla o nota de voz no se borra por accidente: se quita desde su menú.
            if block.isEmpty {
                structural { blocks.remove(at: index) }
            }
        default:
            let joinAt = previous.text.length
            structural {
                let merged = NSMutableAttributedString(attributedString: previous.text)
                merged.append(block.text)
                // Se enfoca antes de quitar el bloque, así el teclado no se cierra.
                views[previous.id]?.view?.becomeFirstResponder()
                previous.text = merged
                blocks.remove(at: index)
                focus(previous, at: .offset(joinAt))
            }
        }
    }

    /// Atajos de Markdown al escribir un espacio: «- », «1. », «[] », «# », «> », «``` ».
    func applyShortcut(in block: EditorBlock, cursor: Int, typedLength: Int) -> Bool {
        guard !block.isCell, typedLength == 0, cursor > 0, cursor <= 6, cursor <= block.text.length else { return false }
        let prefix = (block.text.string as NSString).substring(to: cursor)
        var kind: EditorBlockKind?
        var start: Int?
        switch block.kind {
        case .paragraph:
            switch prefix {
            case "-", "*", "+": kind = .bullet
            case "[]", "[ ]": kind = .task(checked: false)
            case "[x]", "[X]": kind = .task(checked: true)
            case "#": kind = .heading(1)
            case "##": kind = .heading(2)
            case "###": kind = .heading(3)
            case ">": kind = .quote
            case "```": kind = .code(language: "")
            default:
                if let match = prefix.wholeMatch(of: #/(\d{1,9})[.)]/#), let number = Int(match.1) {
                    kind = .ordered
                    start = number
                }
            }
        case .bullet:
            if ["[]", "[ ]"].contains(prefix) { kind = .task(checked: false) }
            if ["[x]", "[X]"].contains(prefix) { kind = .task(checked: true) }
        default:
            break
        }
        guard let kind else { return false }
        structural {
            let rest = block.text.attributedSubstring(from: NSRange(location: cursor, length: block.text.length - cursor))
            block.text = kind.isCode ? NSAttributedString(string: rest.string) : rest
            block.kind = kind
            if let start { block.startNumber = start }
            focus(block, at: .start)
        }
        return true
    }

    /// Pegar varias líneas: se leen como Markdown y entran como bloques.
    func paste(_ text: String, into block: EditorBlock, range: NSRange) {
        guard let index = index(of: block) else { return }
        let pasted = EditorMarkdown.blocks(from: text, title: nil)
        guard !pasted.isEmpty else { return }
        structural {
            let current = block.text
            let left = current.attributedSubstring(from: NSRange(location: 0, length: range.location))
            let rightStart = range.location + range.length
            let right = current.attributedSubstring(from: NSRange(location: rightStart, length: current.length - rightStart))

            var inserted = pasted
            var insertAt = index + 1
            if left.length == 0, block.kind == .paragraph {
                // Bloque vacío: lo pegado lo reemplaza.
                blocks.remove(at: index)
                insertAt = index
            } else {
                block.text = left
            }
            if right.length > 0 {
                inserted.append(EditorBlock(kind: .paragraph, text: right))
            }
            blocks.insert(contentsOf: inserted, at: insertAt)
            if let last = inserted.last(where: { $0.kind.isText }) {
                focus(last, at: right.length > 0 ? .start : .end)
            }
        }
    }

    /// Pegar «bardo-voice:id»: entra la nota con su nombre de la biblioteca.
    func pasteVoiceNote(id: String, into block: EditorBlock, at offset: Int) {
        let name = voiceNoteName?(id) ?? "Nota de voz"
        insertVoiceNote(VoiceNoteReference(id: id, name: name), at: EditorInsertionPoint(blockID: block.id, offset: offset))
    }

    /// Pegar una dirección sobre lo seleccionado: lo convierte en enlace (como Notas).
    func pasteLink(_ url: String, over range: NSRange, in block: EditorBlock) {
        applyLink(url, prompt: EditorLinkPrompt(blockID: block.id, range: range, url: "", isEditing: true))
    }

    // MARK: Historial

    var canUndo: Bool { history.canUndo }
    var canRedo: Bool { history.canRedo }

    /// Lo escrito en un campo de texto: se agrupa hasta una pausa.
    func textEdited() {
        guard !restoring else { return }
        beginChange()
        settleTask?.cancel()
        settleTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(900))
            guard !Task.isCancelled else { return }
            self?.settle()
        }
        didEdit()
    }

    /// Un cambio de estructura: un paso propio en el historial.
    private func structural(_ change: () -> Void) {
        guard !restoring else {
            change()
            return
        }
        settle()
        beginChange()
        change()
        settle()
        didEdit()
    }

    private func beginChange() {
        guard !pendingTyping else { return }
        history.record(stable)
        pendingTyping = true
    }

    private func settle() {
        settleTask?.cancel()
        guard pendingTyping else { return }
        pendingTyping = false
        stable = snapshot()
        journal()
    }

    private func snapshot() -> EditorSnapshot {
        var snapshot = EditorSnapshot(title: title, description: documentDescription, body: EditorMarkdown.body(blocks))
        if let active = activeBlock, let top = topLevel(of: active), let index = index(of: top) {
            snapshot.focusIndex = index
            snapshot.focusOffset = active === top ? (activeView?.selectedRange.location ?? 0) : 0
        }
        return snapshot
    }

    func undo() {
        settle()
        guard let previous = history.undo(current: snapshot()) else { return }
        restore(previous)
    }

    func redo() {
        settle()
        guard let next = history.redo(current: snapshot()) else { return }
        restore(next)
    }

    private func restore(_ snapshot: EditorSnapshot) {
        restoring = true
        title = snapshot.title
        documentDescription = snapshot.description
        let parsed = EditorMarkdown.blocks(from: snapshot.body, title: nil)
        blocks = parsed.isEmpty ? [EditorBlock(kind: .paragraph)] : parsed
        restoring = false
        slash = nil
        stable = snapshot
        pendingTyping = false
        if let index = snapshot.focusIndex, blocks.indices.contains(index), blocks[index].kind.isText {
            focus(blocks[index], at: .offset(snapshot.focusOffset))
        } else {
            activeID = nil
        }
        journal()
        didEdit()
    }

    // MARK: Guardar

    /// Hay cambios que se perderían si se descartara ahora.
    var hasUnsavedChanges: Bool {
        guard !isEmbedded, !(isNew && isBlank) else { return false }
        return currentSignature != saved
    }

    private var currentMarkdown: String { EditorMarkdown.markdown(title: title, blocks: blocks) }
    private var currentSignature: DocsSignature {
        DocsSignature(title: title, description: documentDescription, markdown: currentMarkdown)
    }

    /// Un documento nuevo sin título ni texto no se crea.
    private var isBlank: Bool {
        title.mdTrimmed.isEmpty && documentDescription.mdTrimmed.isEmpty
            && blocks.allSatisfy { $0.kind.isText && $0.text.string.mdTrimmed.isEmpty }
    }

    func didEdit() {
        guard !isEmbedded else { return }
        if status != .saving { status = .unsaved }
        saveTask?.cancel()
        saveTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(1.2))
            guard !Task.isCancelled else { return }
            // El guardado corre aparte: un cambio nuevo no debe cortar la petición.
            Task { await self?.save() }
        }
    }

    /// Conecta el editor con el diario del canal y recupera lo que quedó sin
    /// enviar de una sesión anterior.
    func attach(scope: String) {
        guard !isEmbedded, self.scope != scope else { return }
        self.scope = scope
        if let documentID {
            outboxID = documentID
            if let pending = outbox.entry(documentID, in: scope), pending.signature != saved {
                if pending.baseUpdatedAt == baseUpdatedAt {
                    // Lo tuyo se escribió sobre esta misma versión: se recupera y se envía.
                    restoring = true
                    title = pending.title
                    documentDescription = pending.description
                    let parsed = EditorMarkdown.blocks(from: pending.markdown, title: EditorMarkdown.displayTitle(pending.title))
                    blocks = parsed.isEmpty ? [EditorBlock(kind: .paragraph)] : parsed
                    restoring = false
                    stable = snapshot()
                    didEdit()
                } else if let docs {
                    // Otra persona guardó después: lo tuyo se guarda como copia.
                    let outbox = self.outbox
                    Task {
                        let result = await outbox.send(pending, docs: docs)
                        if case .redirected = result { outbox.remove(pending.id, ifMatching: pending.signature, in: scope) }
                        if case .sent = result { outbox.remove(pending.id, ifMatching: pending.signature, in: scope) }
                    }
                }
            }
        } else if outboxID == nil {
            outboxID = "local-\(clientID)"
        }
        if let outboxID { outbox.lock(outboxID) }
    }

    func detach() {
        if let outboxID { outbox.unlock(outboxID) }
    }

    /// Escribe lo actual en el diario del dispositivo (sobrevive a cerrar la app).
    private func journal() {
        guard !isEmbedded, let scope, let outboxID else { return }
        let signature = currentSignature
        if signature == saved || (isNew && isBlank) {
            outbox.remove(outboxID, in: scope)
            return
        }
        let entry = DocsOutboxEntry(
            id: outboxID,
            documentID: documentID,
            clientID: clientID,
            title: title,
            description: documentDescription,
            markdown: currentMarkdown,
            baseUpdatedAt: baseUpdatedAt,
            personal: personal,
            savedAt: .now
        )
        if !outbox.upsert(entry, in: scope) {
            notice = .storageFull
        } else if notice == .storageFull {
            notice = nil
        }
    }

    func dismissNotice() { notice = nil }

    /// Guarda si hay cambios. Devuelve false si quedó algo sin guardar.
    @discardableResult
    func save() async -> Bool {
        guard let docs else { return true }
        if isSaving {
            saveAgain = true
            return false
        }
        settle()
        let signature = currentSignature
        if isNew && isBlank {
            status = .saved
            return true
        }
        guard signature != saved else {
            status = .saved
            return true
        }
        journal()

        isSaving = true
        status = .saving
        retryTask?.cancel()
        let markdown = signature.markdown
        let edit = DocumentEdit(
            title: signature.title,
            markdown: markdown,
            baseUpdatedAt: isNew ? nil : baseUpdatedAt,
            space: isNew && personal ? "personal" : nil,
            description: signature.description,
            id: isNew ? clientID : nil
        )
        remember(signature)
        do {
            let document: BardoDocument
            if let documentID {
                document = try await docs.updateDocument(id: documentID, edit)
            } else {
                document = try await docs.createDocument(edit)
            }
            isSaving = false
            adopt(document, signature: signature)
            return await finishSave()
        } catch {
            isSaving = false
            return await recover(from: error.asBardoError, edit: edit, signature: signature, docs: docs)
        }
    }

    /// Lo guardado pasa a ser la base de lo siguiente.
    private func adopt(_ document: BardoDocument, signature: DocsSignature) {
        let previousOutboxID = outboxID
        documentID = document.id
        baseUpdatedAt = document.updatedAt
        personal = document.isPersonal
        saved = signature
        var stored = document
        if stored.markdown == nil { stored.markdown = signature.markdown }
        if stored.description == nil { stored.description = signature.description }
        savedDocument = stored
        retryAttempt = 0
        if let scope {
            if let previousOutboxID, previousOutboxID != document.id {
                outbox.unlock(previousOutboxID)
                outbox.remove(previousOutboxID, in: scope)
            }
            outboxID = document.id
            outbox.lock(document.id)
            outbox.remove(document.id, ifMatching: signature, in: scope)
        }
    }

    private func finishSave() async -> Bool {
        if saveAgain || currentSignature != saved {
            saveAgain = false
            status = .unsaved
            return await save()
        }
        status = .saved
        return true
    }

    private func remember(_ signature: DocsSignature) {
        sentSignatures.append(signature)
        if sentSignatures.count > 20 { sentSignatures.removeFirst() }
    }

    /// Reglas de la web para cada rechazo (production-docs-sync.js processEntry).
    private func recover(from failure: BardoError, edit: DocumentEdit, signature: DocsSignature, docs: DocsStore) async -> Bool {
        switch (failure.status, failure.code) {
        case (409?, "import_pending"?):
            status = .waiting("Bardo todavía está importando este archivo.")
            scheduleRetry(after: 5)
            return false
        case (409?, "exists"?) where isNew:
            // Nuestro alta anterior sí llegó (se perdió la respuesta): seguimos sobre ella.
            if let existing = failure.currentDocument {
                baseUpdatedAt = existing.updatedAt
                documentID = existing.id
                saved = DocsSignature(existing)
                status = .unsaved
                return await save()
            }
            status = .failed(failure)
            return false
        case (409?, _):
            let current: BardoDocument?
            if let attached = failure.currentDocument {
                current = attached
            } else if let documentID {
                current = try? await docs.document(id: documentID)
            } else {
                current = nil
            }
            if let current {
                let theirs = DocsSignature(current)
                if theirs == signature || sentSignatures.contains(theirs) {
                    // El servidor ya tiene una escritura nuestra: es la base nueva.
                    baseUpdatedAt = current.updatedAt
                    saved = theirs
                    savedDocument = current
                    return await finishSave()
                }
            }
            return await saveAsCopy(suffix: " (copia en conflicto)", personalOverride: nil, notice: { .conflictCopy(title: $0) }, docs: docs)
        case (403?, _) where !isNew:
            guard !recreated else {
                status = .failed(failure)
                return false
            }
            recreated = true
            return await saveAsCopy(suffix: "", personalOverride: true, notice: { _ in .recreated }, docs: docs)
        case (403?, "channel_required"?) where isNew && !personal:
            personal = true
            notice = .savedAsPersonal
            status = .unsaved
            return await save()
        case (404?, _) where !isNew:
            // Ya no existe: se recrea con el mismo id (como la web).
            var recreate = edit
            recreate.baseUpdatedAt = nil
            recreate.id = documentID
            recreate.space = personal ? "personal" : nil
            do {
                let document = try await docs.createDocument(recreate)
                adopt(document, signature: signature)
                notice = .recreated
                return await finishSave()
            } catch {
                return await recover(from: error.asBardoError, edit: edit, signature: signature, docs: docs)
            }
        default:
            if RetryPolicyHint.isRetryable(failure) {
                if failure == .offline || failure.status.map({ $0 >= 500 }) == true && failure.status != 503 {
                    status = .offline
                } else {
                    status = .waiting("Bardo pidió esperar un momento. Reintentamos solos.")
                }
                let backoff = min(30, pow(2, Double(retryAttempt)))
                retryAttempt += 1
                scheduleRetry(after: failure.retryAfter.map { min($0, 30) } ?? backoff)
            } else {
                status = .failed(failure)
            }
            return false
        }
    }

    /// Crea un documento nuevo con lo tuyo y sigue editando ese (conflicto o sin acceso).
    private func saveAsCopy(suffix: String, personalOverride: Bool?, notice makeNotice: (String) -> Notice,
                            docs: DocsStore) async -> Bool {
        let copyTitle = String((EditorMarkdown.displayTitle(title) + suffix).prefix(200))
        let personalCopy = personalOverride ?? personal
        restoring = true
        title = copyTitle
        restoring = false
        let markdown = EditorMarkdown.markdown(title: copyTitle, blocks: blocks)
        let signature = DocsSignature(title: copyTitle, description: documentDescription, markdown: markdown)
        let copyID = UUID().uuidString.lowercased()
        var edit = DocumentEdit(title: copyTitle, markdown: markdown, space: personalCopy ? "personal" : nil,
                                description: signature.description, id: copyID)
        // El diario pasa a ser el de la copia: si no llega ahora, se envía después.
        if let scope, let outboxID {
            outbox.unlock(outboxID)
            outbox.remove(outboxID, in: scope)
        }
        documentID = nil
        baseUpdatedAt = nil
        personal = personalCopy
        outboxID = "local-\(copyID)"
        if let outboxID { outbox.lock(outboxID) }
        journal()
        isSaving = true
        status = .saving
        defer { isSaving = false }
        do {
            let copy: BardoDocument
            do {
                copy = try await docs.createDocument(edit)
            } catch let error where error.asBardoError.status == 403 && !personalCopy {
                edit.space = "personal"
                personal = true
                copy = try await docs.createDocument(edit)
            }
            isSaving = false
            adopt(copy, signature: signature)
            notice = makeNotice(copy.displayTitle)
            history.clear()
            stable = snapshot()
            return await finishSave()
        } catch {
            let failure = error.asBardoError
            notice = makeNotice(copyTitle)
            status = RetryPolicyHint.isRetryable(failure) ? .offline : .failed(failure)
            if RetryPolicyHint.isRetryable(failure) { scheduleRetry(after: failure.retryAfter ?? 5) }
            return false
        }
    }

    private func scheduleRetry(after seconds: TimeInterval) {
        retryTask?.cancel()
        retryTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(max(seconds, 0.5)))
            guard !Task.isCancelled else { return }
            await self?.save()
        }
    }

    /// Volvió la conexión o la app: se reintenta ya.
    func retryNow() {
        switch status {
        case .offline, .waiting, .failed:
            retryTask?.cancel()
            status = .unsaved
            Task { await save() }
        default:
            break
        }
    }

    /// Al ir a segundo plano: se escribe el diario y se intenta guardar con
    /// tiempo extra del sistema, para no perder lo último.
    func saveInBackground() {
        settle()
        journal()
        let application = UIApplication.shared
        let task = BackgroundTask()
        task.identifier = application.beginBackgroundTask(withName: "Guardar documento") {
            task.end()
        }
        Task {
            await save()
            task.end()
        }
    }

    /// Termina de editar: cierra el teclado y guarda lo pendiente.
    func finish() async -> Bool {
        saveTask?.cancel()
        hideKeyboard()
        settle()
        // Si había un guardado en curso, se espera a que termine.
        while isSaving { try? await Task.sleep(for: .milliseconds(100)) }
        return await save()
    }

    /// «Descartar cambios»: se olvida lo que no llegó a Bardo.
    func discardUnsaved() {
        saveTask?.cancel()
        retryTask?.cancel()
        if let scope, let outboxID { outbox.remove(outboxID, in: scope) }
    }

    func retry() {
        retryNow()
    }

    // MARK: Ayudas

    private func index(of block: EditorBlock) -> Int? {
        blocks.firstIndex { $0.id == block.id }
    }

    // MARK: Posición de lectura

    /// Línea del Markdown que se veía arriba (o la del bloque que se editaba),
    /// para que el lector vuelva al mismo párrafo al terminar.
    var readingLine: Int? {
        let lines = EditorMarkdown.startLines(blocks)
        if let id = topVisibleBlockID, let line = lines[id] { return line }
        if let active = activeBlock, let top = topLevel(of: active) { return lines[top.id] }
        return nil
    }

    /// El bloque de primer nivel que empieza en una línea del Markdown (o el
    /// último antes de ella), para abrir el editor donde se leía.
    func block(atLine line: Int) -> UUID? {
        let lines = EditorMarkdown.startLines(blocks)
        return blocks.last { (lines[$0.id] ?? .max) <= line }?.id
    }

    /// Un bloque por id: de primer nivel o una celda de tabla.
    func locate(_ id: UUID) -> EditorBlock? {
        if let block = blocks.first(where: { $0.id == id }) { return block }
        for block in blocks {
            guard let table = block.table else { continue }
            for row in table.rows {
                if let cell = row.first(where: { $0.id == id }) { return cell }
            }
        }
        return nil
    }

    /// El bloque de primer nivel que contiene a este (la tabla, si es una celda).
    func topLevel(of block: EditorBlock) -> EditorBlock? {
        if let table = block.containingTable { return blocks.first { $0.table === table } }
        return blocks.first { $0.id == block.id }
    }

    /// Mover o quitar bloques cambia la lista vecina: que se escriba de nuevo.
    private func markStructureChanged(around indices: [Int]) {
        for index in indices where blocks.indices.contains(index) && blocks[index].kind.isList {
            blocks[index].touch()
        }
    }
}

/// Tiempo extra del sistema para terminar de guardar en segundo plano.
private final class BackgroundTask {
    var identifier = UIBackgroundTaskIdentifier.invalid

    func end() {
        guard identifier != .invalid else { return }
        UIApplication.shared.endBackgroundTask(identifier)
        identifier = .invalid
    }
}

private struct WeakTextView {
    weak var view: BlockUITextView?
}

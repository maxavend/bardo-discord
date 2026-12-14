import SwiftUI
import UIKit

// MARK: Estilo

/// Convierte el formato guardado en fuentes y colores, con Dynamic Type. Las
/// mismas medidas que el lector (MarkdownView), para que editar no cambie el aspecto.
enum EditorStyle {
    static func baseStyle(_ kind: EditorBlockKind) -> (style: UIFont.TextStyle, weight: UIFont.Weight) {
        switch kind {
        case .heading(1): (.title2, .bold)
        case .heading(2): (.title3, .semibold)
        case .heading: (.headline, .semibold)
        case .code: (.callout, .regular)
        default: (.body, .regular)
        }
    }

    static func font(for kind: EditorBlockKind, bold: Bool, italic: Bool, code: Bool, traits: UITraitCollection) -> UIFont {
        let base = baseStyle(kind)
        let size = UIFont.preferredFont(forTextStyle: base.style, compatibleWith: traits).pointSize
        if code || kind.isCode {
            return UIFont.monospacedSystemFont(ofSize: kind.isCode ? size : size * 0.94, weight: bold ? .semibold : .regular)
        }
        var weight = base.weight
        if bold { weight = base.weight == .regular ? .semibold : .heavy }
        var descriptor = UIFont.systemFont(ofSize: size, weight: weight).fontDescriptor
        if italic, let slanted = descriptor.withSymbolicTraits(descriptor.symbolicTraits.union(.traitItalic)) {
            descriptor = slanted
        }
        return UIFont(descriptor: descriptor, size: size)
    }

    /// Atributos visibles para un tramo según su formato guardado.
    static func attributes(_ marks: [NSAttributedString.Key: Any], kind: EditorBlockKind, dimmed: Bool,
                           traits: UITraitCollection) -> [NSAttributedString.Key: Any] {
        var result = marks.filter { $0.key.rawValue.hasPrefix("bardo.") }
        let bold = marks[.bardoBold] as? Bool == true
        let italic = marks[.bardoItalic] as? Bool == true
        let code = marks[.bardoCode] as? Bool == true
        let kbd = marks[.bardoKbd] as? Bool == true
        let link = marks[.bardoLink] != nil
        result[.font] = font(for: kind, bold: bold, italic: italic, code: code || kbd, traits: traits)

        var color: UIColor = .label
        if case .quote = kind { color = .secondaryLabel }
        if dimmed { color = .secondaryLabel }
        if link { color = UIColor(Color.accentColor) }
        result[.foregroundColor] = color
        if marks[.bardoStrike] as? Bool == true || dimmed {
            result[.strikethroughStyle] = NSUnderlineStyle.single.rawValue
        }
        if marks[.bardoUnderline] as? Bool == true || link {
            result[.underlineStyle] = NSUnderlineStyle.single.rawValue
        }
        if (code || kbd) && !kind.isCode {
            result[.backgroundColor] = kbd ? UIColor.secondarySystemFill : UIColor.tertiarySystemFill
        }
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = kind.isCode ? 2 : 3
        result[.paragraphStyle] = paragraph
        return result
    }

    /// El texto con fuentes y colores, a partir de su formato guardado.
    static func styled(_ text: NSAttributedString, kind: EditorBlockKind, dimmed: Bool, traits: UITraitCollection) -> NSAttributedString {
        let result = NSMutableAttributedString(string: text.string)
        text.enumerateAttributes(in: NSRange(location: 0, length: text.length)) { marks, range, _ in
            result.setAttributes(attributes(marks, kind: kind, dimmed: dimmed, traits: traits), range: range)
        }
        return result
    }

    static func restyle(_ storage: NSMutableAttributedString, in range: NSRange, kind: EditorBlockKind, dimmed: Bool, traits: UITraitCollection) {
        storage.enumerateAttributes(in: range) { marks, run, _ in
            storage.setAttributes(attributes(marks, kind: kind, dimmed: dimmed, traits: traits), range: run)
        }
    }
}

// MARK: Deshacer del documento

/// Deshacer y rehacer de todo el documento (DocumentEditorModel.history). Cada
/// campo de texto lo devuelve como su `undoManager`, así ⌘Z, ⇧⌘Z, agitar y los
/// gestos de tres dedos deshacen también los cambios de estructura. Lo que
/// UIKit registre por su cuenta queda inerte (solo se usa el historial propio).
final class EditorUndoManager: UndoManager {
    weak var editor: DocumentEditorModel?

    override init() {
        super.init()
        levelsOfUndo = 1
    }

    override var canUndo: Bool { editor?.canUndo ?? false }
    override var canRedo: Bool { editor?.canRedo ?? false }
    override var undoMenuItemTitle: String { "Deshacer" }
    override var redoMenuItemTitle: String { "Rehacer" }
    override func undoMenuTitle(forUndoActionName actionName: String) -> String { "Deshacer" }
    override func redoMenuTitle(forUndoActionName actionName: String) -> String { "Rehacer" }

    override func undo() { editor?.undo() }
    override func redo() { editor?.redo() }
    override func undoNestedGroup() { editor?.undo() }
    override func registerUndo(withTarget target: Any, selector: Selector, object anObject: Any?) {}
}

// MARK: Campo de texto

/// Acciones del teclado físico (UIKeyCommand). Se muestran al mantener ⌘ en iPad.
enum EditorKeyAction: String {
    case bold, italic, underline, strike, code, link, clearFormat
    case redo
    case indent, outdent
    case slashUp, slashDown, slashChoose, escape
    case nextCell, previousCell
}

/// Qué atajos tienen sentido en el bloque con el foco.
struct EditorKeyContext {
    var allowsFormat = false
    var indentable = false
    var isCell = false
    var slashOpen = false
}

/// UITextView que avisa cuando se borra al inicio, al pegar y con los atajos.
final class BlockUITextView: UITextView {
    var onDeleteAtStart: (() -> Void)?
    /// Devuelve true si el pegado ya se resolvió (varias líneas, enlace, nota de voz).
    var onPaste: ((String) -> Bool)?
    var onTraitsChange: (() -> Void)?
    var onKeyAction: ((EditorKeyAction) -> Void)?
    var keyContext: (() -> EditorKeyContext)?
    /// Pasa el texto al modelo (lo usa el formato aplicado desde la barra).
    var commit: (() -> Void)?
    let documentUndoManager = EditorUndoManager()
    override var undoManager: UndoManager? { documentUndoManager }

    override init(frame: CGRect, textContainer: NSTextContainer?) {
        super.init(frame: frame, textContainer: textContainer)
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (view: BlockUITextView, _: UITraitCollection) in
            view.onTraitsChange?()
        }
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) no se usa") }

    override func deleteBackward() {
        if selectedRange == NSRange(location: 0, length: 0), let onDeleteAtStart {
            onDeleteAtStart()
            return
        }
        super.deleteBackward()
    }

    override func paste(_ sender: Any?) {
        if let text = UIPasteboard.general.string, onPaste?(text) == true { return }
        super.paste(sender)
    }

    func clearUndo() {
        documentUndoManager.removeAllActions()
    }

    // MARK: Atajos

    override var keyCommands: [UIKeyCommand]? {
        var commands = super.keyCommands ?? []
        guard isFirstResponder, let context = keyContext?() else { return commands }
        func command(_ title: String, _ input: String, _ modifiers: UIKeyModifierFlags, _ action: EditorKeyAction,
                     discoverable: Bool = true) -> UIKeyCommand {
            let command = UIKeyCommand(title: title, action: #selector(performKeyAction(_:)), input: input,
                                       modifierFlags: modifiers, propertyList: action.rawValue)
            command.wantsPriorityOverSystemBehavior = true
            if !discoverable { command.attributes = .hidden }
            return command
        }
        if context.slashOpen {
            commands += [
                command("Anterior", UIKeyCommand.inputUpArrow, [], .slashUp, discoverable: false),
                command("Siguiente", UIKeyCommand.inputDownArrow, [], .slashDown, discoverable: false),
                command("Insertar", "\t", [], .slashChoose, discoverable: false),
                command("Cerrar menú", UIKeyCommand.inputEscape, [], .escape),
            ]
        } else if context.isCell {
            commands += [
                command("Celda siguiente", "\t", [], .nextCell),
                command("Celda anterior", "\t", .shift, .previousCell),
            ]
        } else if context.indentable {
            commands += [
                command("Agregar sangría", "\t", [], .indent),
                command("Quitar sangría", "\t", .shift, .outdent),
            ]
        }
        if context.allowsFormat {
            for mark in InlineMark.allCases {
                let key = mark.keyEquivalent
                let action: EditorKeyAction = switch mark {
                case .bold: .bold
                case .italic: .italic
                case .underline: .underline
                case .strike: .strike
                case .code: .code
                }
                commands.append(command(mark.title, key.input, key.modifiers, action))
            }
            commands.append(command("Enlace", "k", .command, .link))
            commands.append(command("Quitar formato", "\\", .command, .clearFormat))
        }
        commands.append(command("Rehacer", "y", .command, .redo))
        return commands
    }

    @objc private func performKeyAction(_ command: UIKeyCommand) {
        guard let raw = command.propertyList as? String, let action = EditorKeyAction(rawValue: raw) else { return }
        onKeyAction?(action)
    }
}

/// Un bloque de texto editable que crece con su contenido.
struct BlockTextView: UIViewRepresentable {
    let block: EditorBlock
    /// Se pasan aparte para que SwiftUI redibuje cuando cambian.
    let text: NSAttributedString
    let kind: EditorBlockKind
    let editor: DocumentEditorModel
    let focusRequest: EditorFocusRequest?
    var accessibilityName: String?

    private var dimmed: Bool { kind == .task(checked: true) }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> BlockUITextView {
        let view = BlockUITextView()
        view.isScrollEnabled = false
        view.backgroundColor = .clear
        view.textContainerInset = .zero
        view.textContainer.lineFragmentPadding = 0
        view.allowsEditingTextAttributes = false
        view.tintColor = UIColor(Color.accentColor)
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        view.delegate = context.coordinator
        view.documentUndoManager.editor = editor
        context.coordinator.view = view
        configureKeyboard(view)

        let coordinator = context.coordinator
        view.onDeleteAtStart = { [weak coordinator] in coordinator?.deleteAtStart() }
        view.onPaste = { [weak coordinator] text in coordinator?.paste(text) ?? false }
        view.onTraitsChange = { [weak coordinator] in coordinator?.restyle() }
        view.commit = { [weak coordinator] in coordinator?.commit() }
        view.onKeyAction = { [weak coordinator] action in coordinator?.perform(action) }
        view.keyContext = { [weak coordinator] in coordinator?.keyContext() ?? EditorKeyContext() }
        editor.register(view, for: block.id)
        coordinator.apply(text, kind: kind, dimmed: dimmed, keepSelection: false)
        return view
    }

    func updateUIView(_ view: BlockUITextView, context: Context) {
        let coordinator = context.coordinator
        coordinator.parent = self
        configureKeyboard(view)
        if text !== coordinator.lastSynced || kind != coordinator.lastKind {
            coordinator.apply(text, kind: kind, dimmed: dimmed, keepSelection: view.isFirstResponder)
        }
        view.accessibilityLabel = accessibilityName ?? Self.accessibilityName(kind)
        if let request = focusRequest, request.blockID == block.id, coordinator.handledFocus != request.token {
            coordinator.handledFocus = request.token
            DispatchQueue.main.async {
                if !view.isFirstResponder { view.becomeFirstResponder() }
                let length = view.attributedText.length
                let location = switch request.position {
                case .start: 0
                case .end: length
                case .offset(let value): min(max(value, 0), length)
                }
                view.selectedRange = NSRange(location: location, length: 0)
                editor.focusHandled(request)
            }
        }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: BlockUITextView, context: Context) -> CGSize? {
        let width = proposal.width ?? 320
        guard width.isFinite, width > 0 else { return nil }
        let size = uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
        return CGSize(width: width, height: ceil(size.height))
    }

    static func dismantleUIView(_ view: BlockUITextView, coordinator: Coordinator) {
        coordinator.parent.editor.unregister(view, for: coordinator.parent.block.id)
    }

    private func configureKeyboard(_ view: BlockUITextView) {
        let code = kind.isCode
        view.autocorrectionType = code ? .no : .default
        view.autocapitalizationType = code ? .none : .sentences
        view.smartQuotesType = code ? .no : .default
        view.smartDashesType = code ? .no : .default
        view.spellCheckingType = code ? .no : .default
    }

    static func accessibilityName(_ kind: EditorBlockKind) -> String {
        switch kind {
        case .paragraph: "Texto"
        case .heading(let level): "Título \(level)"
        case .bullet: "Elemento de lista"
        case .ordered: "Elemento de lista numerada"
        case .task(let checked): checked ? "Tarea hecha" : "Tarea pendiente"
        case .quote: "Cita"
        case .callout: "Nota destacada"
        case .code: "Bloque de código"
        case .divider: "Separador"
        case .table: "Tabla"
        case .toggle: "Desplegable"
        case .voiceNote: "Nota de voz"
        case .preserved: "Bloque"
        }
    }

    // MARK: Coordinador

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: BlockTextView
        weak var view: BlockUITextView?
        /// Último texto que este campo le pasó al modelo (o recibió de él).
        var lastSynced: NSAttributedString?
        var lastKind: EditorBlockKind?
        var handledFocus: UUID?

        init(_ parent: BlockTextView) {
            self.parent = parent
        }

        private var editor: DocumentEditorModel { parent.editor }
        private var block: EditorBlock { parent.block }

        func apply(_ text: NSAttributedString, kind: EditorBlockKind, dimmed: Bool, keepSelection: Bool) {
            guard let view else { return }
            let selection = view.selectedRange
            view.attributedText = EditorStyle.styled(text, kind: kind, dimmed: dimmed, traits: view.traitCollection)
            view.typingAttributes = EditorStyle.attributes([:], kind: kind, dimmed: dimmed, traits: view.traitCollection)
            if keepSelection {
                let length = view.attributedText.length
                let location = min(selection.location, length)
                view.selectedRange = NSRange(location: location, length: min(selection.length, length - location))
            }
            view.clearUndo()
            lastSynced = text
            lastKind = kind
            view.invalidateIntrinsicContentSize()
        }

        func restyle() {
            apply(block.text, kind: block.kind, dimmed: parent.dimmed, keepSelection: view?.isFirstResponder == true)
        }

        /// Copia lo escrito al modelo.
        func commit() {
            guard let view else { return }
            let text = NSAttributedString(attributedString: view.attributedText)
            lastSynced = text
            block.text = text
            view.invalidateIntrinsicContentSize()
            editor.textEdited()
            editor.selectionChanged(in: view)
        }

        func deleteAtStart() {
            editor.deleteAtStart(block)
        }

        /// Pegar: «bardo-voice:id» inserta la nota; una dirección sobre lo
        /// seleccionado lo convierte en enlace; varias líneas entran como bloques.
        func paste(_ text: String) -> Bool {
            guard let view else { return false }
            let range = view.selectedRange
            if block.kind.isCode {
                if text.contains("\n") {
                    view.insertText(text)
                    return true
                }
                return false
            }
            if !block.isCell, let id = EditorVoiceNote.idFromClipboard(text) {
                editor.pasteVoiceNote(id: id, into: block, at: range.location)
                return true
            }
            if range.length > 0, block.kind.allowsInlineFormat, let url = EditorLink.pastedURL(text) {
                editor.pasteLink(url, over: range, in: block)
                return true
            }
            if text.contains("\n") {
                if block.isCell {
                    view.insertText(text.replacingOccurrences(of: "\r\n", with: "\n"))
                } else {
                    editor.paste(text, into: block, range: range)
                }
                return true
            }
            return false
        }

        func keyContext() -> EditorKeyContext {
            EditorKeyContext(
                allowsFormat: block.kind.allowsInlineFormat,
                indentable: block.kind.isList && !block.isCell,
                isCell: block.isCell,
                slashOpen: editor.isSlashMenuVisible && editor.slash?.blockID == block.id
            )
        }

        func perform(_ action: EditorKeyAction) {
            switch action {
            case .bold: editor.toggle(.bold)
            case .italic: editor.toggle(.italic)
            case .underline: editor.toggle(.underline)
            case .strike: editor.toggle(.strike)
            case .code: editor.toggle(.code)
            case .link: editor.requestLink()
            case .clearFormat: editor.clearFormatting()
            case .redo: editor.redo()
            case .indent: editor.indent(block, by: 1)
            case .outdent: editor.indent(block, by: -1)
            case .slashUp: editor.moveSlashSelection(by: -1)
            case .slashDown: editor.moveSlashSelection(by: 1)
            case .slashChoose: editor.chooseSelectedSlashItem()
            case .escape: editor.dismissSlash()
            case .nextCell: editor.moveToNextCell(from: block, backwards: false)
            case .previousCell: editor.moveToNextCell(from: block, backwards: true)
            }
        }

        // MARK: Delegado

        func textViewDidBeginEditing(_ textView: UITextView) {
            editor.activate(block.id, view: textView as? BlockUITextView)
        }

        func textViewDidEndEditing(_ textView: UITextView) {
            editor.deactivate(block.id)
        }

        func textViewDidChange(_ textView: UITextView) {
            commit()
        }

        func textViewDidChangeSelection(_ textView: UITextView) {
            editor.selectionChanged(in: textView)
        }

        func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
            if range.length == 0, editor.redirectTyping(from: block, text: text) {
                return false
            }
            if text == "\n" {
                return editor.returnPressed(in: block, range: range)
            }
            if text == "\t", editor.isSlashMenuVisible, editor.slash?.blockID == block.id {
                editor.chooseSelectedSlashItem()
                return false
            }
            if text == " ", editor.applyShortcut(in: block, cursor: range.location, typedLength: range.length) {
                return false
            }
            // Dictado o autocorrección con saltos de línea: fuera del código y las celdas, van como espacio.
            if text.contains("\n"), !block.kind.isCode, !block.isCell {
                textView.insertText(text.replacingOccurrences(of: "\n", with: " "))
                return false
            }
            return true
        }

        func textView(_ textView: UITextView, editMenuForTextIn range: NSRange, suggestedActions: [UIMenuElement]) -> UIMenu? {
            guard block.kind.allowsInlineFormat else { return UIMenu(children: suggestedActions) }
            let editor = self.editor
            var extra: [UIMenuElement] = []
            if let link = editor.linkRange(in: textView), let url = URL(string: link.url) {
                extra.append(UIMenu(title: "Enlace", image: UIImage(systemName: "link"), children: [
                    UIAction(title: "Abrir", image: UIImage(systemName: "arrow.up.right.square")) { _ in UIApplication.shared.open(url) },
                    UIAction(title: "Editar enlace…", image: UIImage(systemName: "pencil")) { _ in editor.requestLink() },
                    UIAction(title: "Quitar enlace", image: UIImage(systemName: "link.badge.minus"), attributes: .destructive) { _ in
                        editor.removeLink(EditorLinkPrompt(blockID: self.block.id, range: link.range, url: link.url, isEditing: true))
                    },
                ]))
            }
            if range.length > 0 {
                let marks = InlineMark.allCases.map { mark in
                    UIAction(title: mark.title, image: UIImage(systemName: mark.systemImage),
                             state: editor.activeMarks.contains(mark) ? .on : .off) { _ in editor.toggle(mark) }
                }
                let clear = UIAction(title: "Quitar formato", image: UIImage(systemName: "eraser")) { _ in editor.clearFormatting() }
                var formatChildren: [UIMenuElement] = marks + [clear]
                if editor.linkRange(in: textView) == nil {
                    formatChildren.append(UIAction(title: "Enlace…", image: UIImage(systemName: "link")) { _ in editor.requestLink() })
                }
                extra.append(UIMenu(title: "Formato", image: UIImage(systemName: "textformat"), children: formatChildren))
            }
            return UIMenu(children: suggestedActions + extra)
        }
    }
}

// MARK: Título y descripción

/// El título o la descripción del documento: crecen en varias líneas y con
/// Intro pasan al campo siguiente (un TextField vertical dejaba un renglón de
/// más y perdía lo escrito después).
struct HeaderTextView: UIViewRepresentable {
    @Binding var text: String
    let field: DocumentEditorModel.HeaderField
    let editor: DocumentEditorModel
    let focusOnAppear: Bool

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    private var maxLength: Int { field == .title ? 200 : 1000 }

    func makeUIView(context: Context) -> BlockUITextView {
        let view = BlockUITextView()
        view.isScrollEnabled = false
        view.backgroundColor = .clear
        view.textContainerInset = .zero
        view.textContainer.lineFragmentPadding = 0
        view.tintColor = UIColor(Color.accentColor)
        view.returnKeyType = .next
        view.autocapitalizationType = .sentences
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        view.delegate = context.coordinator
        view.documentUndoManager.editor = editor
        view.font = Self.font(field, view.traitCollection)
        view.adjustsFontForContentSizeCategory = true
        view.textColor = field == .title ? .label : .secondaryLabel
        view.text = text
        view.accessibilityLabel = field == .title ? "Título del documento" : "Descripción"
        view.keyContext = { EditorKeyContext() }
        view.onKeyAction = { [weak editor] action in if action == .redo { editor?.redo() } }
        let field = self.field
        view.onTraitsChange = { [weak view] in
            guard let view else { return }
            view.font = Self.font(field, view.traitCollection)
            view.invalidateIntrinsicContentSize()
        }
        // Pegar en una sola línea, como singleLinePaste() de la web.
        view.onPaste = { [weak view] pasted in
            guard pasted.contains(where: \.isNewline), let view else { return false }
            view.insertText(pasted.split(whereSeparator: \.isNewline).joined(separator: " "))
            return true
        }
        if focusOnAppear {
            DispatchQueue.main.async { view.becomeFirstResponder() }
        }
        return view
    }

    func updateUIView(_ view: BlockUITextView, context: Context) {
        context.coordinator.parent = self
        if view.text != text {
            view.text = text
            view.invalidateIntrinsicContentSize()
        }
        if let request = editor.headerFocusRequest, request.field == field, context.coordinator.handledFocus != request.token {
            context.coordinator.handledFocus = request.token
            DispatchQueue.main.async {
                if !view.isFirstResponder { view.becomeFirstResponder() }
                view.selectedRange = NSRange(location: (view.text as NSString).length, length: 0)
                editor.headerFocusHandled(request.token)
            }
        }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: BlockUITextView, context: Context) -> CGSize? {
        let width = proposal.width ?? 320
        guard width.isFinite, width > 0 else { return nil }
        let size = uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
        return CGSize(width: width, height: ceil(size.height))
    }

    /// Título: Lexend semibold, como el lector (Font.bardoDisplay(.largeTitle)).
    /// Descripción: como el lector (.title3).
    static func font(_ field: DocumentEditorModel.HeaderField, _ traits: UITraitCollection) -> UIFont {
        guard field == .title else {
            return UIFont.preferredFont(forTextStyle: .title3, compatibleWith: traits)
        }
        let descriptor = UIFontDescriptor(fontAttributes: [
            .family: "Lexend",
            .traits: [UIFontDescriptor.TraitKey.weight: UIFont.Weight.semibold],
        ])
        let base = UIFont(descriptor: descriptor, size: 34)
        let font = base.familyName == "Lexend" ? base : UIFont.systemFont(ofSize: 34, weight: .bold)
        return UIFontMetrics(forTextStyle: .largeTitle).scaledFont(for: font, compatibleWith: traits)
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: HeaderTextView
        var handledFocus: UUID?

        init(_ parent: HeaderTextView) {
            self.parent = parent
        }

        func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
            if range.length == 0, parent.editor.redirectTyping(from: nil, text: text) {
                return false
            }
            if text.contains("\n") {
                if text == "\n" {
                    // Título → descripción → primer bloque, como la web.
                    if parent.field == .title {
                        parent.editor.focusHeader(.description)
                    } else {
                        parent.editor.focusFirstBlock()
                    }
                } else {
                    textView.insertText(text.replacingOccurrences(of: "\n", with: " "))
                }
                return false
            }
            let current = (textView.text ?? "") as NSString
            let resulting = current.length - range.length + (text as NSString).length
            return resulting <= parent.maxLength || (text as NSString).length < range.length
        }

        func textViewDidChange(_ textView: UITextView) {
            parent.text = textView.text
            textView.invalidateIntrinsicContentSize()
        }
    }
}

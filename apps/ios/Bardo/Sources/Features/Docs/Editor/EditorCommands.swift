import Foundation

// MARK: Tipos de bloque

/// Tipos que se eligen desde la barra («Aa») o el menú «/». Mismos nombres que
/// la web (BLOCK_LABELS en bardo-editor-commands.js).
enum EditorBlockChoice: Hashable, CaseIterable {
    case text, heading1, heading2, heading3, bullet, ordered, task, quote, callout, code

    var title: String {
        switch self {
        case .text: "Texto"
        case .heading1: "Título 1"
        case .heading2: "Título 2"
        case .heading3: "Título 3"
        case .bullet: "Lista"
        case .ordered: "Lista numerada"
        case .task: "Lista de pendientes"
        case .quote: "Cita"
        case .callout: "Nota destacada"
        case .code: "Bloque de código"
        }
    }

    var systemImage: String {
        switch self {
        case .text: "text.alignleft"
        case .heading1: "textformat.size.larger"
        case .heading2: "textformat.size"
        case .heading3: "textformat.size.smaller"
        case .bullet: "list.bullet"
        case .ordered: "list.number"
        case .task: "checklist"
        case .quote: "text.quote"
        case .callout: "info.circle"
        case .code: "curlybraces"
        }
    }

    init?(_ kind: EditorBlockKind) {
        switch kind {
        case .paragraph: self = .text
        case .heading(1): self = .heading1
        case .heading(2): self = .heading2
        case .heading: self = .heading3
        case .bullet: self = .bullet
        case .ordered: self = .ordered
        case .task: self = .task
        case .quote: self = .quote
        case .callout: self = .callout
        case .code: self = .code
        case .divider, .table, .toggle, .voiceNote, .preserved: return nil
        }
    }

    var kind: EditorBlockKind {
        switch self {
        case .text: .paragraph
        case .heading1: .heading(1)
        case .heading2: .heading(2)
        case .heading3: .heading(3)
        case .bullet: .bullet
        case .ordered: .ordered
        case .task: .task(checked: false)
        case .quote: .quote
        case .callout: .callout(marker: "[!NOTE]")
        case .code: .code(language: "")
        }
    }
}

// MARK: Menú «/»

/// Lo que ofrece el menú «/», con las descripciones y palabras clave de la web
/// (BardoSlashMenu.jsx y voice-commands.js).
enum EditorSlashItem: String, CaseIterable, Identifiable, Hashable {
    case text = "p"
    case heading1 = "h1"
    case heading2 = "h2"
    case heading3 = "h3"
    case bullet = "ul"
    case ordered = "ol"
    case checklist
    case quote = "blockquote"
    case callout
    case code = "code_block"
    case table
    case divider = "hr"
    case toggle = "spoiler"
    case pickVoice = "pick"
    case recordVoice = "record"

    var id: String { rawValue }

    var title: String {
        switch self {
        case .text: EditorBlockChoice.text.title
        case .heading1: EditorBlockChoice.heading1.title
        case .heading2: EditorBlockChoice.heading2.title
        case .heading3: EditorBlockChoice.heading3.title
        case .bullet: EditorBlockChoice.bullet.title
        case .ordered: EditorBlockChoice.ordered.title
        case .checklist: EditorBlockChoice.task.title
        case .quote: EditorBlockChoice.quote.title
        case .callout: EditorBlockChoice.callout.title
        case .code: EditorBlockChoice.code.title
        case .table: "Tabla"
        case .divider: "Separador"
        case .toggle: "Desplegable"
        case .pickVoice: "Insertar nota de voz"
        case .recordVoice: "Grabar nota de voz"
        }
    }

    var detail: String {
        switch self {
        case .text: "Párrafo normal"
        case .heading1: "Título de sección grande"
        case .heading2: "Título de sección mediano"
        case .heading3: "Título de sección pequeño"
        case .bullet: "Lista con viñetas"
        case .ordered: "Lista con números"
        case .checklist: "Elementos que puedes marcar como hechos"
        case .quote: "Texto citado"
        case .callout: "Recuadro para destacar un aviso"
        case .code: "Código o texto con formato fijo"
        case .table: "Filas y columnas"
        case .divider: "Línea horizontal"
        case .toggle: "Contenido que se abre y se cierra"
        case .pickVoice: "Elige una nota de tu biblioteca"
        case .recordVoice: "Graba y la insertamos aquí"
        }
    }

    var keywords: String {
        switch self {
        case .text: "parrafo"
        case .heading1: "encabezado"
        case .heading2, .heading3: "encabezado subtitulo"
        case .bullet: "vinetas puntos"
        case .ordered: "pasos"
        case .checklist: "checklist pendientes tareas casillas"
        case .quote: "quote"
        case .callout: "aviso destacado nota"
        case .code: "codigo"
        case .table: "tabla"
        case .divider: "linea divisor"
        case .toggle: "spoiler acordeon oculto"
        case .pickVoice: "voice audio biblioteca extracto"
        case .recordVoice: "voice audio grabar micrófono"
        }
    }

    var systemImage: String {
        switch self {
        case .text: EditorBlockChoice.text.systemImage
        case .heading1: EditorBlockChoice.heading1.systemImage
        case .heading2: EditorBlockChoice.heading2.systemImage
        case .heading3: EditorBlockChoice.heading3.systemImage
        case .bullet: EditorBlockChoice.bullet.systemImage
        case .ordered: EditorBlockChoice.ordered.systemImage
        case .checklist: EditorBlockChoice.task.systemImage
        case .quote: EditorBlockChoice.quote.systemImage
        case .callout: EditorBlockChoice.callout.systemImage
        case .code: EditorBlockChoice.code.systemImage
        case .table: "tablecells"
        case .divider: "minus"
        case .toggle: "chevron.right.circle"
        case .pickVoice: "waveform"
        case .recordVoice: "mic"
        }
    }

    /// El tipo de bloque que pone en el bloque actual (los demás insertan uno nuevo).
    var choice: EditorBlockChoice? {
        switch self {
        case .text: .text
        case .heading1: .heading1
        case .heading2: .heading2
        case .heading3: .heading3
        case .bullet: .bullet
        case .ordered: .ordered
        case .checklist: .task
        case .quote: .quote
        case .callout: .callout
        case .code: .code
        default: nil
        }
    }

    var isVoice: Bool { self == .pickVoice || self == .recordVoice }

    /// Los ítems disponibles, filtrados como la web: sin tildes ni mayúsculas, por
    /// nombre, descripción, palabras clave o id.
    static func matching(_ query: String, canPickVoice: Bool, canRecordVoice: Bool) -> [EditorSlashItem] {
        let items = allCases.filter { item in
            switch item {
            case .pickVoice: canPickVoice
            case .recordVoice: canRecordVoice
            default: true
            }
        }
        let normalized = EditorSlash.normalize(query)
        guard !normalized.isEmpty else { return items }
        return items.filter { item in
            EditorSlash.normalize(item.title).contains(normalized)
                || EditorSlash.normalize(item.detail).contains(normalized)
                || EditorSlash.normalize(item.keywords).contains(normalized)
                || item.rawValue.contains(normalized)
        }
    }
}

/// «/consulta» justo antes del cursor.
struct EditorSlashTrigger: Equatable {
    let blockID: UUID
    /// Rango de «/consulta» en el texto del bloque (UTF-16).
    let range: NSRange
    let query: String
}

enum EditorSlash {
    /// Como findTrigger() de la web: «/» al inicio del bloque o tras un espacio,
    /// seguido de hasta 24 letras o números (así «y/o», 07/10 o una URL no lo abren).
    static func trigger(in text: String, caret: Int) -> (range: NSRange, query: String)? {
        let string = text as NSString
        guard caret >= 1, caret <= string.length else { return nil }
        let before = string.substring(to: caret)
        guard let match = before.firstMatch(of: #/(?:^|\s)\/([\p{L}\p{N}]{0,24})$/#) else { return nil }
        let query = String(match.1)
        let length = (query as NSString).length + 1
        return (NSRange(location: caret - length, length: length), query)
    }

    /// Como normalizeSearch(): sin tildes y en minúsculas.
    static func normalize(_ value: String) -> String {
        value.decomposedStringWithCanonicalMapping
            .unicodeScalars
            .filter { !(0x0300...0x036F).contains($0.value) }
            .reduce(into: "") { $0.unicodeScalars.append($1) }
            .lowercased()
    }
}

// MARK: Historial (deshacer y rehacer)

/// El documento en un momento dado: lo que se restaura al deshacer.
struct EditorSnapshot: Equatable {
    var title: String
    var description: String
    /// Cuerpo en Markdown, sin el título.
    var body: String
    /// Dónde estaba el cursor: bloque (por posición) y desplazamiento.
    var focusIndex: Int?
    var focusOffset: Int = 0

    /// Mismo contenido (el cursor no cuenta).
    func sameContent(as other: EditorSnapshot) -> Bool {
        title == other.title && description == other.description && body == other.body
    }
}

/// Pilas de deshacer y rehacer de un documento entero, como editor.history de
/// la web: cubre lo escrito y los cambios de estructura (tipo, tablas, mover…).
struct EditorHistory {
    private(set) var undoStack: [EditorSnapshot] = []
    private(set) var redoStack: [EditorSnapshot] = []
    var limit = 100

    var canUndo: Bool { !undoStack.isEmpty }
    var canRedo: Bool { !redoStack.isEmpty }

    /// Guarda el estado de antes de un cambio. Uno igual al último no se repite.
    mutating func record(_ before: EditorSnapshot) {
        if let last = undoStack.last, last.sameContent(as: before) { return }
        undoStack.append(before)
        if undoStack.count > limit { undoStack.removeFirst(undoStack.count - limit) }
        redoStack.removeAll()
    }

    /// Vuelve al estado anterior; `current` pasa a la pila de rehacer.
    mutating func undo(current: EditorSnapshot) -> EditorSnapshot? {
        while let previous = undoStack.popLast() {
            // Un estado igual al actual no cambiaría nada: se salta.
            if previous.sameContent(as: current) { continue }
            redoStack.append(current)
            return previous
        }
        return nil
    }

    mutating func redo(current: EditorSnapshot) -> EditorSnapshot? {
        guard let next = redoStack.popLast() else { return nil }
        undoStack.append(current)
        return next
    }

    mutating func clear() {
        undoStack.removeAll()
        redoStack.removeAll()
    }
}

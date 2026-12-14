import SwiftUI

/// Pantallas de Documentos a las que se puede navegar desde cualquier pestaña.
enum DocsRoute: Hashable {
    case document(String)
    /// Abre el documento y su editor (Editar desde una fila).
    case edit(String)
    /// «Seguir leyendo»: abre el documento donde se dejó.
    case resume(String)
    /// Documento nuevo; `personal` lo deja en tus documentos y no en el canal.
    case newDocument(personal: Bool)
    /// Documento nuevo del canal con un título inicial (enlaces «new-doc:<título>»).
    case newTitledDocument(String)

    @ViewBuilder
    var destination: some View {
        switch self {
        case .document(let id): DocumentReaderView(documentID: id)
        case .edit(let id): DocumentReaderView(documentID: id, startEditing: true)
        case .resume(let id): DocumentReaderView(documentID: id, resume: true)
        case .newDocument(let personal): NewDocumentView(personal: personal)
        case .newTitledDocument(let title): NewDocumentView(personal: false, initialTitle: title)
        }
    }
}

extension ChannelDestination {
    static func document(_ id: String) -> ChannelDestination { .docs(.document(id)) }
    static func editDocument(_ id: String) -> ChannelDestination { .docs(.edit(id)) }
    static func resumeDocument(_ id: String) -> ChannelDestination { .docs(.resume(id)) }
    static func newDocument(personal: Bool) -> ChannelDestination { .docs(.newDocument(personal: personal)) }
    static func newDocument(title: String) -> ChannelDestination { .docs(.newTitledDocument(title)) }
}

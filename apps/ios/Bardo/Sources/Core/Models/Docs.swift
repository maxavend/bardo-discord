import Foundation

// Modelos de Documentos. Los nombres de los campos son los del JSON del Worker
// (src/docs-api.js, `serialize`).

/// Lista sin paginar (GET /api/docs?initial=1). Se conserva para decodificar
/// respuestas antiguas; la app usa la lista paginada (`DocsPageResponse`).
struct DocsResponse: Decodable {
    let documents: [BardoDocument]

    init(documents: [BardoDocument]) { self.documents = documents }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        documents = try c.decode(Lossy<BardoDocument>.self, forKey: .documents).items
    }

    enum CodingKeys: String, CodingKey { case documents }
}

/// Página del historial de documentos (GET /api/docs?space=…&summary=1):
/// `{documents, nextCursor, counts?}`. Con `summary=1` el Markdown llega vacío.
struct DocsPageResponse: Decodable {
    var documents: [BardoDocument]
    var nextCursor: String?
    /// Solo en la primera página de un espacio («channel» o «personal») con `counts=1`.
    var counts: DocsCounts?

    init(documents: [BardoDocument], nextCursor: String?, counts: DocsCounts? = nil) {
        self.documents = documents
        self.nextCursor = nextCursor
        self.counts = counts
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        documents = (try? c.decode(Lossy<BardoDocument>.self, forKey: .documents).items) ?? []
        nextCursor = try? c.decodeIfPresent(String.self, forKey: .nextCursor)
        counts = try? c.decodeIfPresent(DocsCounts.self, forKey: .counts)
    }

    enum CodingKeys: String, CodingKey { case documents, nextCursor, counts }
}

/// Cuántos documentos activos y archivados tiene un espacio.
struct DocsCounts: Decodable, Hashable, Sendable {
    var active: Int
    var archived: Int

    init(active: Int, archived: Int) {
        self.active = active
        self.archived = archived
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        active = (try? c.decode(Int.self, forKey: .active)) ?? 0
        archived = (try? c.decode(Int.self, forKey: .archived)) ?? 0
    }

    enum CodingKeys: String, CodingKey { case active, archived }
}

/// Espacio que se pide al historial: los del canal, los personales o ambos.
enum DocsSpace: String, Hashable, Sendable, CaseIterable {
    case channel, personal, all
}

/// Qué página pedir. El servidor ata el cursor a espacio, pestaña y búsqueda.
struct DocsPageRequest: Hashable, Sendable {
    var space: DocsSpace
    var archived: Bool = false
    /// Hasta 200 caracteres (más es un 400 «invalid_page»).
    var query: String = ""
    var cursor: String? = nil
    /// 1…150; la web usa 25.
    var limit: Int = 25

    static let maxQueryLength = 200
}

struct BardoDocument: Decodable, Identifiable, Hashable {
    let id: String
    let space: String?
    let role: String?
    let linkAccess: String?
    let title: String?
    let updatedAt: String?
    let createdAt: String?
    let archived: Bool?
    /// Solo al abrir un documento (GET /api/docs/:id): contenido en Markdown, con «# Título» al inicio.
    var description: String? = nil
    var markdown: String? = nil
    var createdByName: String? = nil
    var updatedByName: String? = nil
    var sourceName: String? = nil
    /// «pending» mientras Bardo importa un PDF o Word: aún no se puede editar.
    /// «failed» no viene del servidor: lo marca el cliente si no pudo convertirlo.
    var importStatus: String? = nil
    /// Dueño de un documento personal (id de Discord).
    var ownerId: String? = nil
    /// «markdown», «text», «pdf» o «docx».
    var sourceType: String? = nil
    var sourceMime: String? = nil
    /// Bardo guarda el archivo original (PDF o Word subido desde Discord).
    var hasSource: Bool? = nil
    /// Cuándo se archivó: ordena la pestaña Archivados.
    var archivedAt: String? = nil
    /// Quién lo creó (id de Discord): puede eliminarlo definitivamente.
    var createdBy: String? = nil

    /// Rol como en la web (doc-space.js, `docRole`): un personal sin rol es propio.
    var docRole: String {
        guard isPersonal else { return "channel" }
        return ["owner", "editor", "viewer"].contains(role ?? "") ? role! : "owner"
    }

    /// Permisos como en la web (doc-space.js): quien solo lee no edita.
    var canEdit: Bool { docRole != "viewer" }
    /// Archivar, restaurar, eliminar y decidir el enlace (`canManageDoc`).
    var canManage: Bool { docRole == "channel" || docRole == "owner" }
    /// Personal de otra persona, abierto por su enlace (`isSharedWithMe`).
    var isSharedWithMe: Bool { isPersonal && docRole != "owner" }
    /// Personal y tuyo.
    var ownsPersonal: Bool { isPersonal && docRole == "owner" }
    /// Mientras se importa o si la importación falló, solo se lee (`isImportBlocked`).
    var isImportBlocked: Bool { importStatus == "pending" || importStatus == "failed" }
    var isArchived: Bool { archived == true }
    /// Se puede abrir el editor: con permiso, activo y ya importado.
    var isEditable: Bool { canEdit && !isArchived && !isImportBlocked }
    var displayTitle: String {
        let trimmed = title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return trimmed.isEmpty ? "Sin título" : trimmed
    }

    var isPersonal: Bool { space == "personal" }
    var updatedDate: Date? { BardoDates.parseISO(updatedAt ?? createdAt) }
    var archivedDate: Date? { BardoDates.parseISO(archivedAt) }

    /// Acceso del enlace de un personal: «none», «read» o «edit» (`linkAccessOf`).
    var linkAccessValue: DocsLinkAccess { DocsLinkAccess(rawValue: linkAccess ?? "") ?? .none }

    /// Mismo texto que la web (doc-space.js): de dónde es y qué puedes hacer.
    var spaceNote: String {
        guard isPersonal else { return "Canal" }
        switch docRole {
        case "viewer": return "Compartido contigo · Solo lectura"
        case "editor": return "Compartido contigo"
        default: return linkAccessValue == .none ? "Solo tú" : "Con enlace"
        }
    }

    /// El mismo documento con otro contenido o estado (las respuestas de
    /// archivar o del enlace traen el documento completo, pero sin cambiar el id).
    func replacing(
        space: String? = nil,
        role: String?? = nil,
        linkAccess: String?? = nil,
        title: String? = nil,
        updatedAt: String? = nil,
        archived: Bool? = nil
    ) -> BardoDocument {
        var copy = BardoDocument(
            id: id,
            space: space ?? self.space,
            role: role ?? self.role,
            linkAccess: linkAccess ?? self.linkAccess,
            title: title ?? self.title,
            updatedAt: updatedAt ?? self.updatedAt,
            createdAt: createdAt,
            archived: archived ?? self.archived
        )
        copy.description = description
        copy.markdown = markdown
        copy.createdByName = createdByName
        copy.updatedByName = updatedByName
        copy.sourceName = sourceName
        copy.importStatus = importStatus
        copy.ownerId = ownerId
        copy.sourceType = sourceType
        copy.sourceMime = sourceMime
        copy.hasSource = hasSource
        copy.archivedAt = archivedAt
        copy.createdBy = createdBy
        return copy
    }
}

/// Quién puede abrir el enlace de un documento personal (doc-space.js, LINK_ACCESS).
enum DocsLinkAccess: String, CaseIterable, Identifiable, Hashable, Sendable {
    case none, read, edit

    var id: String { rawValue }

    var label: String {
        switch self {
        case .none: "Solo tú"
        case .read: "Cualquiera con el enlace puede leer"
        case .edit: "Cualquiera con el enlace puede editar"
        }
    }

    var explanation: String {
        switch self {
        case .none: "Nadie más puede abrirlo, aunque tenga el enlace."
        case .read: "Lo abre en el lector, sin poder cambiarlo."
        case .edit: "Puede leerlo y guardar cambios. Archivarlo sigue siendo solo tuyo."
        }
    }

    var systemImage: String {
        switch self {
        case .none: "lock"
        case .read: "eye"
        case .edit: "pencil"
        }
    }
}

/// Lo que se envía al crear o guardar un documento, como la web
/// (production-docs-sync.js): el Markdown empieza con «# Título». Los campos
/// opcionales sin valor no se envían: en un PATCH, el servidor conserva la
/// descripción si falta la clave.
struct DocumentEdit: Encodable {
    var title: String
    var markdown: String
    var baseUpdatedAt: String? = nil
    /// Solo al crear: «personal» lo deja en tus documentos y no en el canal.
    var space: String? = nil
    /// Hasta 1000 caracteres. Sin valor se conserva la actual.
    var description: String? = nil
    /// Solo al crear: id elegido por el cliente. Un 409 «exists» con el mismo
    /// id quiere decir que el alta ya había llegado.
    var id: String? = nil
}

// MARK: Descargas

/// Formatos de GET /api/documents/:id/export (worker.js).
enum DocsExportFormat: String, CaseIterable, Identifiable, Hashable, Sendable {
    case pdf, docx, md, original

    var id: String { rawValue }

    /// Etiqueta del menú «Descargar» de la web.
    var menuTitle: String {
        switch self {
        case .pdf: "PDF (.pdf)"
        case .docx: "Word (.docx)"
        case .md: "Texto con formato (.md)"
        case .original: "Archivo original"
        }
    }

    /// «Preparando el PDF…» (EXPORT_FORMAT_LABELS de la web).
    var noun: String {
        switch self {
        case .pdf: "el PDF"
        case .docx: "el archivo Word"
        case .md: "el archivo de texto"
        case .original: "el archivo original"
        }
    }

    var fileExtension: String {
        switch self {
        case .pdf: "pdf"
        case .docx: "docx"
        case .md: "md"
        case .original: ""
        }
    }

    var mimeType: String {
        switch self {
        case .pdf: "application/pdf"
        case .docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        case .md: "text/markdown; charset=utf-8"
        case .original: "application/octet-stream"
        }
    }

    var systemImage: String {
        switch self {
        case .pdf: "doc.richtext"
        case .docx: "doc.text"
        case .md: "number"
        case .original: "arrow.down.doc"
        }
    }
}

/// Un archivo descargado: bytes y el nombre que propone el servidor.
struct DocsExportFile: Sendable {
    let data: Data
    let fileName: String
    let mimeType: String
}

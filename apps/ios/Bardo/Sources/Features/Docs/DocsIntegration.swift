import Foundation

/// Puerta de Documentos para otros módulos (por ejemplo, Reuniones guarda el
/// acta como documento). Se llama sobre el `DocsStore` del canal, así el
/// documento nuevo aparece en Inicio y en la biblioteca sin recargar.
extension DocsStore {
    /// Crea un documento a partir de Markdown. Como la web, el Markdown empieza
    /// con «# Título»: si no lo trae, se agrega. `personal` lo deja en tus
    /// documentos y no en el canal.
    @discardableResult
    func createDocument(title: String, markdown: String, personal: Bool = false) async throws -> BardoDocument {
        let cleanTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let body = markdown.trimmingCharacters(in: .whitespacesAndNewlines)
        let full = body.hasPrefix("# ") || cleanTitle.isEmpty ? body : "# \(cleanTitle)\n\n\(body)"
        return try await create(DocumentEdit(title: cleanTitle, markdown: full, space: personal ? "personal" : nil), offerSharing: false)
    }

    // MARK: Actas y agendas de reuniones

    /// Guarda el acta (o la agenda) de una reunión en Documentos, como
    /// `saveMinutesDoc` de la web. `id` es estable por reunión
    /// (`minutes-<reunión>` o `agenda-<reunión>`): guardar de nuevo actualiza
    /// la misma. Si alguien la editó en Documentos, con `.automatic` devuelve
    /// `.needsConfirmation` y no toca nada: la vista pregunta con
    /// `DocsMeetingSave.confirmationTitle` / `confirmationMessage` y vuelve a
    /// llamar con `.copy` (por defecto) o `.replace`.
    func saveMeetingDocument(
        id: String,
        title: String,
        description: String = "",
        markdown body: String,
        isAgenda: Bool,
        mode: DocsMeetingSave.Mode = .automatic
    ) async throws -> DocsMeetingSave.Outcome {
        let cleanTitle = title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            ? (isAgenda ? "Agenda de reunión" : "Acta de reunión")
            : title.trimmingCharacters(in: .whitespacesAndNewlines)
        let generatedBody = DocsText.body(of: body, title: cleanTitle)
        let memory = DocsMinutesMemory()

        if mode == .copy {
            let copyTitle = "\(cleanTitle) (nueva versión)"
            let created = try await create(
                DocumentEdit(
                    title: copyTitle,
                    markdown: DocsText.payloadMarkdown(title: copyTitle, body: generatedBody),
                    description: description,
                    id: UUID().uuidString.lowercased()
                ),
                offerSharing: false
            )
            memory.remember(DocsMinutes.contentHash(generatedBody), for: created.id)
            return .copied(created)
        }

        // ¿Ya existe? Un 404 es «crear». Un 403 (otra persona la tiene y ya no la
        // ves) se informa: crearla con el mismo id daría 409 «exists».
        var existing: BardoDocument?
        do {
            existing = try await document(id: id)
        } catch let error as BardoError where error.status == 404 {
            existing = nil
        }

        guard let existing else {
            let created = try await create(
                DocumentEdit(
                    title: cleanTitle,
                    markdown: DocsText.payloadMarkdown(title: cleanTitle, body: generatedBody),
                    description: description,
                    id: id
                ),
                offerSharing: false
            )
            memory.remember(DocsMinutes.contentHash(generatedBody), for: created.id)
            return .created(created)
        }

        if mode == .automatic {
            let plan = DocsMinutes.plan(
                existingBody: DocsText.body(of: existing.markdown ?? "", title: existing.displayTitle),
                generatedBody: generatedBody,
                lastGeneratedHash: memory.hash(for: id)
            )
            if plan == .confirm { return .needsConfirmation(existing) }
        }

        let saved = try await updateDocument(
            id: id,
            DocumentEdit(
                title: cleanTitle,
                markdown: DocsText.payloadMarkdown(title: cleanTitle, body: generatedBody),
                baseUpdatedAt: existing.updatedAt,
                description: description
            )
        )
        memory.remember(DocsMinutes.contentHash(generatedBody), for: id)
        return .updated(saved)
    }

    /// Comparte la agenda de una reunión en el canal: la tarjeta abre también
    /// la reunión (`plannerSessionId`).
    @discardableResult
    func publishMeetingDocument(id: String, plannerSessionId: String?) async throws -> String? {
        let document = summary(id: id) ?? BardoDocument(
            id: id, space: "channel", role: "channel", linkAccess: nil, title: nil,
            updatedAt: nil, createdAt: nil, archived: false
        )
        return try await publish(document, plannerSessionId: plannerSessionId)
    }
}

/// Resultado y textos de guardar un acta o una agenda (App.jsx, MinutesEditedDialog).
enum DocsMeetingSave {
    enum Mode: Equatable {
        /// Crea o actualiza; si fue editada en Documentos, pregunta.
        case automatic
        /// Pisa la versión editada.
        case replace
        /// Guarda «<título> (nueva versión)» como documento nuevo.
        case copy
    }

    enum Outcome {
        case created(BardoDocument)
        case updated(BardoDocument)
        case copied(BardoDocument)
        /// Alguien la editó en Documentos: preguntar «Guardar copia» o «Reemplazar».
        case needsConfirmation(BardoDocument)
    }

    static func confirmationTitle(isAgenda: Bool) -> String {
        isAgenda ? "¿Reemplazar la agenda editada?" : "¿Reemplazar el acta editada?"
    }

    static func confirmationMessage(title: String?, isAgenda: Bool) -> String {
        let name = title?.isEmpty == false ? title! : (isAgenda ? "Agenda de reunión" : "Acta de reunión")
        return "Si la reemplazas, se perderán los cambios hechos a «\(name)» en Documentos."
    }

    /// Aviso al terminar (toast de la web).
    static func doneMessage(_ outcome: Outcome, isAgenda: Bool) -> String? {
        switch outcome {
        case .copied:
            return "Guardamos \(isAgenda ? "la agenda" : "el acta") como un documento nuevo. Tu versión editada sigue igual."
        case .created:
            return "\(isAgenda ? "Agenda" : "Acta") guardada en Documentos"
        case .updated:
            return "\(isAgenda ? "Agenda" : "Acta") actualizada en Documentos"
        case .needsConfirmation:
            return nil
        }
    }
}

/// Huella de la última acta generada por documento (UserDefaults), para saber
/// si alguien la editó después (`bardo.docs.minutes-hashes.v1`).
struct DocsMinutesMemory {
    var defaults: UserDefaults = .standard
    private let key = "bardo.docs.minutes-hashes.v1"

    func hash(for id: String) -> String? {
        (defaults.dictionary(forKey: key) as? [String: String])?[id]
    }

    func remember(_ hash: String, for id: String) {
        var all = (defaults.dictionary(forKey: key) as? [String: String]) ?? [:]
        all[id] = hash
        defaults.set(all, forKey: key)
    }
}

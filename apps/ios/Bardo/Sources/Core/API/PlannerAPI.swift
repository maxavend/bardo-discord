import Foundation

/// Reuniones del canal (src/planner-api.js) y la tarjeta de agenda (src/docs-api.js).
///
/// Las escrituras de la agenda reemplazan bloques completos (PATCH) y el estado
/// en vivo se reemplaza entero (POST /live): siempre se envía el JSON tal como
/// llegó, con los campos que esta app no conoce.
protocol PlannerAPI {
    /// Dónde guardar los cambios pendientes de este canal en el dispositivo.
    var plannerStorageScope: String { get }

    /// Página del historial: activas o archivadas, con búsqueda por título.
    func meetingsPage(archived: Bool, query: String, cursor: String?, limit: Int) async throws -> MeetingsPage
    /// Reunión con su agenda; `fresh` pide la copia más reciente (sin caché).
    func meeting(id: String, fresh: Bool) async throws -> Meeting
    /// Estado en vivo (acuerdos, grabaciones), o nil si nunca empezó.
    func meetingLive(id: String) async throws -> MeetingLiveState?

    /// POST /api/planner/sessions: crea (o devuelve la misma si ya existe en este canal).
    func createMeeting(_ payload: [String: PlannerJSON]) async throws -> Meeting
    /// PATCH con `baseUpdatedAt`: 409 «conflict» trae la versión del servidor.
    func updateMeeting(id: String, payload: [String: PlannerJSON], baseUpdatedAt: String?) async throws -> Meeting
    func archiveMeeting(id: String) async throws
    func restoreMeeting(id: String) async throws
    /// Solo una reunión archivada, y solo quien la creó o modera el canal.
    func deleteMeetingPermanently(id: String) async throws
    /// POST /live: reemplaza el estado en vivo completo.
    func saveMeetingLive(id: String, state: MeetingLiveState) async throws -> MeetingLiveState?
    /// Envía por MD a cada responsable sus acuerdos (el texto sale de la reunión
    /// guardada, nunca de la petición). 403 send_forbidden; 422 too_many_agreements
    /// (más de 25) o too_many_people (más de 10).
    func sendAgreementDMs(meetingID: String, items: [AgreementDMItem]) async throws -> [AgreementDMItemResult]

    /// Documento de agenda de la reunión, o nil si no existe.
    func agendaDocument(id: String) async throws -> BardoDocument?
    /// Crea el documento de agenda con id fijo; si ya existe, 409 «exists» con el actual.
    func createAgendaDocument(id: String, title: String, description: String, markdown: String) async throws -> BardoDocument
    func updateAgendaDocument(id: String, title: String, description: String, markdown: String, baseUpdatedAt: String?) async throws -> BardoDocument
    /// Publica la tarjeta del documento en el canal, enlazada a la reunión.
    func postAgendaCard(documentID: String, meetingID: String) async throws
}

extension PlannerAPI {
    /// Compatibilidad: primera página de las reuniones activas.
    func meetings() async throws -> [Meeting] {
        try await meetingsPage(archived: false, query: "", cursor: nil, limit: 25).sessions
    }

    func meeting(id: String) async throws -> Meeting {
        try await meeting(id: id, fresh: false)
    }
}

/// Segmento de ruta seguro para un id.
private func segment(_ id: String) -> String {
    var allowed = CharacterSet.urlPathAllowed
    allowed.remove(charactersIn: "/?#")
    return id.addingPercentEncoding(withAllowedCharacters: allowed) ?? id
}

private struct AgendaDocumentBody: Encodable {
    var id: String?
    var title: String
    var description: String
    var markdown: String
    var baseUpdatedAt: String?
}

private struct DocumentEnvelope: Decodable {
    let document: BardoDocument
}

private struct Empty: Decodable {}

extension ChannelConnection: PlannerAPI {
    /// Por cuenta y canal: los cambios sin enviar de una persona nunca se
    /// envían con la sesión de otra en el mismo dispositivo.
    var plannerStorageScope: String { "\(userID ?? "anonimo")/\(channel.guildId)/\(channel.channelId)" }

    func meetingsPage(archived: Bool, query: String, cursor: String?, limit: Int) async throws -> MeetingsPage {
        var items = [URLQueryItem(name: "limit", value: String(min(25, max(1, limit))))]
        if archived { items.append(URLQueryItem(name: "archived", value: "1")) }
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty { items.append(URLQueryItem(name: "q", value: String(trimmed.prefix(100)))) }
        if let cursor { items.append(URLQueryItem(name: "cursor", value: cursor)) }
        return try await get("api/planner/sessions", query: items)
    }

    func meeting(id: String, fresh: Bool) async throws -> Meeting {
        let query = fresh ? [URLQueryItem(name: "fresh", value: "1")] : []
        let envelope: MeetingEnvelope = try await get("api/planner/sessions/\(segment(id))", query: query)
        return envelope.meeting
    }

    func meetingLive(id: String) async throws -> MeetingLiveState? {
        struct Response: Decodable { let liveState: MeetingLiveState? }
        let response: Response = try await get("api/planner/sessions/\(segment(id))/live")
        return response.liveState
    }

    func createMeeting(_ payload: [String: PlannerJSON]) async throws -> Meeting {
        // El motor de sincronización decide los reintentos.
        let envelope: MeetingEnvelope = try await send("POST", "api/planner/sessions", body: payload, retry: RetryPolicy.none)
        return envelope.meeting
    }

    func updateMeeting(id: String, payload: [String: PlannerJSON], baseUpdatedAt: String?) async throws -> Meeting {
        var body = payload
        if let baseUpdatedAt { body["baseUpdatedAt"] = .string(baseUpdatedAt) }
        let envelope: MeetingEnvelope = try await send("PATCH", "api/planner/sessions/\(segment(id))", body: body, retry: RetryPolicy.none)
        return envelope.meeting
    }

    func archiveMeeting(id: String) async throws {
        let _: Empty = try await send("DELETE", "api/planner/sessions/\(segment(id))", body: Optional<String>.none, retry: .interactive)
    }

    func restoreMeeting(id: String) async throws {
        let _: Empty = try await send("POST", "api/planner/sessions/\(segment(id))/restore", body: Optional<String>.none, retry: .interactive)
    }

    func deleteMeetingPermanently(id: String) async throws {
        let _: Empty = try await send("DELETE", "api/planner/sessions/\(segment(id))/permanent", body: Optional<String>.none, retry: .interactive)
    }

    func saveMeetingLive(id: String, state: MeetingLiveState) async throws -> MeetingLiveState? {
        struct Response: Decodable { let liveState: MeetingLiveState? }
        let response: Response = try await send("POST", "api/planner/sessions/\(segment(id))/live", body: state, retry: RetryPolicy.none)
        return response.liveState
    }

    func sendAgreementDMs(meetingID: String, items: [AgreementDMItem]) async throws -> [AgreementDMItemResult] {
        struct Body: Encodable { let items: [AgreementDMItem] }
        struct Response: Decodable {
            let itemResults: [AgreementDMItemResult]
            init(from decoder: Decoder) throws {
                enum Keys: String, CodingKey { case itemResults }
                let c = try decoder.container(keyedBy: Keys.self)
                itemResults = (try? c.decode([AgreementDMItemResult].self, forKey: .itemResults)) ?? []
            }
        }
        // Un MD no se repite solo: el servidor ya evita duplicados por acuerdo y persona.
        let response: Response = try await send("POST", "api/planner/sessions/\(segment(meetingID))/agreements/dm",
                                                body: Body(items: items), retry: RetryPolicy.none)
        return response.itemResults
    }

    func agendaDocument(id: String) async throws -> BardoDocument? {
        do {
            let document: BardoDocument = try await get("api/docs/\(segment(id))")
            return document
        } catch let error as BardoError where error.status == 404 {
            return nil
        }
    }

    func createAgendaDocument(id: String, title: String, description: String, markdown: String) async throws -> BardoDocument {
        let body = AgendaDocumentBody(id: id, title: title, description: description, markdown: markdown)
        let envelope: DocumentEnvelope = try await send("POST", "api/docs", body: body, retry: .interactiveCreate)
        return envelope.document
    }

    func updateAgendaDocument(id: String, title: String, description: String, markdown: String, baseUpdatedAt: String?) async throws -> BardoDocument {
        let body = AgendaDocumentBody(title: title, description: description, markdown: markdown, baseUpdatedAt: baseUpdatedAt)
        // Con `baseUpdatedAt`, repetir un PATCH que sí llegó daría un 409 falso:
        // solo se repiten los rechazos claros (429, 503), como en updateDocument.
        let envelope: DocumentEnvelope = try await send("PATCH", "api/docs/\(segment(id))", body: body, retry: .interactiveCreate)
        return envelope.document
    }

    func postAgendaCard(documentID: String, meetingID: String) async throws {
        struct Body: Encodable { let plannerSessionId: String }
        let _: Empty = try await send("POST", "api/docs/\(segment(documentID))/message", body: Body(plannerSessionId: meetingID), retry: RetryPolicy.none)
    }
}

extension BardoError {
    /// En un 409 «conflict» de Reuniones: la reunión como está ahora en el servidor.
    @MainActor var currentMeeting: Meeting? {
        guard status == 409 else { return nil }
        return payloadValue("session")
    }

    /// En un 409 «exists» de Documentos: el documento que ya existe.
    @MainActor var existingDocument: BardoDocument? {
        guard status == 409 else { return nil }
        return payloadValue("document")
    }
}

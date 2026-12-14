#if DEBUG || BARDO_DEMO
import Foundation

/// Reuniones de la demo, por canal.
final class DemoPlannerState {
    var meetings: [String: [Meeting]] = [:]
    /// Estado en vivo por reunión, por canal.
    var live: [String: [String: MeetingLiveState]] = [:]
    /// Canales ya completados con los datos que agrega el servidor.
    var prepared: Set<String> = []
    /// MD de acuerdos ya enviados: «reunión:acuerdo:persona».
    var sentAgreementDMs: Set<String> = []
}

/// La demo responde como src/planner-api.js: mismas validaciones, errores y
/// orden, con una espera breve para que se vean los estados de carga.
extension DemoChannelAPI: PlannerAPI {
    var plannerStorageScope: String { "demo/\(channelID)" }

    func meetingsPage(archived: Bool, query: String, cursor: String?, limit: Int) async throws -> MeetingsPage {
        try await DemoStore.latency(320)
        return try DemoStore.shared.meetingsPage(archived: archived, query: query, cursor: cursor, limit: limit, in: channelID)
    }

    func meeting(id: String, fresh: Bool) async throws -> Meeting {
        try await DemoStore.latency(220)
        return try DemoStore.shared.meeting(id, in: channelID)
    }

    func meetingLive(id: String) async throws -> MeetingLiveState? {
        try await DemoStore.latency(200)
        return try DemoStore.shared.meetingLive(id, in: channelID)
    }

    func createMeeting(_ payload: [String: PlannerJSON]) async throws -> Meeting {
        try await DemoStore.latency(380)
        return try DemoStore.shared.createMeeting(payload, in: channelID)
    }

    func updateMeeting(id: String, payload: [String: PlannerJSON], baseUpdatedAt: String?) async throws -> Meeting {
        try await DemoStore.latency(300)
        return try DemoStore.shared.updateMeeting(id, payload: payload, baseUpdatedAt: baseUpdatedAt, in: channelID)
    }

    func archiveMeeting(id: String) async throws {
        try await DemoStore.latency(320)
        try DemoStore.shared.setMeetingArchived(id, true, in: channelID)
    }

    func restoreMeeting(id: String) async throws {
        try await DemoStore.latency(320)
        try DemoStore.shared.setMeetingArchived(id, false, in: channelID)
    }

    func deleteMeetingPermanently(id: String) async throws {
        try await DemoStore.latency(380)
        try DemoStore.shared.deleteMeetingPermanently(id, in: channelID)
    }

    func saveMeetingLive(id: String, state: MeetingLiveState) async throws -> MeetingLiveState? {
        try await DemoStore.latency(220)
        return try DemoStore.shared.saveMeetingLive(id, state: state, in: channelID)
    }

    func sendAgreementDMs(meetingID: String, items: [AgreementDMItem]) async throws -> [AgreementDMItemResult] {
        try await DemoStore.latency(700)
        return try DemoStore.shared.sendAgreementDMs(meetingID, items: items, in: channelID)
    }

    func agendaDocument(id: String) async throws -> BardoDocument? {
        try await DemoStore.latency(200)
        return DemoStore.shared.docs.documents[channelID]?.first { $0.id == id }
    }

    func createAgendaDocument(id: String, title: String, description: String, markdown: String) async throws -> BardoDocument {
        try await DemoStore.latency(350)
        return try DemoStore.shared.createAgendaDocument(id: id, title: title, description: description, markdown: markdown, in: channelID)
    }

    func updateAgendaDocument(id: String, title: String, description: String, markdown: String, baseUpdatedAt: String?) async throws -> BardoDocument {
        try await DemoStore.latency(350)
        var document = try DemoStore.shared.updateDocument(id, DocumentEdit(title: title, markdown: markdown, baseUpdatedAt: baseUpdatedAt), in: channelID)
        document.description = description
        return document
    }

    func postAgendaCard(documentID: String, meetingID: String) async throws {
        try await DemoStore.latency(600)
        guard DemoStore.shared.docs.documents[channelID]?.contains(where: { $0.id == documentID }) == true else {
            throw DemoStore.notFound("No encontramos este documento. Puede que lo hayan eliminado o que ya no tengas acceso.")
        }
        DemoStore.shared.touch(channelID)
    }
}

extension DemoStore {
    private static let missingMeeting = "No encontramos esta reunión. Puede que la hayan archivado."
    private static let pageLimitMessage = "El tamaño de página debe ser de 1 a 25 reuniones."

    // MARK: Preparación

    /// Completa las reuniones sembradas con lo que agrega el servidor (autoría,
    /// versiones, canal) y suma las archivadas de ejemplo. Una vez por canal.
    private func prepareMeetings(in channelID: String) {
        guard !planner.prepared.contains(channelID) else { return }
        planner.prepared.insert(channelID)
        var list = planner.meetings[channelID] ?? []
        let created = Self.iso(now.addingTimeInterval(-14 * 86_400))
        for index in list.indices {
            var item = list[index]
            if item.raw["createdAt"] == nil { item.raw["createdAt"] = .string(created) }
            if item.raw["createdBy"] == nil { item.raw["createdBy"] = .string("demo-user") }
            if item.raw["updatedAt"] == nil { item.raw["updatedAt"] = .string(Self.iso(now.addingTimeInterval(Double(-3_600 - index * 60)))) }
            if item.raw["updatedBy"] == nil { item.raw["updatedBy"] = .string("demo-user") }
            if item.raw["hostId"] == nil { item.raw["hostId"] = .string("demo-user") }
            item.raw["channelId"] = .string(channelID)
            list[index] = item
        }
        if channelID == "c-producto" { list += archivedSamples(channelID) }
        planner.meetings[channelID] = list
    }

    private func archivedSamples(_ channelID: String) -> [Meeting] {
        func sample(_ id: String, _ title: String, daysAgo: Int, hour: Int, minutes: Double, creator: String, archivedDaysAgo: Double, goal: String, blocks: [MeetingBlock]) -> Meeting {
            var item = meeting(id, title, start: at(-daysAgo, hour), minutes: minutes, status: "archived",
                               host: Self.memberName(creator) ?? "Camila Rojas", goal: goal, mentions: "@Camila @Tomás @Diego", blocks: blocks)
            item.raw["createdAt"] = .string(Self.iso(now.addingTimeInterval(Double(-(daysAgo + 3)) * 86_400)))
            item.raw["createdBy"] = .string(creator)
            item.raw["hostId"] = .string(creator)
            item.raw["updatedAt"] = .string(Self.iso(now.addingTimeInterval(-archivedDaysAgo * 86_400)))
            item.raw["updatedBy"] = .string(creator)
            item.raw["channelId"] = .string(channelID)
            return item
        }
        return [
            sample("m-archivada-retro12", "Retro del sprint 12", daysAgo: 30, hour: 16, minutes: 60, creator: "demo-user", archivedDaysAgo: 20,
                   goal: "Revisar el sprint 12 y acordar mejoras para el siguiente.",
                   blocks: [
                       block("a12-b1", "Qué funcionó", 20, leader: "Camila Rojas", points: [point("a12-p1", "Nuevo flujo de registro", "Valentina", "done")]),
                       block("a12-b2", "Qué mejorar", 25, leader: "Camila Rojas", points: [point("a12-p2", "Tiempos de revisión de código", "Diego", "done")]),
                       block("a12-b3", "Cierre", 10, leader: "Camila Rojas"),
                   ]),
            sample("m-archivada-hosting", "Reunión con proveedor de hosting", daysAgo: 45, hour: 11, minutes: 45, creator: "u-tomas", archivedDaysAgo: 35,
                   goal: "Comparar planes y decidir si migramos antes de fin de año.",
                   blocks: [
                       block("ah-b1", "Planes y precios", 25, leader: "Tomás Herrera", points: [point("ah-p1", "Plan dedicado", "Tomás", "done")]),
                       block("ah-b2", "Próximos pasos", 15, leader: "Tomás Herrera"),
                   ]),
        ]
    }

    // MARK: Lecturas

    func meetings(in channelID: String) -> [Meeting] {
        prepareMeetings(in: channelID)
        return planner.meetings[channelID] ?? []
    }

    /// Mismo orden y búsqueda que el servidor: activas por fecha y creación,
    /// archivadas por última modificación; cada palabra debe estar en el título.
    func meetingsPage(archived: Bool, query: String, cursor: String?, limit: Int, in channelID: String) throws -> MeetingsPage {
        guard (1...25).contains(limit) else {
            throw BardoError.server(status: 400, code: "invalid_limit", message: Self.pageLimitMessage)
        }
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count <= 100 else {
            throw BardoError.server(status: 400, code: "invalid_query", message: "Busca por un título de hasta 100 caracteres.")
        }
        let words = Self.fold(trimmed).split(whereSeparator: \.isWhitespace).map(String.init)
        var list = meetings(in: channelID).filter { ($0.status == "archived") == archived }
        if !words.isEmpty {
            list = list.filter { item in
                let title = Self.fold(item.title ?? "")
                return words.allSatisfy { title.contains($0) }
            }
        }
        list.sort { left, right in
            let leftKeys = archived ? [left.updatedAt ?? "", left.date ?? "", left.id] : [left.date ?? "", left.createdAt ?? "", left.id]
            let rightKeys = archived ? [right.updatedAt ?? "", right.date ?? "", right.id] : [right.date ?? "", right.createdAt ?? "", right.id]
            return rightKeys.lexicographicallyPrecedes(leftKeys)
        }
        var offset = 0
        if let cursor {
            guard cursor.hasPrefix("demo:"), let value = Int(cursor.dropFirst(5)), value >= 0 else {
                throw BardoError.server(status: 400, code: "invalid_cursor", message: "Vuelve a abrir la lista para actualizar el historial.")
            }
            offset = value
        }
        let page = Array(list.dropFirst(offset).prefix(limit))
        let next = offset + limit < list.count ? "demo:\(offset + limit)" : nil
        return MeetingsPage(sessions: page, nextCursor: next)
    }

    private static func fold(_ text: String) -> String {
        text.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "es_CL")).lowercased()
    }

    func meeting(_ id: String, in channelID: String) throws -> Meeting {
        guard let found = meetings(in: channelID).first(where: { $0.id == id }) else {
            throw Self.notFound(Self.missingMeeting)
        }
        return found
    }

    func meetingLive(_ id: String, in channelID: String) throws -> MeetingLiveState? {
        guard meetings(in: channelID).contains(where: { $0.id == id }) else {
            throw Self.notFound(Self.missingMeeting)
        }
        return planner.live[channelID]?[id]
    }

    // MARK: Escrituras

    private static let maxJSONBytes = 512 * 1024

    private static func checkSize<T: Encodable>(_ value: T, message: String = "La reunión es demasiado grande para guardarla. Acorta la agenda o el acta e inténtalo de nuevo.") throws {
        let bytes = (try? JSONEncoder().encode(value).count) ?? 0
        if bytes > maxJSONBytes { throw BardoError.server(status: 413, code: "too_large", message: message) }
    }

    private static func nextUpdatedAt(_ previous: String?) -> String {
        let previousMs = PlannerClock.parse(previous) ?? 0
        return PlannerClock.iso(max(PlannerClock.nowMs, previousMs + 1))
    }

    /// sessionFromPayload: aplica los cambios con los mismos valores por defecto
    /// y vuelve a calcular el instante solo si cambió fecha, hora o zona.
    private func session(from payload: [String: PlannerJSON], base: Meeting?, channelID: String) throws -> Meeting {
        func text(_ key: String) -> String? { payload[key]?.stringValue }
        var next = base ?? Meeting(raw: [:])
        let date = SessionRunner.orNull(text("date"))
        let start = SessionRunner.orNull(text("startTime"))
        let zoneValue = SessionRunner.orNull(text("timeZone"))
        let scheduled = SessionRunner.orNull(text("scheduledAt"))
        let sameWallClock = (date == nil || date == base?.date) && (start == nil || start == base?.startTime)
        if base == nil || !sameWallClock || (zoneValue != nil && zoneValue != base?.timeZone) || (scheduled != nil && scheduled != base?.scheduledAt) {
            let zone = zoneValue ?? base?.timeZone ?? timeZone.identifier
            guard MeetingTime.canonicalZone(zone) != nil else {
                throw BardoError.server(status: 422, code: "invalid_schedule", message: MeetingTime.invalidZoneMessage)
            }
            let resolvedDate = date ?? SessionRunner.orNull(base?.date) ?? MeetingTime.civil(PlannerClock.nowMs, zone: zone)?.date ?? ""
            let resolvedStart = start ?? SessionRunner.orNull(base?.startTime) ?? "10:00"
            switch MeetingTime.resolve(date: resolvedDate, startTime: resolvedStart, timeZone: zone, preferred: scheduled) {
            case .failure(let error):
                throw BardoError.server(status: 422, code: "invalid_schedule", message: error.message)
            case .success(let resolved):
                next.raw["date"] = .string(resolvedDate)
                next.raw["startTime"] = .string(resolvedStart)
                next.raw["timeZone"] = .string(resolved.timeZone)
                next.raw["scheduledAt"] = .string(resolved.scheduledAt)
            }
        }
        let title = text("title").map { String($0.prefix(200)).trimmingCharacters(in: .whitespacesAndNewlines) }
        next.raw["title"] = .string(SessionRunner.orNull(title) ?? SessionRunner.orNull(base?.title) ?? "Nueva sesión")
        if let host = payload["hostName"] ?? payload["host"], !host.isNull {
            next.raw["hostName"] = SessionRunner.orNull(host.stringValue.map { String($0.prefix(200)) }).map(PlannerJSON.string) ?? .null
        } else if base == nil {
            next.raw["hostName"] = .string(DemoBardoAPI.user.displayName)
        }
        next.raw.removeValue(forKey: "host")
        if base == nil { next.raw["hostId"] = .string(DemoBardoAPI.user.id) }
        let fallbackDuration = base?.targetDuration ?? 60
        if let value = payload["targetDuration"]?.doubleValue, value.isFinite, value > 0 {
            next.raw["targetDuration"] = .number(min(PlannerClock.jsRound(value), 1440))
        } else {
            next.raw["targetDuration"] = .number(fallbackDuration)
        }
        if let description = text("description") { next.raw["description"] = .string(String(description.prefix(2000))) }
        else if base == nil { next.raw["description"] = .string("") }
        if let mentions = text("mentions") { next.raw["mentions"] = .string(String(mentions.prefix(4000))) }
        else if base == nil { next.raw["mentions"] = .string("") }
        if let blocks = payload["blocks"]?.arrayValue { next.raw["blocks"] = .array(blocks) }
        else if base == nil { next.raw["blocks"] = .array([]) }
        next.raw["status"] = .string(base?.status ?? "scheduled")
        next.raw["channelId"] = .string(channelID)
        return next
    }

    func createMeeting(_ payload: [String: PlannerJSON], in channelID: String) throws -> Meeting {
        try Self.checkSize(payload)
        guard let id = SessionRunner.orNull(payload["id"]?.stringValue), id.count <= 128 else {
            throw BardoError.server(status: 400, code: "invalid_id", message: "La reunión necesita un identificador válido.")
        }
        if let existing = meetings(in: channelID).first(where: { $0.id == id }) { return existing }
        for (otherChannel, list) in planner.meetings where otherChannel != channelID && list.contains(where: { $0.id == id }) {
            throw BardoError.server(status: 409, code: "exists", message: "Esta reunión pertenece a otro canal. Ábrela desde ese canal.")
        }
        var created = try session(from: payload, base: nil, channelID: channelID)
        let stamp = PlannerClock.iso(PlannerClock.nowMs)
        created.raw["id"] = .string(id)
        created.raw["createdAt"] = .string(stamp)
        created.raw["createdBy"] = .string(DemoBardoAPI.user.id)
        created.raw["updatedAt"] = .string(stamp)
        created.raw["updatedBy"] = .string(DemoBardoAPI.user.id)
        planner.meetings[channelID, default: []].insert(created, at: 0)
        touch(channelID)
        return created
    }

    func updateMeeting(_ id: String, payload: [String: PlannerJSON], baseUpdatedAt: String?, in channelID: String) throws -> Meeting {
        try Self.checkSize(payload)
        var list = meetings(in: channelID)
        guard let index = list.firstIndex(where: { $0.id == id }) else { throw Self.notFound(Self.missingMeeting) }
        let current = list[index]
        if let baseUpdatedAt, baseUpdatedAt != current.updatedAt {
            let body: [String: PlannerJSON] = [
                "error": .string("conflict"),
                "message": .string("Otra persona guardó cambios en esta reunión al mismo tiempo."),
                "session": .object(current.raw),
            ]
            throw BardoError.server(status: 409, code: "conflict", message: "Otra persona guardó cambios en esta reunión al mismo tiempo.",
                                    detail: ServerErrorDetail(payload: try? JSONEncoder().encode(body)))
        }
        var updated = try session(from: payload, base: current, channelID: channelID)
        updated.raw["updatedAt"] = .string(Self.nextUpdatedAt(current.updatedAt))
        updated.raw["updatedBy"] = .string(DemoBardoAPI.user.id)
        list[index] = updated
        planner.meetings[channelID] = list
        touch(channelID)
        return updated
    }

    /// Archivar y restaurar cambian solo el estado: no tocan `updatedAt`.
    func setMeetingArchived(_ id: String, _ archived: Bool, in channelID: String) throws {
        var list = meetings(in: channelID)
        guard let index = list.firstIndex(where: { $0.id == id }) else { throw Self.notFound(Self.missingMeeting) }
        list[index].raw["status"] = .string(archived ? "archived" : "scheduled")
        list[index].raw["updatedBy"] = .string(DemoBardoAPI.user.id)
        planner.meetings[channelID] = list
        touch(channelID)
    }

    func deleteMeetingPermanently(_ id: String, in channelID: String) throws {
        let list = meetings(in: channelID)
        guard let item = list.first(where: { $0.id == id }) else { throw Self.notFound(Self.missingMeeting) }
        guard item.isArchived else {
            throw BardoError.server(status: 409, code: "not_archived", message: "Archiva la reunión antes de eliminarla definitivamente.")
        }
        guard item.createdBy == nil || item.createdBy == DemoBardoAPI.user.id else {
            throw BardoError.server(status: 403, code: "forbidden", message: "Solo quien creó la reunión o quien modera el canal puede eliminarla definitivamente.")
        }
        planner.meetings[channelID] = list.filter { $0.id != id }
        planner.live[channelID]?[id] = nil
        touch(channelID)
    }

    func saveMeetingLive(_ id: String, state: MeetingLiveState, in channelID: String) throws -> MeetingLiveState? {
        guard meetings(in: channelID).contains(where: { $0.id == id }) else { throw Self.notFound(Self.missingMeeting) }
        try Self.checkSize(state, message: "La reunión en curso es demasiado grande para guardarla. Acorta el acta e inténtalo de nuevo.")
        var stored = state
        stored.plannerSessionId = id
        if SessionRunner.orNull(stored.sessionId) == nil { stored.sessionId = id }
        if SessionRunner.orNull(stored.updatedAt) == nil { stored.updatedAt = PlannerClock.iso(PlannerClock.nowMs) }
        planner.live[channelID, default: [:]][id] = stored
        touch(channelID)
        return stored
    }

    // MARK: Acuerdos por MD

    /// Como handleAgreementDms: mismos límites y códigos. En la demo, Javiera
    /// pidió no recibir MD de Bardo y Matías tiene los MD cerrados, para ver
    /// cómo se informan los envíos que no llegan.
    func sendAgreementDMs(_ meetingID: String, items: [AgreementDMItem], in channelID: String) throws -> [AgreementDMItemResult] {
        let meeting = try meeting(meetingID, in: channelID)
        guard !items.isEmpty else {
            throw BardoError.server(status: 400, code: "invalid_items", message: "Elige al menos un acuerdo con responsable.")
        }
        guard items.count <= 25 else {
            throw BardoError.server(status: 422, code: "too_many_agreements", message: "Puedes enviar hasta 25 acuerdos a la vez.")
        }
        guard Set(items.map(\.assigneeId)).count <= 10 else {
            throw BardoError.server(status: 422, code: "too_many_people", message: "Puedes enviar acuerdos a un máximo de 10 personas a la vez.")
        }
        var saved = Set((meeting.blocks ?? []).flatMap { ($0.decisions ?? []).compactMap(\.storedID) })
        for decision in planner.live[channelID]?[meetingID]?.decisions ?? [] {
            if let id = decision.storedID { saved.insert(id) }
        }
        var results: [AgreementDMItemResult] = []
        var seen = Set<String>()
        for item in items {
            let key = "\(meetingID):\(item.agreementId):\(item.assigneeId)"
            guard seen.insert(key).inserted else { continue }
            let code: String?
            if !saved.contains(item.agreementId) { code = "not_saved" }
            else if item.assigneeId == "u-javiera" { code = "opted_out" }
            else if item.assigneeId == "u-matias" { code = "dm_closed" }
            else if planner.sentAgreementDMs.contains(key) { code = "already_sent" }
            else { code = nil }
            if code == nil { planner.sentAgreementDMs.insert(key) }
            results.append(AgreementDMItemResult(assigneeId: item.assigneeId, agreementId: item.agreementId, ok: code == nil, code: code))
        }
        touch(channelID)
        return results
    }

    // MARK: Agenda como documento

    func createAgendaDocument(id: String, title: String, description: String, markdown: String, in channelID: String) throws -> BardoDocument {
        if let existing = docs.documents[channelID]?.first(where: { $0.id == id }) {
            let body: [String: PlannerJSON] = [
                "error": .string("exists"),
                "message": .string("Ya existe un documento con ese identificador."),
                "document": .object([
                    "id": .string(existing.id),
                    "title": existing.title.map(PlannerJSON.string) ?? .null,
                    "description": existing.description.map(PlannerJSON.string) ?? .null,
                    "markdown": existing.markdown.map(PlannerJSON.string) ?? .null,
                    "updatedAt": existing.updatedAt.map(PlannerJSON.string) ?? .null,
                    "createdAt": existing.createdAt.map(PlannerJSON.string) ?? .null,
                    "space": .string(existing.space ?? "channel"),
                    "role": existing.role.map(PlannerJSON.string) ?? .null,
                ]),
            ]
            throw BardoError.server(status: 409, code: "exists", message: "Ya existe un documento con ese identificador.",
                                    detail: ServerErrorDetail(payload: try? JSONEncoder().encode(body)))
        }
        let stamp = Self.iso(Date())
        var document = BardoDocument(id: id, space: "channel", role: "channel", linkAccess: nil, title: title,
                                     updatedAt: stamp, createdAt: stamp, archived: false)
        document.description = description
        document.markdown = markdown
        document.createdByName = DemoBardoAPI.user.displayName
        document.updatedByName = DemoBardoAPI.user.displayName
        document.sourceName = "Creado en Bardo"
        docs.documents[channelID, default: []].insert(document, at: 0)
        touch(channelID)
        return document
    }
}
#endif

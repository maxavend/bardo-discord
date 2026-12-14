import Foundation

/// Port de la lógica de RecapToCardsDialog.jsx: cada acuerdo pasa a Tareas, se
/// envía por MD a su responsable o se descarta. Se puede repetir: un acuerdo
/// ya convertido nunca se duplica (origen estable `planner:<reunión>:<clave>`).
enum AgreementTriage {
    /// Límites del servidor (src/limits.js).
    static let maxDMAgreements = 25
    static let maxDMPeople = 10
    static let maxCardsPerBulk = 30

    enum Action: String, CaseIterable, Identifiable, Hashable {
        case task, dm, discard
        var id: String { rawValue }
        var label: String {
            switch self {
            case .task: "Tarea"
            case .dm: "MD"
            case .discard: "Descartar"
            }
        }
        /// Lo que se guarda en el acuerdo (`triage`).
        var triage: String {
            switch self {
            case .task: "task"
            case .dm: "dm"
            case .discard: "discarded"
            }
        }
    }

    /// Persona elegida como responsable (id de Discord y nombre visible).
    struct Assignee: Hashable {
        var id: String
        var name: String
    }

    struct Row: Hashable, Identifiable {
        var agreement: PlannerMarkdown.Agreement
        var sourceRef: String
        var action: Action?
        var assignee: Assignee?
        var id: String { sourceRef }

        /// «Pau» del acuerdo, sin «@».
        var ownerHint: String? {
            agreement.owner.map { $0.hasPrefix("@") ? String($0.dropFirst()) : $0 }.flatMap(plannerNonEmpty)
        }
    }

    // MARK: Responsable

    private static func isNumericID(_ text: String) -> Bool {
        !text.isEmpty && text.allSatisfy { $0.isASCII && $0.isNumber }
    }

    /// resolveOwner: el dueño del acuerdo («@Pau», «Pau») entre las personas del
    /// servidor. Con `ownerId` numérico se usa tal cual. Fuera de producción
    /// (la demo) también vale un id que exista en la lista.
    static func resolveOwner(_ owner: String?, ownerId: String?, members: [DiscordMember], production: Bool) -> Assignee? {
        let raw = (owner ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let name = (raw.hasPrefix("@") ? String(raw.dropFirst()) : raw).lowercased()
        guard !name.isEmpty else { return nil }
        if let ownerId, isNumericID(ownerId) || (!production && members.contains(where: { $0.id == ownerId })) {
            let byID = members.first { $0.id == ownerId }
            let fallback = raw.hasPrefix("@") ? String(raw.dropFirst()) : raw
            return Assignee(id: ownerId, name: plannerNonEmpty(byID?.globalName) ?? plannerNonEmpty(byID?.username) ?? fallback)
        }
        let match = members.first { member in
            !member.id.hasPrefix("custom-")
                && (!production || isNumericID(member.id))
                && [member.globalName, member.username, member.tag.map { $0.hasPrefix("@") ? String($0.dropFirst()) : $0 }]
                    .contains { ($0 ?? "").lowercased() == name }
        }
        guard let match else { return nil }
        return Assignee(id: match.id, name: plannerNonEmpty(match.globalName) ?? plannerNonEmpty(match.username) ?? match.displayName)
    }

    // MARK: Filas

    /// Lo ya decidido queda sin acción; lo pendiente propone «Tarea».
    static func rows(_ agreements: [PlannerMarkdown.Agreement], sessionID: String, members: [DiscordMember], production: Bool) -> [Row] {
        agreements.map { agreement in
            Row(
                agreement: agreement,
                sourceRef: KanbanSourceRef.agreement(sessionID: sessionID, agreementID: agreement.storedID,
                                                     blockID: agreement.blockID, content: agreement.content),
                action: agreement.triage == nil ? .task : nil,
                assignee: resolveOwner(agreement.owner, ownerId: agreement.ownerId, members: members, production: production)
            )
        }
    }

    /// Las que ya son tareas (por su origen) quedan sin acción.
    static func applyExisting(_ rows: [Row], existing: Set<String>) -> [Row] {
        rows.map { row in
            var next = row
            if existing.contains(row.sourceRef) { next.action = nil }
            return next
        }
    }

    // MARK: Plan

    struct Plan: Hashable {
        var tasks: [Row]
        var dms: [Row]
        var discards: [Row]

        var total: Int { tasks.count + dms.count + discards.count }

        /// Un MD necesita responsable y un acuerdo ya guardado (con id).
        var missingDMOwner: Bool { dms.contains { $0.assignee == nil || $0.agreement.storedID == nil } }

        /// «Selecciona hasta 25 acuerdos…» o «…hasta 10 responsables…».
        var dmLimitMessage: String? {
            if dms.count > AgreementTriage.maxDMAgreements {
                return "Selecciona hasta \(AgreementTriage.maxDMAgreements) acuerdos para enviar por MD a la vez."
            }
            if Set(dms.compactMap { $0.assignee?.id }).count > AgreementTriage.maxDMPeople {
                return "Selecciona hasta \(AgreementTriage.maxDMPeople) responsables para enviar por MD a la vez."
            }
            return nil
        }

        /// «Crear 3 tareas · enviar 1 MD · descartar 2» (con mayúscula inicial).
        var submitLabel: String {
            let parts = [
                tasks.isEmpty ? nil : AgreementTriage.plural(tasks.count, "Crear 1 tarea", "Crear # tareas"),
                dms.isEmpty ? nil : AgreementTriage.plural(dms.count, "enviar 1 MD", "enviar # MD"),
                discards.isEmpty ? nil : AgreementTriage.plural(discards.count, "descartar 1", "descartar #"),
            ].compactMap { $0 }.joined(separator: " · ")
            guard let first = parts.first else { return "Elige una acción" }
            return first.uppercased() + parts.dropFirst()
        }

        func canSubmit(hasTargetColumn: Bool) -> Bool {
            total > 0 && (tasks.isEmpty || hasTargetColumn) && !missingDMOwner && dmLimitMessage == nil
        }
    }

    static func plan(_ rows: [Row], existing: Set<String>) -> Plan {
        let pending = rows.filter { !existing.contains($0.sourceRef) }
        return Plan(
            tasks: pending.filter { $0.action == .task },
            dms: pending.filter { $0.action == .dm },
            discards: pending.filter { $0.action == .discard }
        )
    }

    static func plural(_ count: Int, _ one: String, _ many: String) -> String {
        count == 1 ? one : many.replacingOccurrences(of: "#", with: String(count))
    }

    // MARK: Tareas

    /// La tarjeta de un acuerdo: «Acuerdo de la reunión «T» (origen).» y, si el
    /// responsable no se pudo resolver, «Responsable sugerido: X».
    static func cardDraft(_ row: Row, meetingTitle: String, dueDate: String?) -> KanbanCardDraft {
        let unresolved = row.assignee == nil ? row.ownerHint.map { "\nResponsable sugerido: \($0)" } ?? "" : ""
        let description = "Acuerdo de la reunión «\(meetingTitle)» (\(row.agreement.origin)).\(unresolved)"
        return KanbanCardDraft(
            title: KanbanText.clip(row.agreement.content, KanbanLimits.title),
            columnId: nil,
            description: KanbanText.clip(description, KanbanLimits.description),
            priority: nil,
            dueDate: dueDate,
            assigneeId: row.assignee?.id,
            assigneeName: row.assignee?.name,
            sourceRef: row.sourceRef
        )
    }

    // MARK: MD

    static let dmErrors: [String: String] = [
        "dm_closed": "tiene los MD cerrados",
        "opted_out": "pidió no recibir MD de Bardo",
        "no_access": "no tiene acceso a este canal",
        "delivery_pending": "tiene un envío en curso. Revisa el acuerdo en un momento",
        "verification_unavailable": "no recibió el MD. Inténtalo de nuevo cuando se pueda verificar su configuración",
        "rate_limited": "no lo recibió: alcanzaste el límite de MD por hora",
        "not_saved": "no lo recibió: el acuerdo aún no se guarda, inténtalo en unos segundos",
    ]

    static func dmItems(_ dms: [Row]) -> [AgreementDMItem] {
        dms.compactMap { row in
            guard let id = row.agreement.storedID, let assignee = row.assignee else { return nil }
            return AgreementDMItem(agreementId: id, assigneeId: assignee.id)
        }
    }

    /// «Texto…» · Pau tiene los MD cerrados.
    static func dmFailureLine(_ row: Row, code: String?) -> String {
        let reason = code.flatMap { dmErrors[$0] } ?? "tiene un envío sin confirmar. Vuelve a revisar el acuerdo"
        return "«\(String(row.agreement.content.prefix(80)))» · \(row.assignee?.name ?? "") \(reason)."
    }

    // MARK: Resultado

    struct Outcome: Hashable {
        var created = 0
        var sent = 0
        var previouslySent = 0
        var discarded = 0
        var failures: [String] = []
        /// id del acuerdo → task | dm | discarded.
        var triage: [String: String] = [:]

        var summaryLines: [String] {
            let lines = [
                created > 0 ? AgreementTriage.plural(created, "Se creó 1 tarea.", "Se crearon # tareas.") : nil,
                sent > 0 ? AgreementTriage.plural(sent, "Se envió 1 acuerdo por MD.", "Se enviaron # acuerdos por MD.") : nil,
                previouslySent > 0 ? AgreementTriage.plural(previouslySent, "1 acuerdo ya tenía entrega confirmada.", "# acuerdos ya tenían entrega confirmada.") : nil,
                discarded > 0 ? AgreementTriage.plural(discarded, "Se descartó 1 acuerdo.", "Se descartaron # acuerdos.") : nil,
            ].compactMap { $0 }
            return lines.isEmpty ? ["No hubo cambios."] : lines
        }
    }

    /// Lee los resultados de los MD como la web: enviado, ya enviado o falla con motivo.
    static func applyDMResults(_ dms: [Row], results: [AgreementDMItemResult], into outcome: inout Outcome) {
        let byKey = Dictionary(results.map { ("\($0.assigneeId):\($0.agreementId)", $0) }, uniquingKeysWith: { first, _ in first })
        for row in dms {
            guard let id = row.agreement.storedID, let assignee = row.assignee else { continue }
            let result = byKey["\(assignee.id):\(id)"]
            if result?.ok == true || result?.code == "already_sent" {
                outcome.triage[id] = "dm"
                if result?.ok == true { outcome.sent += 1 } else { outcome.previouslySent += 1 }
            } else {
                outcome.failures.append(dmFailureLine(row, code: result?.code))
            }
        }
    }

    /// Marca la decisión en los acuerdos de la agenda (handleTriageAgreements).
    static func mark(_ meeting: Meeting, _ triage: [String: String]) -> Meeting {
        guard !triage.isEmpty else { return meeting }
        var next = meeting
        next.blocks = (meeting.blocks ?? []).map { block in
            guard let decisions = block.decisions, !decisions.isEmpty else { return block }
            var updated = block
            updated.decisions = decisions.map { mark($0, triage) }
            return updated
        }
        return next
    }

    /// Lo mismo en el estado en vivo; nil si no cambia nada.
    static func mark(_ state: MeetingLiveState, _ triage: [String: String]) -> MeetingLiveState? {
        let decisions = state.decisions ?? []
        guard decisions.contains(where: { $0.storedID.map { triage[$0] != nil } ?? false }) else { return nil }
        var next = state
        next.decisions = decisions.map { mark($0, triage) }
        return next
    }

    private static func mark(_ decision: MeetingDecision, _ triage: [String: String]) -> MeetingDecision {
        guard let id = decision.storedID, let value = triage[id] else { return decision }
        var next = decision
        next.triage = value
        return next
    }

    /// Pista bajo un acuerdo ya decidido antes.
    static func previousHint(_ triage: String?) -> String? {
        switch triage {
        case "task": "Ya está en Tareas"
        case "dm": "Ya se envió por MD"
        case "discarded": "Descartado"
        default: nil
        }
    }
}

import Foundation

/// Port de los generadores de texto de la web (planner-store.js y
/// minutes-doc.js): el anuncio para Discord, la agenda como documento, el acta
/// y la huella para saber si alguien editó la agenda en Documentos.
nonisolated enum PlannerMarkdown {
    // MARK: Fechas

    /// «2026-10-08» → «jueves, 8 de octubre» (Intl es-CL); otros valores pasan tal cual.
    static func formatMeetingDateLong(_ iso: String?) -> String {
        guard let iso else { return "" }
        let text = iso.trimmingCharacters(in: .whitespaces)
        guard let match = text.wholeMatch(of: #/(\d{4})-(\d{2})-(\d{2})/#),
              let year = Int(match.1), let month = Int(match.2), let day = Int(match.3) else { return iso }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        guard let date = calendar.date(from: DateComponents(year: year, month: month, day: day)),
              calendar.component(.month, from: date) == month, calendar.component(.day, from: date) == day else { return iso }
        let formatter = DateFormatter()
        formatter.calendar = calendar
        formatter.locale = Locale(identifier: "es_CL")
        formatter.timeZone = calendar.timeZone
        formatter.dateFormat = "EEEE, d 'de' MMMM"
        return formatter.string(from: date)
    }

    // MARK: Anuncio

    /// generateDiscordAnnouncement: el texto que se pega en el canal.
    static func announcement(_ meeting: Meeting) -> String {
        let computed = TimeEngine.computePlannerTimes(meeting)
        let mentions = (computed.mentions ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let dateText = SessionRunner.orNull(computed.date).map(formatMeetingDateLong) ?? "Fecha por confirmar"
        let start = SessionRunner.orNull(computed.startTime) ?? "10:00"
        let stamp = MeetingTime.discordTimestamp(computed)
        let schedule = TimeEngine.plannedSchedule(computed)

        var text = "📢 **Reunión: \(computed.title ?? "")**\n"
        if !mentions.isEmpty { text += "👥 \(mentions)\n" }
        text += "📅 **Fecha:** \(dateText) · ⏰ **Hora:** \(start) a \(schedule.plannedEnd) · \(MeetingTime.zoneLabel(computed)) (\(PlannerCopy.formatMeetingDuration(Double(schedule.plannedMinutes))))\n"
        if !stamp.isEmpty { text += "En tu zona: \(stamp)\n" }
        if let host = SessionRunner.orNull(computed.hostName) { text += "👤 **\(PlannerCopy.facilitatorsText(host, separator: ":** "))\n" }
        if let description = SessionRunner.orNull(computed.description) { text += "\n> \(description)\n" }

        text += "\n**📋 Agenda de la reunión:**\n"
        var number = 0
        for block in computed.blocks ?? [] {
            let minutes = block.durationMinutes ?? 0
            if block.isBreak == true {
                text += "☕ *\(SessionRunner.orNull(block.title) ?? "Descanso") (\(minutes) min)*\n"
                continue
            }
            number += 1
            text += "\(number). **\(SessionRunner.orNull(block.title) ?? "Bloque sin título")** (\(minutes) min)"
            if let leader = SessionRunner.orNull(block.leader) { text += " — *Facilita: \(leader)*" }
            text += "\n"
            for point in block.subpoints ?? [] {
                let presenter = SessionRunner.orNull(point.presenter).map { " · \($0)" } ?? ""
                text += "   • \(point.title ?? "")\(presenter)\n"
            }
        }
        return text
    }

    // MARK: Agenda

    /// generateAgendaMarkdown: la agenda como documento (tarjeta en el canal).
    static func agenda(_ meeting: Meeting) -> String {
        let computed = TimeEngine.computePlannerTimes(meeting)
        let schedule = TimeEngine.plannedSchedule(computed)
        let mentions = (computed.mentions ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        var lines: [String] = []
        var meta = [
            "**Fecha:** \(SessionRunner.orNull(computed.date).map(formatMeetingDateLong) ?? "Por confirmar")",
            "**Hora:** \(SessionRunner.orNull(computed.startTime) ?? "10:00") a \(schedule.plannedEnd) · \(MeetingTime.zoneLabel(computed)) (\(PlannerCopy.formatMeetingDuration(Double(schedule.plannedMinutes))))",
        ]
        if let host = SessionRunner.orNull(computed.hostName) { meta.append("**\(PlannerCopy.facilitatorsText(host, separator: ":** "))") }
        if !mentions.isEmpty { meta.append("**Participan:** \(mentions)") }
        lines += ["> \(meta.joined(separator: " | "))", ""]
        if let description = SessionRunner.orNull(computed.description) { lines += ["## Objetivo", "", description, ""] }

        lines += ["## Agenda", ""]
        let blocks = computed.blocks ?? []
        if blocks.isEmpty { lines += ["*Todavía no hay temas en la agenda.*", ""] }
        var number = 0
        for block in blocks {
            let duration = PlannerCopy.formatMeetingDuration(Double(block.durationMinutes ?? 0))
            if block.isBreak == true {
                lines += ["*☕ \(SessionRunner.orNull(block.title) ?? "Descanso") (\(duration))*", ""]
                continue
            }
            number += 1
            lines.append("### \(number). \(SessionRunner.orNull(block.title) ?? "Bloque sin título") (\(duration))")
            if let leader = SessionRunner.orNull(block.leader) { lines.append("*Facilita: \(leader)*") }
            if let intro = SessionRunner.orNull(block.introDesc) { lines += ["", intro] }
            lines.append("")
            let points = block.subpoints ?? []
            for point in points {
                let presenter = SessionRunner.orNull(point.presenter).map { " · *\($0)*" } ?? ""
                lines.append("- \(SessionRunner.orNull(point.title) ?? "Tema sin título")\(presenter)")
            }
            if !points.isEmpty { lines.append("") }
        }
        return lines.joined(separator: "\n")
    }

    /// Descripción del documento de agenda: «Agenda de la reunión del jueves, 8 de octubre».
    static func agendaDescription(_ meeting: Meeting) -> String {
        "Agenda de la reunión" + (SessionRunner.orNull(meeting.date).map { " del \(formatMeetingDateLong($0))" } ?? "")
    }

    /// Id estable del documento de agenda de una reunión.
    static func agendaDocumentID(_ meeting: Meeting) -> String { "agenda-\(meeting.id)" }

    // MARK: Acuerdos

    struct Agreement: Hashable, Identifiable {
        var key: String
        var storedID: String?
        var content: String
        var owner: String?
        var ownerId: String?
        var triage: String?
        var blockID: String?
        var blockTitle: String
        var pointTitle: String?

        var id: String { key }
        /// «Bloque → Tema» o solo el bloque.
        var origin: String { pointTitle.map { "\(blockTitle) → \($0)" } ?? blockTitle }
    }

    /// collectMeetingAgreements: cada acuerdo una vez, de la agenda y del
    /// estado en vivo (mismo id), con su bloque de origen.
    static func agreements(_ meeting: Meeting, live: MeetingLiveState? = nil) -> [Agreement] {
        let blocks = meeting.blocks ?? []
        var order: [String] = []
        var byKey: [String: Agreement] = [:]
        func add(_ decision: MeetingDecision, blockID: String?) {
            guard !decision.content.isEmpty else { return }
            let block = blocks.first { $0.id == blockID }
            let point = (block?.subpoints ?? []).first { $0.id == decision.pointId }
            let key = decision.storedID ?? "\(block?.id ?? "")|\(decision.content)"
            let previous = byKey[key]
            if previous == nil { order.append(key) }
            byKey[key] = Agreement(
                key: key,
                storedID: decision.storedID ?? previous?.storedID,
                content: decision.content,
                owner: SessionRunner.orNull(decision.owner) ?? previous?.owner,
                ownerId: SessionRunner.orNull(decision.ownerId) ?? previous?.ownerId,
                triage: SessionRunner.orNull(decision.triage) ?? previous?.triage,
                blockID: block?.id ?? previous?.blockID,
                blockTitle: SessionRunner.orNull(block?.title) ?? previous?.blockTitle ?? "Reunión",
                pointTitle: SessionRunner.orNull(point?.title) ?? previous?.pointTitle
            )
        }
        for block in blocks {
            for decision in block.decisions ?? [] { add(decision, blockID: block.id) }
        }
        for decision in live?.decisions ?? [] { add(decision, blockID: decision.blockId) }
        return order.compactMap { byKey[$0] }
    }

    // MARK: Acta

    /// generateMinutesMarkdown: el acta con acuerdos y agenda por bloques.
    static func minutes(_ meeting: Meeting, live: MeetingLiveState? = nil, now: Double = PlannerClock.nowMs) -> String {
        let computed = TimeEngine.computePlannerTimes(meeting)
        let agreements = agreements(computed, live: live)
        func ownerTag(_ owner: String) -> String { "@" + (owner.hasPrefix("@") ? String(owner.dropFirst()) : owner) }

        let schedulePlanned = TimeEngine.plannedSchedule(computed).plannedMinutes
        let planned = schedulePlanned > 0 ? schedulePlanned : TimeEngine.totalCalculatedDuration(computed)
        var actual = 0
        if let live, (live.sessionStartedAt ?? 0) != 0 {
            let end = (live.sessionEndedAt ?? 0) != 0 ? live.sessionEndedAt! : now
            actual = Int(PlannerClock.jsRound(SessionRunner.elapsedSessionMs(live, now: end) / 60_000))
        }
        let duration = actual > 0 && !TimeEngine.wasMeetingLeftOpen(actualMinutes: Double(actual), plannedMinutes: Double(planned))
            ? "**Duración:** \(PlannerCopy.formatMeetingDuration(Double(actual))) (de \(PlannerCopy.formatMeetingDuration(Double(planned))) planificados)"
            : "**Duración planificada:** \(PlannerCopy.formatMeetingDuration(Double(planned)))"

        let host = SessionRunner.orNull(computed.hostName).map { PlannerCopy.facilitatorsText($0, separator: ":** ") } ?? "Facilita:** Sin asignar"
        var markdown = "# Acta: \(computed.title ?? "")\n\n"
        markdown += "> **Fecha:** \(SessionRunner.orNull(computed.date).map(formatMeetingDateLong) ?? "Sin fecha") | **\(host) | \(duration) | **Acuerdos:** \(agreements.count)\n\n"
        markdown += "---\n\n"
        markdown += "## 📋 Resumen de acuerdos\n\n"
        if agreements.isEmpty {
            markdown += "*No se registraron acuerdos en esta reunión.*\n\n"
        } else {
            for agreement in agreements {
                let owner = agreement.owner.map { " | 👤 **Responsable:** \(ownerTag($0))" } ?? ""
                markdown += "- ✅ **\(agreement.content)**\n  *📌 Surgió en: \(agreement.origin)\(owner)*\n\n"
            }
        }
        markdown += "---\n\n"
        markdown += "## ⏱️ Agenda por bloques\n\n"

        let blocks = computed.blocks ?? []
        if blocks.isEmpty {
            markdown += "*La reunión no tenía bloques.*\n"
            return markdown
        }
        for (index, block) in blocks.enumerated() {
            let fallback = block.isBreak == true ? "Descanso" : "Bloque sin título"
            markdown += "### \(index + 1). \(SessionRunner.orNull(block.title) ?? fallback) (\(block.durationMinutes ?? 0) min)\n"
            if let leader = SessionRunner.orNull(block.leader) { markdown += "* **Facilita:** \(leader)\n" }
            if let intro = SessionRunner.orNull(block.introDesc) { markdown += "* **Contexto:** \(intro)\n" }
            markdown += "\n"

            let blockAgreements = agreements.filter { $0.blockID == block.id }
            if !blockAgreements.isEmpty {
                markdown += "**Acuerdos de este bloque:**\n"
                for agreement in blockAgreements {
                    let owner = agreement.owner.map { " (\(ownerTag($0)))" } ?? ""
                    markdown += "- ✅ \(agreement.content)\(owner)\n"
                }
                markdown += "\n"
            }

            let points = block.subpoints ?? []
            if !points.isEmpty {
                markdown += "**Temas:**\n"
                for point in points {
                    let status = live.map { SessionRunner.pointStatus($0, point.id) } ?? point.status
                    let marker = status == SessionRunner.PointStatus.done ? "[x]" : status == SessionRunner.PointStatus.skipped ? "[-]" : "[ ]"
                    let presenter = SessionRunner.orNull(point.presenter).map { " · *\($0)*" } ?? ""
                    let statusText = status == SessionRunner.PointStatus.done ? " *(Tratado)*" : status == SessionRunner.PointStatus.skipped ? " *(Saltado)*" : ""
                    markdown += "- \(marker) \(SessionRunner.orNull(point.title) ?? "Tema sin título")\(presenter)\(statusText)\n"
                }
                markdown += "\n"
            }
            markdown += "---\n\n"
        }
        return markdown
    }

    // MARK: Huella del contenido

    /// minutesContentHash: FNV-1a de 32 bits sobre el texto con los espacios
    /// colapsados (unidades UTF-16, como `charCodeAt`) → «<largo base36>-<hash hex>».
    static func contentHash(_ markdown: String) -> String {
        let collapsed = markdown
            .replacing(#/\s+/#, with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        var hash: UInt32 = 0x811c9dc5
        var length = 0
        for unit in collapsed.utf16 {
            hash ^= UInt32(unit)
            hash = hash &* 0x01000193
            length += 1
        }
        return "\(String(length, radix: 36))-\(String(hash, radix: 16))"
    }

    enum SavePlan: String {
        /// No existe: crearla.
        case create
        /// Existe y nadie la editó: regenerarla.
        case update
        /// Alguien la editó en Documentos: no reemplazarla sin preguntar.
        case confirm
    }

    /// planMinutesSave: crear, actualizar o (si fue editada) no tocarla.
    static func planSave(existingMarkdown: String?, generated: String, lastGeneratedHash: String?) -> SavePlan {
        guard let existingMarkdown else { return .create }
        let current = contentHash(existingMarkdown)
        if let lastGeneratedHash, current == lastGeneratedHash { return .update }
        if current == contentHash(generated) { return .update }
        return .confirm
    }
}

import Foundation

/// Textos del resumen de una reunión (SessionRecapView.jsx): la línea de
/// datos, las cifras y el «Copiar resumen» con formato de Discord.
nonisolated enum MeetingRecapText {
    /// formatRecapDate: «2026-10-08» → «Jue, 8 oct» (Intl es-CL, sin puntos).
    static func recapDate(_ iso: String?) -> String {
        guard let iso, let match = iso.wholeMatch(of: #/(\d{4})-(\d{2})-(\d{2})/#),
              let year = Int(match.1), let month = Int(match.2), let day = Int(match.3),
              year > 0, month > 0, day > 0 else { return "" }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        guard let date = calendar.date(from: DateComponents(year: year, month: month, day: day)) else { return "" }
        let formatter = DateFormatter()
        formatter.calendar = calendar
        formatter.timeZone = calendar.timeZone
        formatter.locale = Locale(identifier: "es_CL")
        formatter.dateFormat = "EEE, d MMM"
        let text = formatter.string(from: date).replacingOccurrences(of: ".", with: "")
        return text.prefix(1).uppercased() + text.dropFirst()
    }

    /// «Jue, 8 oct · 10:00–11:00 Santiago · Duró 52 min · Facilita Ana».
    static func metaLine(_ meeting: Meeting, recap: SessionAssistant.Recap, timeLabel: String?) -> String {
        [
            SessionRunner.orNull(recapDate(meeting.date)),
            plannerNonEmpty(meeting.startTime) != nil ? timeLabel : nil,
            !recap.leftOpen && recap.actualDurationMinutes > 0 ? "Duró \(TimeEngine.formatSpokenDuration(Double(recap.actualDurationMinutes)))" : nil,
            SessionRunner.orNull(PlannerCopy.facilitatorsText(meeting.hostName)),
        ]
        .compactMap { $0 }
        .joined(separator: " · ")
    }

    /// handleCopyRecap: el resumen para pegar en Discord (negritas y emojis).
    static func discordSummary(_ recap: SessionAssistant.Recap) -> String {
        let spoken = { (minutes: Int) in TimeEngine.formatSpokenDuration(Double(minutes)) }
        var text = "📋 **Resumen · \(recap.title)**\n"
        text += recap.leftOpen
            ? "⏱ **Duración:** no se pudo medir porque la reunión quedó abierta · \(spoken(recap.plannedDurationMinutes)) planificados\n"
            : "⏱ **Duración:** \(spoken(recap.actualDurationMinutes)) de \(spoken(recap.plannedDurationMinutes)) planificados\n"
        text += "📚 **Bloques:** \(recap.completedCount) de \(recap.totalBlocksCount) completados"
        if recap.skippedCount > 0 { text += " · \(recap.skippedCount) saltados" }
        text += "\n"
        text += "✅ **Temas tratados:** \(recap.completedPointsCount) de \(recap.totalPointsCount)"
        if recap.skippedPointsCount > 0 { text += " · \(recap.skippedPointsCount) saltados" }
        text += "\n"
        if !recap.recordings.isEmpty {
            text += "🎙 **Grabaciones:** \(recap.recordings.count) (\(spoken(recap.totalRecordedMinutes)) de audio)\n"
        }
        text += "📝 **Acuerdos:** \(recap.decisions.count)\n"
        if !recap.decisions.isEmpty {
            text += "\n**Acuerdos:**\n"
            for decision in recap.decisions {
                let owner = SessionRunner.orNull(decision.owner).map { " (@\($0.hasPrefix("@") ? String($0.dropFirst()) : $0))" } ?? ""
                text += "- \(decision.content)\(owner)\n"
            }
        }
        return text
    }

    /// Una cifra del resumen: etiqueta, valor y una pista debajo.
    struct Stat: Hashable, Identifiable {
        enum Kind: String { case time, blocks, topics, recordings, agreements }
        var kind: Kind
        var label: String
        var value: String
        var hint: String?
        var id: Kind { kind }
    }

    /// Las cifras del resumen, con los mismos textos de la web.
    static func stats(_ recap: SessionAssistant.Recap) -> [Stat] {
        let spoken = { (minutes: Int) in TimeEngine.formatSpokenDuration(Double(minutes)) }
        var stats = [
            Stat(kind: .time, label: recap.timeEffectiveLabel,
                 value: recap.leftOpen ? "—" : spoken(recap.actualDurationMinutes),
                 hint: recap.leftOpen
                    ? "Quedó abierta \(spoken(recap.actualDurationMinutes)), así que no se puede medir"
                    : "de \(spoken(recap.plannedDurationMinutes)) planificados"),
            Stat(kind: .blocks, label: "Bloques", value: "\(recap.completedCount) de \(recap.totalBlocksCount)",
                 hint: recap.skippedCount > 0 ? "\(recap.skippedCount) saltados" : nil),
            Stat(kind: .topics, label: "Temas tratados",
                 value: recap.totalPointsCount > 0 ? "\(recap.completedPointsCount) de \(recap.totalPointsCount)" : "—",
                 hint: recap.totalPointsCount == 0 ? "Sin temas" : recap.skippedPointsCount > 0 ? "\(recap.skippedPointsCount) saltados" : nil),
        ]
        if !recap.recordings.isEmpty {
            stats.append(Stat(kind: .recordings, label: "Grabaciones", value: "\(recap.recordings.count)",
                              hint: "\(spoken(recap.totalRecordedMinutes)) de audio"))
        }
        let count = recap.decisions.count
        stats.append(Stat(kind: .agreements, label: "Acuerdos", value: "\(count)",
                          hint: count > 0 ? (count == 1 ? "registrado" : "registrados") : "Ninguno anotado"))
        return stats
    }

    /// Acuerdos aún sin decidir (para «Revisar acuerdos (N)»).
    static func pendingAgreementsCount(_ meeting: Meeting, live: MeetingLiveState?) -> Int {
        PlannerMarkdown.agreements(meeting, live: live).filter { $0.triage == nil }.count
    }

    // MARK: Acta y agenda como documento

    /// Id estable del acta: guardar de nuevo actualiza la misma.
    static func minutesDocumentID(_ meeting: Meeting) -> String { "minutes-\(meeting.id)" }

    static func minutesTitle(_ meeting: Meeting) -> String {
        "Acta: \(SessionRunner.orNull(meeting.title) ?? "Reunión")"
    }

    /// «Acta y acuerdos de la reunión del jueves, 8 de octubre» (sin fecha, la de hoy).
    static func minutesDescription(_ meeting: Meeting, today: String) -> String {
        "Acta y acuerdos de la reunión del \(PlannerMarkdown.formatMeetingDateLong(SessionRunner.orNull(meeting.date) ?? today))"
    }
}

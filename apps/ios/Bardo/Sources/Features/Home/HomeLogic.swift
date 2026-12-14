import Foundation

/// Qué muestra Inicio y en qué orden: lo urgente primero (la reunión de ahora,
/// las tareas que vencen) y lo reciente después. Port de activity-app/src/home-model.js.
enum HomeLogic {
    static let focusWindow: TimeInterval = 7 * 24 * 3600
    static let defaultMeetingMinutes: Double = 60

    // MARK: Tareas

    struct TaskGroup: Identifiable, Equatable {
        enum Kind: String { case overdue, today, week, later, undated }
        let kind: Kind
        let cards: [KanbanCard]
        let total: Int

        var id: Kind { kind }
        var label: String {
            switch kind {
            case .overdue: "Vencidas"
            case .today: "Hoy"
            case .week: "Próximos 7 días"
            case .later: "Más adelante"
            case .undated: "Sin fecha"
            }
        }
    }

    struct TaskSummary: Equatable {
        let groups: [TaskGroup]
        let total: Int
        let overdue: Int
        let dueToday: Int

        /// «2 vencidas · 1 para hoy».
        var headline: String {
            [overdue > 0 ? "\(overdue) \(overdue == 1 ? "vencida" : "vencidas")" : nil,
             dueToday > 0 ? "\(dueToday) para hoy" : nil]
                .compactMap { $0 }
                .joined(separator: " · ")
        }
    }

    /// Tareas abiertas: las que no están en la columna de hechas ni archivadas.
    static func openCards(_ cards: [KanbanCard], board: KanbanBoard?) -> [KanbanCard] {
        let done = board?.doneColumnID
        return cards.filter { $0.archivedAt == nil && $0.columnId != done }
    }

    static func groupTasksByUrgency(_ cards: [KanbanCard], today: String, limit: Int = 6) -> TaskSummary {
        let weekEnd = BardoDates.addDays(today, 7)
        let sorted = cards.sorted {
            let a = $0.dueDate ?? "9999", b = $1.dueDate ?? "9999"
            return a != b ? a < b : ($0.number ?? 0) < ($1.number ?? 0)
        }
        var buckets: [TaskGroup.Kind: [KanbanCard]] = [:]
        for card in sorted {
            let kind: TaskGroup.Kind
            if let due = card.dueDate, !due.isEmpty {
                kind = due < today ? .overdue : due == today ? .today : due <= weekEnd ? .week : .later
            } else {
                kind = .undated
            }
            buckets[kind, default: []].append(card)
        }
        var left = limit
        var shown: [TaskGroup] = []
        for kind in [TaskGroup.Kind.overdue, .today, .week, .later, .undated] {
            let group = buckets[kind] ?? []
            guard left > 0, !group.isEmpty else { continue }
            shown.append(TaskGroup(kind: kind, cards: Array(group.prefix(left)), total: group.count))
            left -= min(left, group.count)
        }
        return TaskSummary(
            groups: shown,
            total: cards.count,
            overdue: buckets[.overdue]?.count ?? 0,
            dueToday: buckets[.today]?.count ?? 0
        )
    }

    // MARK: Reuniones

    /// Instante de inicio: scheduledAt si existe; si no, fecha y hora en su zona
    /// (o, sin zona, en `fallbackZone`: la del espacio o la del dispositivo).
    static func start(of meeting: Meeting, fallbackZone: TimeZone = .current) -> Date? {
        if let scheduled = BardoDates.parseISO(meeting.scheduledAt) { return scheduled }
        guard let date = meeting.date, let time = meeting.startTime else { return nil }
        let day = date.split(separator: "-").compactMap { Int($0) }
        let clock = time.split(separator: ":").compactMap { Int($0) }
        guard day.count == 3, clock.count == 2 else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = meeting.timeZone.flatMap(TimeZone.init(identifier:)) ?? fallbackZone
        return calendar.date(from: DateComponents(year: day[0], month: day[1], day: day[2], hour: clock[0], minute: clock[1]))
    }

    static func end(of meeting: Meeting, start: Date?) -> Date? {
        guard let start else { return nil }
        let minutes = (meeting.targetDuration ?? 0) > 0 ? meeting.targetDuration! : defaultMeetingMinutes
        return start.addingTimeInterval(minutes * 60)
    }

    /// La que está en curso o, si no, la próxima que empieza dentro de una semana
    /// (o que debía empezar y aún está en su horario).
    static func focusMeeting(_ meetings: [Meeting], now: Date) -> Meeting? {
        var nearest: Meeting?
        var nearestStart = Date.distantFuture
        for meeting in meetings {
            if meeting.isLive { return meeting }
            if meeting.isClosed { continue }
            guard let start = start(of: meeting) else { continue }
            if start < nearestStart, start.timeIntervalSince(now) <= focusWindow,
               let end = end(of: meeting, start: start), end > now {
                nearest = meeting
                nearestStart = start
            }
        }
        return nearest
    }

    /// Próximas (por fecha) y, si no alcanzan, las últimas que terminaron.
    static func meetingList(_ meetings: [Meeting], now: Date, excluding: String?, limit: Int = 3) -> (upcoming: [Meeting], past: [Meeting]) {
        var upcoming: [(Meeting, Date)] = []
        var past: [(Meeting, Date)] = []
        for meeting in meetings where meeting.id != excluding && meeting.status != "archived" {
            let start = start(of: meeting)
            if !meeting.isClosed, (end(of: meeting, start: start) ?? .distantFuture) > now {
                upcoming.append((meeting, start ?? .distantFuture))
            } else {
                past.append((meeting, start ?? .distantPast))
            }
        }
        upcoming.sort { $0.1 < $1.1 }
        past.sort { $0.1 > $1.1 }
        let remaining = max(0, limit - upcoming.count)
        return (upcoming.prefix(limit).map(\.0), past.prefix(remaining).map(\.0))
    }

    /// «En curso · 22:30 Santiago», «Ahora, 15:00», «En 25 min · 22:30 Santiago»,
    /// «Hoy, 15:00», «Mañana, 10:00», «Ayer, 09:00» o «jue, 30 oct, 10:00». Port
    /// de meetingWhen (home-model.js): el día y la hora se dicen en la zona de la
    /// reunión, así todos ven lo mismo. `viewerZone` es la del dispositivo y
    /// `spaceZone` la del espacio, para las conversiones de `meetingTimeLabel`.
    static func meetingWhen(_ meeting: Meeting, now: Date, viewerZone: TimeZone = .current, spaceZone: TimeZone? = nil) -> String {
        let confirmed = meeting.scheduledAt != nil && MeetingTime.zone(meeting.timeZone) != nil
        let label = MeetingTime.label(meeting, viewerZone: viewerZone, spaceZone: spaceZone)
        if meeting.isLive { return confirmed ? "En curso · \(label)" : "En curso" }
        let meetingZone = MeetingTime.zone(meeting.timeZone) ?? spaceZone ?? viewerZone
        guard let start = start(of: meeting, fallbackZone: meetingZone) else {
            return meeting.date.map { "\($0) · \(label)" } ?? "Sin fecha"
        }
        // Con zona confirmada, la etiqueta de la reunión; si no, la hora en su zona.
        let clock = confirmed ? label : BardoDates.clock(start, timeZone: meetingZone)
        let diff = start.timeIntervalSince(now)
        if !meeting.isClosed, diff <= 0, let end = end(of: meeting, start: start), end > now {
            return clock.isEmpty ? "Ahora" : "Ahora, \(clock)"
        }
        if !meeting.isClosed, diff > 0, diff < 3600 {
            let minutes = "En \(max(1, Int((diff / 60).rounded()))) min"
            return confirmed ? "\(minutes) · \(clock)" : minutes
        }
        func withClock(_ text: String) -> String { clock.isEmpty ? text : "\(text), \(clock)" }
        let today = BardoDates.dayISO(now, in: meetingZone)
        let day = meeting.date ?? BardoDates.dayISO(start, in: meetingZone)
        if day == today { return withClock("Hoy") }
        if day == BardoDates.addDays(today, 1) { return withClock("Mañana") }
        if day == BardoDates.addDays(today, -1) { return withClock("Ayer") }
        return withClock(MeetingTime.shortWeekday(start, timeZone: meetingZone))
    }

    /// Compatibilidad: `calendar.timeZone` es la zona del espacio. La hora sale
    /// en la zona de la reunión, con la conversión si el espacio usa otra.
    static func meetingWhen(_ meeting: Meeting, now: Date, calendar: Calendar) -> String {
        meetingWhen(meeting, now: now, viewerZone: .current, spaceZone: calendar.timeZone)
    }

    // MARK: Documentos

    static func recentDocuments(_ docs: [BardoDocument], limit: Int = 5) -> [BardoDocument] {
        docs.filter { $0.archived != true }
            .sorted { ($0.updatedDate ?? .distantPast) > ($1.updatedDate ?? .distantPast) }
            .prefix(limit)
            .map { $0 }
    }

    // MARK: Textos de Inicio (Home.jsx)

    /// Vacío de «Tus tareas»: lo tuyo, lo hecho o nada todavía.
    static func emptyTasksMessage(totalCount: Int, openCount: Int) -> String {
        if openCount > 0 {
            return "No tienes tareas asignadas. Hay \(openCount == 1 ? "1 tarea abierta" : "\(openCount) tareas abiertas") en el canal."
        }
        if totalCount > 0 { return "Todas las tareas están hechas." }
        return "Todavía no hay tareas. Crea la primera aquí o con /tarea en Discord."
    }

    /// Error de «Tus tareas». Con datos ya cargados, se avisa que es la última copia.
    static func tasksErrorMessage(_ error: BardoError, hasData: Bool) -> String {
        if error == .sessionEnded || error.status == 401 { return "Tu sesión venció. Vuelve a entrar para ver tus tareas." }
        if error.status == 403 { return "Ya no tienes acceso a las tareas de este canal." }
        if hasData { return "No pudimos actualizar las tareas. Estás viendo la última copia de este dispositivo." }
        return "No pudimos cargar las tareas. Revisa tu conexión e inténtalo de nuevo."
    }

    /// «Ver las 9 en Tareas» si hay más de las que se ven; si no, «Abrir Tareas».
    static func tasksLinkTitle(total: Int, shown: Int) -> String {
        total > shown ? "Ver las \(total) en Tareas" : "Abrir Tareas"
    }

    /// «No pudimos cargar Documentos ni Reuniones ni los datos del canal. …»
    static func failedSectionsMessage(docs: Bool, meetings: Bool, context: Bool) -> String? {
        let names = [docs ? "Documentos" : nil, meetings ? "Reuniones" : nil, context ? "los datos del canal" : nil].compactMap { $0 }
        guard !names.isEmpty else { return nil }
        return "No pudimos cargar \(names.joined(separator: " ni ")). Lo que ves puede estar incompleto."
    }

    /// «Personal (3)» o «Personal».
    static func personalLinkTitle(_ documents: [BardoDocument]) -> String {
        let count = documents.filter(\.isPersonal).count
        return count > 0 ? "Personal (\(count))" : "Personal"
    }

    /// De dónde viene el espacio, bajo la fecha: «#diseño en Estudio Norte».
    static func placeLabel(channelName: String?, guildName: String?) -> String {
        if let channelName, !channelName.isEmpty { return "#\(channelName) en \(guildName ?? "Discord")" }
        if let guildName, !guildName.isEmpty { return "Un canal de \(guildName)" }
        return "Este canal de Discord"
    }

    // MARK: Canales con contenido

    /// «2 documentos · 1 reunión · 3 tareas».
    static func contentCounts(_ content: ChannelContent) -> String {
        func count(_ n: Int, _ one: String, _ many: String) -> String? { n > 0 ? "\(n) \(n == 1 ? one : many)" : nil }
        return [count(content.documents, "documento", "documentos"),
                count(content.meetings, "reunión", "reuniones"),
                count(content.tasks, "tarea", "tareas")]
            .compactMap { $0 }
            .joined(separator: " · ")
    }
}

// Inicio usa el motor de horas de Reuniones (MeetingTime) con fechas y zonas de Foundation.
extension MeetingTime {
    /// Etiqueta de hora de la reunión, con la conversión a la zona de quien mira.
    static func label(_ meeting: Meeting, viewerZone: TimeZone, spaceZone: TimeZone?) -> String {
        timeLabel(meeting, viewerZone: viewerZone.identifier, spaceZone: spaceZone?.identifier)
    }

    /// «jue, 30 oct» en la zona indicada.
    static func shortWeekday(_ date: Date, timeZone: TimeZone) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "es_CL")
        formatter.timeZone = timeZone
        formatter.dateFormat = "EEE, d MMM"
        return formatter.string(from: date).replacingOccurrences(of: ".", with: "")
    }
}

#if DEBUG || BARDO_DEMO
import Foundation

// MARK: Semillas de la demo

extension DemoStore {
    /// Lo que trae un canal al abrir la demo. `DemoStore` lo reparte en el
    /// estado de cada módulo (DemoDocsState, DemoPlannerState, DemoKanbanState).
    struct ChannelData {
        var documents: [BardoDocument] = []
        var meetings: [Meeting] = []
        var live: [String: MeetingLiveState] = [:]
        var board: KanbanBoard
        var cards: [KanbanCard] = []
    }
}

// MARK: Ayudas para armar el contenido

/// Los 8 colores del tablero (kanban-shared.js).
enum DemoPalette {
    static let gray = "#949BA4"
    static let blue = "#5865F2"
    static let green = "#57F287"
    static let yellow = "#FEE75C"
    static let orange = "#E67E22"
    static let red = "#ED4245"
    static let purple = "#9B59B6"
    static let pink = "#EB459E"
}

extension DemoStore {
    static let members: [String: String] = [
        "demo-user": "Camila Rojas",
        "u-tomas": "Tomás Herrera",
        "u-valentina": "Valentina Soto",
        "u-matias": "Matías Fuentes",
        "u-diego": "Diego Muñoz",
        "u-javiera": "Javiera Pérez",
        "u-ignacia": "Ignacia Contreras",
        "u-rodrigo": "Rodrigo Saavedra",
        "u-fernanda": "Fernanda Lagos",
    ]

    static func memberName(_ id: String) -> String? { members[id] }

    static func iso(_ date: Date) -> String { date.formatted(.iso8601) }

    static func ms(_ date: Date) -> Double { date.timeIntervalSince1970 * 1000 }

    /// Tablero con las columnas por defecto de la web.
    static func board(
        columns: [(String, String, Bool)] = [("todo", "Por hacer", false), ("doing", "En curso", false), ("done", "Hecho", true)],
        tags: [KanbanTag] = [],
        projects: [KanbanProject] = []
    ) -> KanbanBoard {
        let built: [KanbanColumn] = columns.enumerated().map { item in
            KanbanColumn(id: item.element.0, name: item.element.1, isDone: item.element.2, position: item.offset)
        }
        return KanbanBoard(columns: built, tags: tags, projects: projects)
    }

    var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        return calendar
    }

    /// Instante relativo a ahora, en ISO.
    func ago(days: Double = 0, hours: Double = 0, minutes: Double = 0) -> String {
        Self.iso(now.addingTimeInterval(-(days * 86_400 + hours * 3_600 + minutes * 60)))
    }

    /// Día «YYYY-MM-DD» a `offset` días de hoy, en la zona de Santiago.
    func dueDay(_ offset: Int) -> String {
        BardoDates.addDays(BardoDates.dayISO(now, in: timeZone), offset)
    }

    /// Hora civil en Santiago, a `dayOffset` días de hoy.
    func at(_ dayOffset: Int, _ hour: Int, _ minute: Int = 0) -> Date {
        let calendar = self.calendar
        let today = calendar.startOfDay(for: now)
        let day = calendar.date(byAdding: .day, value: dayOffset, to: today) ?? today
        return calendar.date(bySettingHour: hour, minute: minute, second: 0, of: day) ?? day
    }

    /// Ahora, redondeado al minuto.
    var minuteNow: Date {
        Date(timeIntervalSince1970: (now.timeIntervalSince1970 / 60).rounded(.down) * 60)
    }

    func person(_ id: String) -> KanbanCard.Assignee {
        KanbanCard.Assignee(id: id, name: Self.members[id])
    }

    // MARK: Documentos

    func doc(
        _ id: String,
        _ title: String,
        space: String = "channel",
        role: String = "channel",
        link: String? = nil,
        about: String,
        by author: String,
        editedBy editor: String? = nil,
        createdDaysAgo: Double,
        updatedHoursAgo: Double,
        archived: Bool = false,
        source: String? = "Creado en Bardo",
        markdown: String
    ) -> BardoDocument {
        var document = BardoDocument(
            id: id,
            space: space,
            role: role,
            linkAccess: link,
            title: title,
            updatedAt: ago(hours: updatedHoursAgo),
            createdAt: ago(days: createdDaysAgo),
            archived: archived
        )
        document.description = about
        document.markdown = markdown
        document.createdByName = author
        document.updatedByName = editor ?? author
        document.sourceName = source
        return document
    }

    // MARK: Reuniones

    func meeting(
        _ id: String,
        _ title: String,
        start: Date,
        minutes: Double,
        status: String,
        host: String,
        goal: String,
        mentions: String,
        blocks: [MeetingBlock]
    ) -> Meeting {
        let parts = calendar.dateComponents([.hour, .minute], from: start)
        var item = Meeting(
            id: id,
            title: title,
            date: BardoDates.dayISO(start, in: timeZone),
            startTime: String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0),
            timeZone: timeZone.identifier,
            scheduledAt: Self.iso(start),
            targetDuration: minutes,
            status: status
        )
        item.hostName = host
        item.description = goal
        item.mentions = mentions
        item.blocks = blocks
        return item
    }

    func block(
        _ id: String,
        _ title: String,
        _ minutes: Int,
        leader: String? = nil,
        participants: String? = nil,
        intro: String? = nil,
        points: [MeetingPoint] = [],
        decisions: [MeetingDecision] = []
    ) -> MeetingBlock {
        MeetingBlock(
            id: id,
            type: "block",
            isBreak: false,
            title: title,
            durationMinutes: minutes,
            leader: leader,
            participants: participants,
            introDesc: intro,
            subpoints: points,
            decisions: decisions
        )
    }

    func breakBlock(_ id: String, _ minutes: Int) -> MeetingBlock {
        MeetingBlock(id: id, type: "break", isBreak: true, title: "Descanso", durationMinutes: minutes)
    }

    func point(_ id: String, _ title: String, _ presenter: String, _ status: String = "pending", about: String? = nil) -> MeetingPoint {
        MeetingPoint(id: id, title: title, presenter: presenter, description: about, status: status)
    }

    func decision(_ id: String, _ content: String, owner: String?, ownerId: String?, block: String, point: String?, triage: String? = nil) -> MeetingDecision {
        MeetingDecision(id: id, content: content, owner: owner, ownerId: ownerId, blockId: block, pointId: point, triage: triage)
    }

    func recording(_ id: String, _ name: String, seconds: Double, sources: String = "Micrófono", block: String?, point: String? = nil) -> MeetingRecording {
        MeetingRecording(id: id, name: name, durationMs: seconds * 1000, sourcesLabel: sources, pointTitle: point, blockTitle: block)
    }

    /// Estado de una reunión que ya terminó: temas tratados o saltados y sus acuerdos.
    func finished(_ item: Meeting, recordings: [MeetingRecording] = [], endedEarlyMinutes: Double = 4) -> MeetingLiveState {
        let start = HomeLogic.start(of: item) ?? now
        let minutes = item.targetDuration ?? 60
        var statuses: [String: String] = [:]
        for block in item.blocks ?? [] {
            for point in block.subpoints ?? [] {
                statuses[point.id] = point.status == "skipped" ? "skipped" : "done"
            }
        }
        return MeetingLiveState(
            status: "completed",
            sessionStartedAt: Self.ms(start.addingTimeInterval(60)),
            sessionEndedAt: Self.ms(start.addingTimeInterval((minutes - endedEarlyMinutes) * 60)),
            liveActiveBlockId: nil,
            liveActivePointId: nil,
            pointStatuses: statuses,
            decisions: (item.blocks ?? []).flatMap { $0.decisions ?? [] },
            recordings: recordings
        )
    }

    // MARK: Tareas

    func card(
        _ number: Int,
        _ column: String,
        _ title: String,
        to assignee: String? = nil,
        due: Int? = nil,
        priority: String = "normal",
        tags: [String] = [],
        project: String? = nil,
        subtasks: [(String, Bool)] = [],
        about: String? = nil,
        docs: [String]? = nil,
        thread: String? = nil,
        createdDaysAgo: Double = 12,
        completedDaysAgo: Double? = nil,
        archivedDaysAgo: Double? = nil
    ) -> KanbanCard {
        var item = KanbanCard(
            id: "k-\(number)",
            number: number,
            columnId: column,
            title: title,
            assignee: assignee.map { person($0) },
            dueDate: due.map { dueDay($0) },
            archivedAt: archivedDaysAgo.map { ago(days: $0) }
        )
        item.description = about
        item.priority = priority
        item.tagIds = tags
        item.subtasks = subtasks.enumerated().map { entry in
            KanbanSubtask(id: "st-\(number)-\(entry.offset + 1)", text: entry.element.0, done: entry.element.1)
        }
        item.projectId = project
        item.docIds = docs
        item.threadId = thread
        item.rank = String(format: "r%04d", number)
        item.version = 1
        item.createdAt = ago(days: createdDaysAgo)
        item.completedAt = completedDaysAgo.map { ago(days: $0) }
        return item
    }
}
#endif

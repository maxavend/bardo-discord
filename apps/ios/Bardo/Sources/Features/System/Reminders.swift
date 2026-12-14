import Observation
import SwiftUI
import UserNotifications

/// Recordatorios locales en este iPhone. Bardo avisa por Discord (menciones y
/// mensajes directos, src/discord-bot.js); no hay push del servidor. Estos
/// recordatorios salen de lo que la app ya cargó: tareas tuyas que vencen y
/// reuniones que empiezan. Son opcionales y se activan aquí, no al abrir la app.
struct ReminderPreferences: Codable, Hashable, Sendable {
    /// Interruptor general «Recordatorios en este iPhone» (apagado por defecto).
    var enabled = false
    /// «Tu tarea «…» vence hoy», a las `taskHour` del día en la zona del espacio.
    var tasks = true
    /// ««Reunión» empieza en 10 min».
    var meetings = true
    var meetingLeadMinutes = 10
    var taskHour = 9

    static let storageKey = "bardo.ios.reminders.v1"

    static func load(_ defaults: UserDefaults = .standard) -> ReminderPreferences {
        guard let data = defaults.data(forKey: storageKey),
              let saved = try? JSONDecoder().decode(ReminderPreferences.self, from: data) else { return ReminderPreferences() }
        return saved
    }

    func save(_ defaults: UserDefaults = .standard) {
        if let data = try? JSONEncoder().encode(self) { defaults.set(data, forKey: Self.storageKey) }
    }
}

/// Un recordatorio listo para programar.
struct PlannedReminder: Equatable, Sendable {
    enum Kind: String, Sendable { case task, meeting }
    let kind: Kind
    let itemID: String
    let title: String
    let body: String
    let fireDate: Date
    let url: URL

    /// «bardo.reminder.<canal>.task.<id>»: así se reemplazan por canal.
    func identifier(channelID: String) -> String {
        "\(ReminderPlanner.identifierPrefix(channelID: channelID))\(kind.rawValue).\(itemID)"
    }
}

enum ReminderPlanner {
    /// iOS guarda hasta 64 pendientes; cada canal usa como mucho 20.
    static let perChannelLimit = 20

    static func identifierPrefix(channelID: String) -> String { "bardo.reminder.\(channelID)." }

    /// Qué avisar en un canal, de lo más próximo a lo más lejano.
    static func plan(
        channel: ChannelRef,
        channelName: String,
        guildName: String,
        cards: [KanbanCard],
        doneColumnID: String?,
        meetings: [Meeting],
        userID: String?,
        timeZone: TimeZone,
        now: Date,
        preferences: ReminderPreferences,
        scheme: String = BardoConfig.appURLScheme
    ) -> [PlannedReminder] {
        guard preferences.enabled else { return [] }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let place = "#\(channelName) · \(guildName)"
        var planned: [PlannedReminder] = []

        if preferences.tasks, let userID {
            let today = BardoDates.dayISO(now, in: timeZone)
            for card in cards where card.archivedAt == nil && card.columnId != doneColumnID && card.assignee?.id == userID {
                guard let due = card.dueDate, due >= today, let fire = time(on: due, hour: preferences.taskHour, calendar: calendar), fire > now else { continue }
                planned.append(PlannedReminder(
                    kind: .task,
                    itemID: card.id,
                    title: "Tu tarea «\(BardoLinks.shortTitle(card.displayTitle))» vence hoy",
                    body: place,
                    fireDate: fire,
                    url: BardoLinks.appURL(guildID: channel.guildId, channelID: channel.channelId, target: .task(card.id), scheme: scheme)
                ))
            }
        }

        if preferences.meetings {
            let lead = TimeInterval(max(0, preferences.meetingLeadMinutes) * 60)
            for meeting in meetings where !meeting.isClosed && !meeting.isLive {
                guard let start = HomeLogic.start(of: meeting) else { continue }
                let fire = start.addingTimeInterval(-lead)
                guard fire > now else { continue }
                let minutes = preferences.meetingLeadMinutes
                planned.append(PlannedReminder(
                    kind: .meeting,
                    itemID: meeting.id,
                    title: minutes > 0
                        ? "«\(BardoLinks.shortTitle(meeting.displayTitle))» empieza en \(minutes) min"
                        : "«\(BardoLinks.shortTitle(meeting.displayTitle))» empieza ahora",
                    body: place,
                    fireDate: fire,
                    url: BardoLinks.appURL(guildID: channel.guildId, channelID: channel.channelId, target: .meeting(meeting.id), scheme: scheme)
                ))
            }
        }

        return Array(planned.sorted { $0.fireDate < $1.fireDate }.prefix(perChannelLimit))
    }

    /// «YYYY-MM-DD» a la hora indicada en la zona del calendario.
    static func time(on day: String, hour: Int, calendar: Calendar) -> Date? {
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: hour, minute: 0))
    }
}

/// Programa y borra los recordatorios en el centro de notificaciones.
@Observable
final class ReminderScheduler {
    static let shared = ReminderScheduler()
    static let category = "bardo.reminder"
    static let openAction = "bardo.reminder.open"

    var preferences = ReminderPreferences.load() {
        didSet { preferences.save() }
    }
    private(set) var authorization: UNAuthorizationStatus = .notDetermined

    private var center: UNUserNotificationCenter { .current() }

    private init() {}

    /// Registra la categoría con «Abrir».
    func registerCategories() {
        let open = UNNotificationAction(identifier: Self.openAction, title: "Abrir", options: [.foreground])
        let category = UNNotificationCategory(identifier: Self.category, actions: [open], intentIdentifiers: [])
        center.setNotificationCategories([category])
    }

    func refreshAuthorization() async {
        let status = await center.notificationSettings().authorizationStatus
        authorization = status
    }

    /// Pide permiso solo cuando la persona activa los recordatorios.
    func requestAuthorization() async -> Bool {
        let granted = (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) ?? false
        await refreshAuthorization()
        return granted
    }

    var canDeliver: Bool {
        authorization == .authorized || authorization == .provisional || authorization == .ephemeral
    }

    /// Reemplaza los recordatorios de un canal.
    func replace(_ reminders: [PlannedReminder], channelID: String) async {
        let prefix = ReminderPlanner.identifierPrefix(channelID: channelID)
        let pending = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix(prefix) }
        center.removePendingNotificationRequests(withIdentifiers: pending)
        guard preferences.enabled, canDeliver else { return }
        for reminder in reminders {
            let content = UNMutableNotificationContent()
            content.title = reminder.title
            content.body = reminder.body
            content.sound = .default
            content.categoryIdentifier = Self.category
            content.threadIdentifier = "bardo.\(channelID)"
            content.userInfo = ["url": reminder.url.absoluteString]
            content.interruptionLevel = reminder.kind == .meeting ? .timeSensitive : .active
            let components = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute, .second], from: reminder.fireDate)
            let trigger = UNCalendarNotificationTrigger(dateMatching: components, repeats: false)
            let request = UNNotificationRequest(identifier: reminder.identifier(channelID: channelID), content: content, trigger: trigger)
            try? await center.add(request)
        }
    }

    /// Al cerrar sesión o apagar los recordatorios.
    /// Con la API async: un cierre pasado a la versión con callback heredaría el
    /// MainActor y fallaría al ejecutarse en la cola del centro de notificaciones.
    func removeAll() {
        let center = center
        Task {
            let ids = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix("bardo.reminder.") }
            center.removePendingNotificationRequests(withIdentifiers: ids)
            // Solo los recordatorios: otros avisos de la app (de otros módulos) se quedan.
            let delivered = await center.deliveredNotifications().map(\.request.identifier).filter { $0.hasPrefix("bardo.reminder.") }
            center.removeDeliveredNotifications(withIdentifiers: delivered)
        }
    }
}

/// «Recordatorios»: interruptor del dispositivo y qué avisar.
struct RemindersSettingsView: View {
    @State private var scheduler = ReminderScheduler.shared
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        @Bindable var scheduler = scheduler
        Form {
            Section {
                Toggle("Recordatorios en este iPhone", isOn: enabled)
            } footer: {
                Text("Bardo te avisa por Discord. Aquí puedes sumar recordatorios en este iPhone con lo que ya ves en la app: tus tareas que vencen y las reuniones que empiezan. Solo se usan los canales que abres en Bardo.")
            }

            if scheduler.preferences.enabled {
                if scheduler.authorization == .denied {
                    Section {
                        Label("Las notificaciones de Bardo están desactivadas en Ajustes.", systemImage: "bell.slash")
                            .foregroundStyle(.orange)
                        Button("Abrir Ajustes") {
                            if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
                        }
                    }
                }
                Section("Qué avisar") {
                    Toggle("Tareas tuyas que vencen", isOn: $scheduler.preferences.tasks)
                    Toggle("Reuniones que empiezan", isOn: $scheduler.preferences.meetings)
                    if scheduler.preferences.meetings {
                        Picker("Aviso de reuniones", selection: $scheduler.preferences.meetingLeadMinutes) {
                            Text("Al empezar").tag(0)
                            Text("5 min antes").tag(5)
                            Text("10 min antes").tag(10)
                            Text("15 min antes").tag(15)
                            Text("30 min antes").tag(30)
                        }
                    }
                    if scheduler.preferences.tasks {
                        Picker("Hora del aviso de tareas", selection: $scheduler.preferences.taskHour) {
                            ForEach([7, 8, 9, 10, 12, 17], id: \.self) { hour in
                                Text(String(format: "%02d:00", hour)).tag(hour)
                            }
                        }
                    }
                }
            }
        }
        .navigationTitle("Recordatorios")
        .task { await scheduler.refreshAuthorization() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await scheduler.refreshAuthorization() } }
        }
        .onChange(of: scheduler.preferences) { _, preferences in
            if !preferences.enabled { scheduler.removeAll() }
        }
        .sensoryFeedback(.selection, trigger: scheduler.preferences.enabled)
    }

    private var enabled: Binding<Bool> {
        Binding(
            get: { scheduler.preferences.enabled },
            set: { on in
                scheduler.preferences.enabled = on
                guard on else { return }
                Task {
                    if scheduler.authorization == .notDetermined {
                        _ = await scheduler.requestAuthorization()
                    }
                }
            }
        )
    }
}

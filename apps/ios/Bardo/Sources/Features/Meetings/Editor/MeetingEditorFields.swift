import SwiftUI

/// Fecha «YYYY-MM-DD» y hora «HH:MM» de pared como `Date` en UTC, para usar
/// los selectores del sistema sin que la zona del dispositivo mueva el día
/// ni la hora. La zona real de la reunión se resuelve aparte (MeetingTime).
enum MeetingCivilDate {
    static let utc: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }()

    static func date(day: String?, time: String?) -> Date {
        let parts = (day ?? "").split(separator: "-").compactMap { Int($0) }
        let clock = (time ?? "10:00").split(separator: ":").compactMap { Int($0) }
        var components = DateComponents()
        if parts.count == 3 {
            components.year = parts[0]; components.month = parts[1]; components.day = parts[2]
        } else {
            let today = utc.dateComponents([.year, .month, .day], from: .now)
            components.year = today.year; components.month = today.month; components.day = today.day
        }
        components.hour = clock.first ?? 10
        components.minute = clock.count > 1 ? clock[1] : 0
        return utc.date(from: components) ?? .now
    }

    static func day(_ date: Date) -> String {
        let parts = utc.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 2026, parts.month ?? 1, parts.day ?? 1)
    }

    static func time(_ date: Date) -> String {
        let parts = utc.dateComponents([.hour, .minute], from: date)
        return String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
    }
}

// MARK: Zona horaria

/// Selector de zona horaria (TimeZonePicker.jsx): «Sugeridas» arriba, luego
/// «Todas», con búsqueda por ciudad o identificador.
struct MeetingTimeZonePicker: View {
    let selection: String?
    /// Instante para calcular el desfase (GMT-3 en invierno, GMT-4 en verano…).
    let instant: Double
    let onSelect: (String) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    static let suggestedZones = [
        "America/Santiago", "America/Buenos_Aires", "America/Argentina/Buenos_Aires", "America/Lima",
        "America/Bogota", "America/Mexico_City", "America/Caracas", "America/Montevideo",
        "America/Sao_Paulo", "America/New_York", "Europe/Madrid", "UTC",
    ]

    private var suggested: [String] {
        var seen = Set<String>()
        return ([selection, TimeZone.current.identifier].compactMap { $0 } + Self.suggestedZones)
            .compactMap { MeetingTime.canonicalZone($0) ?? (MeetingTime.zone($0) != nil ? $0 : nil) }
            .filter { seen.insert($0).inserted }
    }

    private var all: [String] {
        let known = Set(suggested)
        return TimeZone.knownTimeZoneIdentifiers.filter { !known.contains($0) }.sorted()
    }

    private func matches(_ zone: String) -> Bool {
        let needle = query.trimmingCharacters(in: .whitespaces)
        guard !needle.isEmpty else { return true }
        let haystack = "\(zone) \(MeetingTime.describe(zone, at: instant))".replacingOccurrences(of: "_", with: " ")
        return haystack.range(of: needle, options: [.caseInsensitive, .diacriticInsensitive]) != nil
    }

    var body: some View {
        let suggestedRows = suggested.filter(matches)
        let allRows = all.filter(matches)
        List {
            if !suggestedRows.isEmpty {
                Section("Sugeridas") { ForEach(suggestedRows, id: \.self, content: row) }
            }
            if !allRows.isEmpty {
                Section("Todas") { ForEach(allRows, id: \.self, content: row) }
            }
        }
        .overlay {
            if suggestedRows.isEmpty && allRows.isEmpty {
                ContentUnavailableView("No encontramos esa zona horaria.", systemImage: "globe")
            }
        }
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Buscar ciudad o zona")
        .navigationTitle("Zona de la reunión")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func row(_ zone: String) -> some View {
        Button {
            onSelect(zone)
            dismiss()
        } label: {
            HStack {
                Text(MeetingTime.describe(zone, at: instant))
                    .foregroundStyle(.primary)
                Spacer()
                if zone == selection {
                    Image(systemName: "checkmark")
                        .foregroundStyle(.tint)
                        .accessibilityHidden(true)
                }
            }
        }
        .accessibilityAddTraits(zone == selection ? .isSelected : [])
    }
}

// MARK: Duración

/// Duración de un bloque o descanso: atajos y «Otra…» (1 a 480 min).
struct MeetingDurationMenu: View {
    let minutes: Int
    let isBreak: Bool
    let onChange: (Int) -> Void

    @State private var askingCustom = false
    @State private var customText = ""
    @State private var invalid = false

    private var options: [Int] {
        let presets = isBreak ? TimeEngine.breakDurationPresets : TimeEngine.blockDurationPresets
        return presets.contains(minutes) || minutes <= 0 ? presets : (presets + [minutes]).sorted()
    }

    var body: some View {
        Menu {
            Picker("Duración", selection: Binding(get: { minutes }, set: { onChange($0) })) {
                ForEach(options, id: \.self) { value in
                    Text(PlannerCopy.formatMeetingDuration(Double(value))).tag(value)
                }
            }
            Button("Otra…") {
                customText = minutes > 0 ? "\(minutes)" : ""
                askingCustom = true
            }
        } label: {
            LabeledContent("Duración") {
                Text(PlannerCopy.formatMeetingDuration(Double(minutes)))
                    .monospacedDigit()
            }
        }
        .alert(isBreak ? "Duración del descanso" : "Duración del bloque", isPresented: $askingCustom) {
            TextField("Minutos", text: $customText)
                .keyboardType(.numberPad)
            Button("Cancelar", role: .cancel) {}
            Button("Usar") {
                if let value = TimeEngine.parseCustomDurationMinutes(customText) {
                    onChange(value)
                } else {
                    invalid = true
                }
            }
        } message: {
            Text("Usa entre 1 y \(TimeEngine.customDurationMaxMinutes) min")
        }
        .alert("Duración no válida", isPresented: $invalid) {
            Button("Aceptar", role: .cancel) {}
        } message: {
            Text("Usa entre 1 y \(TimeEngine.customDurationMaxMinutes) min")
        }
    }
}

// MARK: Personas

/// Campo de personas: se puede escribir (como en la web) o elegir del canal
/// con el selector compartido.
struct MeetingPeopleField: View {
    enum Style { case names, mentions }

    let label: String
    let pickerTitle: String
    let prompt: String
    let style: Style
    var allowsMultiple = true
    @Binding var text: String

    @State private var picking = false
    @State private var picked: [DiscordMember] = []

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            TextField(label, text: $text, prompt: Text(prompt), axis: .vertical)
                .textInputAutocapitalization(.words)
                .autocorrectionDisabled()
            Button {
                picked = []
                picking = true
            } label: {
                Image(systemName: "person.crop.circle.badge.plus")
            }
            .buttonStyle(.borderless)
            .accessibilityLabel(pickerTitle)
        }
        .sheet(isPresented: $picking, onDismiss: apply) {
            NavigationStack {
                PeoplePicker(title: pickerTitle, allowsMultiple: allowsMultiple, selection: $picked)
                    .navigationTitle(pickerTitle)
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .confirmationAction) {
                            Button("Listo") { picking = false }
                        }
                    }
            }
            .presentationDetents([.medium, .large])
        }
    }

    /// Suma lo elegido a lo escrito, sin repetir.
    private func apply() {
        let names = picked.map(\.displayName)
        guard !names.isEmpty else { return }
        switch style {
        case .names:
            if !allowsMultiple {
                text = names[0]
                return
            }
            var current = PlannerPeople.split(text)
            for name in names where !current.contains(name) { current.append(name) }
            text = PlannerPeople.join(current)
        case .mentions:
            // Como PlannerMemberPicker: la etiqueta de Discord («@Camila Carreño»).
            var tags = PlannerPeople.mentions(text)
            let picks = picked.map { member in
                plannerNonEmpty(member.tag).map { $0.hasPrefix("@") ? $0 : "@\($0)" } ?? "@\(member.displayName)"
            }
            for tag in picks where !tags.contains(where: { $0.caseInsensitiveCompare(tag) == .orderedSame }) { tags.append(tag) }
            text = PlannerPeople.joinMentions(tags)
        }
        picked = []
    }
}

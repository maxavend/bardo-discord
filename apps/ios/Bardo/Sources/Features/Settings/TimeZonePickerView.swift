import SwiftUI

/// Zonas horarias como las muestra la web (settings-client.js y TimeZonePicker.jsx):
/// «Santiago · GMT-3», la región en español, primero las sugeridas.
enum TimeZoneCatalog {
    /// Zonas que más se usan, para mostrarlas primero (SUGGESTED_TIME_ZONES).
    static let suggested = [
        "America/Santiago", "America/Buenos_Aires", "America/Argentina/Buenos_Aires", "America/Lima", "America/Bogota",
        "America/Mexico_City", "America/Caracas", "America/Montevideo", "America/Sao_Paulo",
        "America/New_York", "Europe/Madrid", "UTC",
    ]

    private static let regions = [
        "America": "América", "Europe": "Europa", "Asia": "Asia", "Africa": "África", "Australia": "Oceanía",
        "Pacific": "Pacífico", "Atlantic": "Atlántico", "Indian": "Índico", "Antarctica": "Antártida", "Arctic": "Ártico",
    ]

    /// Todas las zonas del sistema, con UTC primero (listTimeZones).
    static let all: [String] = {
        var seen = Set<String>()
        return (["UTC"] + TimeZone.knownTimeZoneIdentifiers).filter { seen.insert($0).inserted }
    }()

    static func isKnown(_ identifier: String) -> Bool {
        identifier == "UTC" || TimeZone(identifier: identifier) != nil
    }

    /// «Buenos Aires» para «America/Argentina/Buenos_Aires».
    static func city(_ identifier: String) -> String {
        (identifier.split(separator: "/").last.map(String.init) ?? identifier).replacingOccurrences(of: "_", with: " ")
    }

    /// «América», «Europa»… o vacío.
    static func region(_ identifier: String) -> String {
        regions[String(identifier.split(separator: "/").first ?? "")] ?? ""
    }

    /// «GMT-3», «GMT+5:30» o «GMT», como `timeZoneName: 'shortOffset'` en es-CL.
    static func gmtOffset(seconds: Int) -> String {
        guard seconds != 0 else { return "GMT" }
        let sign = seconds < 0 ? "-" : "+"
        let total = abs(seconds) / 60
        let hours = total / 60, minutes = total % 60
        return minutes == 0 ? "GMT\(sign)\(hours)" : String(format: "GMT%@%d:%02d", sign, hours, minutes)
    }

    /// «Santiago · GMT-3» (describeTimeZone). Sin zona válida, solo la ciudad.
    static func describe(_ identifier: String, at date: Date = .now) -> String {
        let name = city(identifier)
        guard let zone = TimeZone(identifier: identifier) else { return name }
        return "\(name) · \(gmtOffset(seconds: zone.secondsFromGMT(for: date)))"
    }

    /// Sugeridas: la elegida, la del dispositivo y las comunes, sin repetir y
    /// solo si existen en este sistema.
    static func suggestions(current: String?, device: String = TimeZone.current.identifier, among zones: [String] = all) -> [String] {
        let available = Set(zones)
        var seen = Set<String>()
        return ([current, device].compactMap { $0 } + suggested)
            .filter { available.contains($0) && seen.insert($0).inserted }
    }

    /// Búsqueda por zona, ciudad y región, sin tildes ni mayúsculas. Cada
    /// palabra escrita tiene que aparecer.
    static func matches(_ identifier: String, query: String, at date: Date = .now) -> Bool {
        let words = query.split(whereSeparator: \.isWhitespace)
        guard !words.isEmpty else { return true }
        let haystack = "\(identifier) \(describe(identifier, at: date)) \(region(identifier))".replacingOccurrences(of: "_", with: " ")
        return words.allSatisfy { haystack.range(of: $0, options: [.caseInsensitive, .diacriticInsensitive]) != nil }
    }
}

/// Lista para elegir una zona horaria, con búsqueda. `inheritLabel` agrega la
/// opción de heredar («Igual que el servidor (…)»), que elige nil.
struct TimeZonePickerView: View {
    let title: String
    let selection: String?
    var inheritLabel: String? = nil
    let onPick: (String?) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    private let now = Date.now

    var body: some View {
        let zones = TimeZoneCatalog.all
        let suggested = TimeZoneCatalog.suggestions(current: selection, among: zones)
        let rest = zones.filter { !suggested.contains($0) }
        let term = query.trimmingCharacters(in: .whitespaces)
        let shownSuggested = suggested.filter { TimeZoneCatalog.matches($0, query: term, at: now) }
        let shownRest = rest.filter { TimeZoneCatalog.matches($0, query: term, at: now) }
        let showsInherit = inheritLabel.map { term.isEmpty || $0.range(of: term, options: [.caseInsensitive, .diacriticInsensitive]) != nil } ?? false

        List {
            if showsInherit, let inheritLabel {
                Section {
                    row(label: inheritLabel, region: nil, selected: selection == nil) { pick(nil) }
                }
            }
            if !shownSuggested.isEmpty {
                Section("Sugeridas") {
                    ForEach(shownSuggested, id: \.self) { zone in zoneRow(zone) }
                }
            }
            if !shownRest.isEmpty {
                Section("Todas") {
                    ForEach(shownRest, id: \.self) { zone in zoneRow(zone) }
                }
            }
        }
        .overlay {
            if shownSuggested.isEmpty && shownRest.isEmpty && !showsInherit {
                ContentUnavailableView("No encontramos esa zona horaria.", systemImage: "globe", description: Text("Prueba con el nombre de una ciudad o región."))
            }
        }
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Buscar ciudad o región…")
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
    }

    private func zoneRow(_ zone: String) -> some View {
        row(label: TimeZoneCatalog.describe(zone, at: now), region: TimeZoneCatalog.region(zone), selected: zone == selection) {
            pick(zone)
        }
    }

    private func row(label: String, region: String?, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(label)
                        .foregroundStyle(.primary)
                    if let region, !region.isEmpty {
                        Text(region)
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }
                Spacer()
                if selected {
                    Image(systemName: "checkmark")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(.tint)
                        .accessibilityHidden(true)
                }
            }
            .contentShape(.rect)
        }
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func pick(_ zone: String?) {
        onPick(zone)
        dismiss()
    }
}

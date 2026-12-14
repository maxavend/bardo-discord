import Foundation

/// Textos derivados de un documento, con las mismas reglas que la web
/// (App.jsx: `changeActorName`, `formatChangeTime`; doc-space.js).
enum DocsFormat {
    /// «Creado en Bardo» o «Desde Discord» (production-bridge.js).
    static func origin(_ document: BardoDocument) -> String {
        document.sourceName?.isEmpty == false ? "Desde Discord" : "Creado en Bardo"
    }

    static func author(_ document: BardoDocument) -> String? {
        [document.updatedByName, document.createdByName]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .first { !$0.isEmpty }
    }

    static func description(_ document: BardoDocument) -> String? {
        let text = document.description?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return text.isEmpty ? nil : text
    }

    /// Primer dato de la fila (Library en App.jsx): «Archivado», «No pudimos
    /// leer este archivo», «Procesando archivo…», la nota del espacio personal
    /// o el origen.
    static func rowLead(_ document: BardoDocument, importFailed: Bool = false) -> String {
        if document.isArchived { return "Archivado" }
        if importFailed || document.importStatus == "failed" { return "No pudimos leer este archivo" }
        if document.importStatus == "pending" { return "Procesando archivo…" }
        return document.isPersonal ? document.spaceNote : origin(document)
    }

    /// Subtítulo de la fila: el primer dato, autor y tiempo relativo.
    static func rowMeta(_ document: BardoDocument, now: Date, timeZone: TimeZone, importFailed: Bool = false) -> String {
        [rowLead(document, importFailed: importFailed), author(document), document.updatedDate.map { relative($0, now: now, timeZone: timeZone) }]
            .compactMap { $0 }
            .joined(separator: " · ")
    }

    /// «Editado por Camila · hace 2 horas», o «Editado hace 2 horas» sin nombre.
    static func edited(_ document: BardoDocument, now: Date, timeZone: TimeZone) -> String? {
        let time = document.updatedDate.map { relative($0, now: now, timeZone: timeZone) }
        switch (author(document), time) {
        case let (name?, time?): return "Editado por \(name) · \(time)"
        case let (name?, nil): return "Editado por \(name)"
        case let (nil, time?): return "Editado \(time)"
        case (nil, nil): return nil
        }
    }

    /// Tiempo relativo de la web (formatChangeTime en App.jsx): «ahora»,
    /// «hace 5 min», «hace 1 hora», «hace 3 días» y, desde los 7 días,
    /// «a las 16:30 del 29/11/2026».
    static func relative(_ date: Date, now: Date = .now, timeZone: TimeZone) -> String {
        let minutes = Int(max(0, now.timeIntervalSince(date)) / 60)
        if minutes < 1 { return "ahora" }
        if minutes < 60 { return "hace \(minutes) min" }
        let hours = minutes / 60
        if hours < 24 { return hours == 1 ? "hace 1 hora" : "hace \(hours) horas" }
        let days = hours / 24
        if days < 7 { return days == 1 ? "hace 1 día" : "hace \(days) días" }

        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        let day = String(format: "%02d/%02d/%04d", parts.day ?? 0, parts.month ?? 0, parts.year ?? 0)
        return "a las \(BardoDates.clock(date, timeZone: timeZone)) del \(day)"
    }

    /// «#general», o «este canal» sin nombre (App.jsx, `channelLabel`).
    static func channelLabel(_ name: String?) -> String {
        let clean = name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return clean.isEmpty ? "este canal" : "#\(clean)"
    }

    // MARK: Búsqueda (docs-text.js)

    /// Minúsculas y sin tildes: «reunion» encuentra «Reunión» y la ñ se compara como n.
    static func normalized(_ value: String) -> String {
        value.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: BardoDates.locale)
            .split(whereSeparator: \.isWhitespace)
            .joined(separator: " ")
    }

    static func searchTerms(_ query: String) -> [String] {
        normalized(query).split(separator: " ").map(String.init)
    }

    /// Todos los términos en el título, la descripción o el cuerpo.
    static func matches(_ document: BardoDocument, terms: [String]) -> Bool {
        let haystack = normalized([document.displayTitle, document.description ?? "", document.markdown ?? ""].joined(separator: " "))
        return terms.allSatisfy { haystack.contains($0) }
    }

    static func sorted(_ documents: [BardoDocument]) -> [BardoDocument] {
        documents.sorted { ($0.updatedDate ?? .distantPast) > ($1.updatedDate ?? .distantPast) }
    }
}

/// Enlaces que abren un documento directo (web/web-session.js, `webChannelUrl`).
enum DocsLinks {
    /// `https://…/?guild=G&channel=C&document=<id>`: quien no tenga acceso
    /// llega a Inicio con «No tienes acceso a este documento».
    static func shareURL(documentID: String, guildID: String, channelID: String, origin: URL = BardoConfig.origin) -> URL {
        var components = URLComponents(url: origin, resolvingAgainstBaseURL: false) ?? URLComponents()
        components.path = "/"
        components.queryItems = [
            URLQueryItem(name: "guild", value: guildID),
            URLQueryItem(name: "channel", value: channelID),
            URLQueryItem(name: "document", value: documentID),
        ]
        return components.url ?? origin
    }

    /// Mensaje que acompaña al enlace (share-link.js): el título hasta 80 caracteres.
    static func shareMessage(title: String) -> String {
        let clean = title.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        let name = clean.isEmpty ? "Sin título" : clean
        let short = name.count > 80 ? String(name.prefix(79)).trimmingCharacters(in: .whitespaces) + "…" : name
        return "Te comparto el documento «\(short)» en Bardo."
    }
}

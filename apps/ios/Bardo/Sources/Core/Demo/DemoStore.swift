#if DEBUG || BARDO_DEMO
import Foundation

// MARK: API de demostración

/// Contenido de un canal de la demo. Solo existe en Debug o con BARDO_DEMO:
/// nunca se compila en la app publicada. Cada módulo implementa su protocolo en
/// su propio archivo (DemoDocs.swift, DemoKanban.swift, DemoPlanner.swift,
/// DemoShell.swift), leyendo y escribiendo en `DemoStore`, así lo que cambia una
/// pantalla lo ven las demás.
struct DemoChannelAPI {
    let channelID: String

    init(channelID: String = "c-producto") {
        self.channelID = channelID
    }
}

extension DemoChannelAPI: ChannelAPI {}

// MARK: Almacén en memoria

/// Todo el contenido de la demo, en memoria y modificable durante la sesión.
/// Las fechas se calculan respecto del momento en que se abre la app. Cada
/// módulo guarda su estado en su propia clase (`docs`, `kanban`, `planner`,
/// `voice`), definida en su archivo Demo<Módulo>.swift.
@MainActor
final class DemoStore {
    static let shared = DemoStore()

    let timeZone: TimeZone = TimeZone(identifier: "America/Santiago") ?? .current
    let now: Date

    let docs = DemoDocsState()
    let kanban = DemoKanbanState()
    let planner = DemoPlannerState()
    let voice = DemoVoiceState()

    /// Última escritura de la sesión por canal (para «Actualizado…» en la lista de canales).
    private(set) var touchedAt: [String: Date] = [:]

    private init() {
        now = Date()
        let seeds: [String: ChannelData] = [
            "c-general": seedGeneral(),
            "c-producto": seedProducto(),
            "c-diseno": seedDiseno(),
            "c-anuncios": ChannelData(board: Self.board()),
            "c-daily": seedDaily(),
            "c-libros": seedLibros(),
            "c-recomendaciones": seedRecomendaciones(),
            "c-encuentros": seedEncuentros(),
            "c-proyectos": seedProyectos(),
            "c-hardware": seedHardware(),
            "c-taller": seedTaller(),
        ]
        for (channelID, seed) in seeds {
            docs.documents[channelID] = seed.documents
            planner.meetings[channelID] = seed.meetings
            planner.live[channelID] = seed.live
            kanban.boards[channelID] = seed.board
            kanban.cards[channelID] = seed.cards
        }
        voice.notes = seedVoiceNotes()
        seedDocsImports()
    }

    /// Espera breve para que se vean los estados de carga. Si la tarea se cancela
    /// (por ejemplo, `.task` o `.refreshable` al redibujar), igual devuelve los datos:
    /// así la demo no muestra «Algo salió mal» por una cancelación.
    static func latency(_ milliseconds: Int) async throws {
        try? await Task.sleep(for: .milliseconds(milliseconds))
    }

    /// Marca que el canal cambió ahora.
    func touch(_ channelID: String) {
        touchedAt[channelID] = Date()
    }

    // MARK: Errores

    static func notFound(_ message: String) -> BardoError {
        .server(status: 404, code: "not_found", message: message)
    }

    static func invalid(_ message: String) -> BardoError {
        .server(status: 400, code: "invalid_request", message: message)
    }
}
#endif

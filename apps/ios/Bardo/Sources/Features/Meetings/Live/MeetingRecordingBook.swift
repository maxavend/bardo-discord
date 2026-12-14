import Foundation

/// Cuentas de una grabación de reunión, como `recording-controller.js`
/// (snapshotMeta y buildEntity): a qué bloque y tema pertenece, cuándo empezó,
/// sus tramos entre pausas y los metadatos que viajan en `recordings[]` del
/// estado en vivo. El audio queda en el dispositivo; solo viajan los datos.
nonisolated struct MeetingRecordingBook: Codable, Hashable, Sendable {
    struct Context: Codable, Hashable, Sendable {
        var sessionId: String?
        var plannerSessionId: String?
        var blockId: String
        var blockTitle: String?
        var pointId: String?
        var pointTitle: String?
    }

    struct Segment: Codable, Hashable, Sendable {
        var id: String
        var startedAt: Double
        var endedAt: Double
        var durationMs: Double
    }

    var recordingID: String
    var context: Context
    /// Inicio de la grabación (ms epoch).
    var startedAt: Double
    var segments: [Segment] = []
    /// Inicio del tramo en curso; nil en pausa.
    var activeSegmentStartedAt: Double?
    /// Siguió grabando desde el tema anterior (sin soltar el micrófono).
    var continuedFromRollover = false

    /// rec-<ms>-<8 caracteres>, como createRecordingId.
    static func makeID(now: Double, suffix: String = String(UUID().uuidString.lowercased().prefix(8))) -> String {
        "rec-\(Int64(now))-\(suffix)"
    }

    init(recordingID: String, context: Context, startedAt: Double, paused: Bool = false, continuedFromRollover: Bool = false) {
        self.recordingID = recordingID
        self.context = context
        self.startedAt = startedAt
        self.activeSegmentStartedAt = paused ? nil : startedAt
        self.continuedFromRollover = continuedFromRollover
    }

    var isPaused: Bool { activeSegmentStartedAt == nil }

    /// Cierra el tramo en curso (al pausar o terminar).
    mutating func pause(at now: Double) {
        guard let started = activeSegmentStartedAt else { return }
        segments.append(Segment(id: "seg-\(segments.count + 1)", startedAt: started, endedAt: now, durationMs: max(0, now - started)))
        activeSegmentStartedAt = nil
    }

    /// Abre un tramo nuevo.
    mutating func resume(at now: Double) {
        guard activeSegmentStartedAt == nil else { return }
        activeSegmentStartedAt = now
    }

    /// Tiempo grabado sin pausas hasta `now`.
    func elapsedMs(at now: Double) -> Double {
        let closed = segments.reduce(0) { $0 + $1.durationMs }
        return closed + (activeSegmentStartedAt.map { max(0, now - $0) } ?? 0)
    }

    /// Termina esta parte y devuelve la siguiente (el tema nuevo), que sigue
    /// en el mismo estado (grabando o en pausa).
    mutating func rollOver(at now: Double, to next: Context, nextID: String) -> MeetingRecordingBook {
        let paused = isPaused
        pause(at: now)
        return MeetingRecordingBook(recordingID: nextID, context: next, startedAt: now, paused: paused, continuedFromRollover: true)
    }

    /// Nombre por defecto: el tema o el bloque.
    var defaultName: String {
        plannerNonEmpty(context.pointTitle) ?? plannerNonEmpty(context.blockTitle) ?? "Grabación"
    }

    /// Metadatos con la forma de la web (buildEntity), para `recordings[]`.
    /// `durationMs` es el audio realmente escrito (sin pausas).
    func entity(endedAt: Double, durationMs: Double, fileSize: Int, name: String? = nil, failed: String? = nil) -> MeetingRecording {
        let finalSegments = segments.isEmpty
            ? [Segment(id: "seg-1", startedAt: startedAt, endedAt: endedAt, durationMs: durationMs)]
            : segments
        var raw: [String: PlannerJSON] = [
            "id": .string(recordingID),
            "sessionId": context.sessionId.map(PlannerJSON.string) ?? .null,
            "plannerSessionId": context.plannerSessionId.map(PlannerJSON.string) ?? .null,
            "blockId": .string(context.blockId),
            "blockTitle": context.blockTitle.map(PlannerJSON.string) ?? .null,
            "pointId": context.pointId.map(PlannerJSON.string) ?? .null,
            "pointTitle": context.pointTitle.map(PlannerJSON.string) ?? .null,
            "name": .string(plannerNonEmpty(name) ?? defaultName),
            "createdAt": .number(endedAt.rounded()),
            "startedAt": .number(startedAt.rounded()),
            "endedAt": .number(endedAt.rounded()),
            "durationMs": .number(durationMs.rounded()),
            "sources": .array([.string("microphone")]),
            "sourcesLabel": .string("Micrófono"),
            "segmentsCount": .number(Double(finalSegments.count)),
            "segments": .array(finalSegments.map { segment in
                .object([
                    "id": .string(segment.id),
                    "startedAt": .number(segment.startedAt.rounded()),
                    "endedAt": .number(segment.endedAt.rounded()),
                    "durationMs": .number(segment.durationMs.rounded()),
                ])
            }),
            "mimeType": .string("audio/mp4"),
            "fileSize": .number(Double(fileSize)),
            "storageKey": .string("sessions/\(context.sessionId ?? context.plannerSessionId ?? "")/blocks/\(context.blockId)/recordings/\(recordingID)"),
            "status": .string(failed == nil ? "saved" : "error"),
            "binaryStorage": failed == nil ? .string(MeetingRecording.iosStorage) : .null,
            // La web lo muestra en los otros dispositivos: el audio no está ahí.
            "persistenceError": .string(failed ?? MeetingRecording.iosPersistenceNote),
        ]
        if continuedFromRollover { raw["continuedFromRollover"] = .bool(true) }
        return MeetingRecording(raw: raw)
    }

    /// Contexto de grabación del bloque y el tema activos (nil sin bloque activo).
    static func context(_ planner: Meeting, _ state: MeetingLiveState) -> Context? {
        guard let block = SessionRunner.activeBlock(planner, state) else { return nil }
        let point = SessionRunner.activePoint(planner, state)
        return Context(
            sessionId: SessionRunner.orNull(state.sessionId),
            plannerSessionId: SessionRunner.orNull(state.plannerSessionId) ?? SessionRunner.orNull(planner.id),
            blockId: block.id,
            blockTitle: block.title,
            pointId: point?.id,
            pointTitle: point?.title
        )
    }
}

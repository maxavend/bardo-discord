import Foundation
import Testing
@testable import Bardo

/// Lógica pura de Tareas, con los mismos ejemplos que las pruebas de la web
/// (test/kanban-rank.test.js, test/kanban-sync.test.js). Los valores esperados
/// salen de ejecutar el código de la web.
@Suite("Tareas · posiciones")
struct KanbanRankTests {
    @Test(arguments: [
        (nil, nil, "V"), ("V", nil, "l"), (nil, "V", "G"), ("V", "W", "VV"), ("V", "V1", "V0V"),
        ("A", "z", "a"), ("Vz", "W", "VzV"), ("r0001", "r0002", "r0001V"), ("r0003", nil, "w"),
        (nil, "r0001", "R"), ("a", "b", "aV"), ("z", nil, "zV"), ("zz", nil, "zzV"), (nil, "01", "00V"),
    ] as [(String?, String?, String)])
    func generateKeyBetweenIgualQueLaWeb(a: String?, b: String?, expected: String) throws {
        #expect(try KanbanRank.between(a, b) == expected)
    }

    @Test func ordenaEstrictamenteEntreVecinos() throws {
        let first = try KanbanRank.between(nil, nil)
        let after = try KanbanRank.between(first, nil)
        let before = try KanbanRank.between(nil, first)
        let middle = try KanbanRank.between(first, after)
        #expect(KanbanRank.less(before, first) && KanbanRank.less(first, middle) && KanbanRank.less(middle, after))
        for key in [first, after, before, middle] { #expect(KanbanRank.isValid(key)) }
    }

    @Test func milInsercionesAleatoriasMantienenElOrden() throws {
        var keys = [try KanbanRank.between(nil, nil)]
        var generator = SystemRandomNumberGenerator()
        for _ in 0..<1000 {
            let index = Int.random(in: 0...keys.count, using: &generator)
            let key = try KanbanRank.between(index > 0 ? keys[index - 1] : nil, index < keys.count ? keys[index] : nil)
            #expect(KanbanRank.isValid(key))
            keys.insert(key, at: index)
        }
        #expect(keys == keys.sorted { KanbanRank.less($0, $1) })
        #expect(Set(keys).count == keys.count)
    }

    @Test func insertarAlInicioOAlFinalCreceDespacio() throws {
        var top = try KanbanRank.between(nil, nil)
        var bottom = top
        for _ in 0..<200 {
            top = try KanbanRank.between(nil, top)
            bottom = try KanbanRank.between(bottom, nil)
        }
        #expect(top.count < 48 && bottom.count < 48)
    }

    @Test func rechazaVecinosInvertidosOIguales() {
        #expect(throws: (any Error).self) { try KanbanRank.between("b", "a") }
        #expect(throws: (any Error).self) { try KanbanRank.between("a", "a") }
        #expect(throws: (any Error).self) { try KanbanRank.between("a0", nil) }
        #expect(throws: (any Error).self) { try KanbanRank.between("0", "1") }
    }

    @Test func rebalancedKeysIgualQueLaWeb() throws {
        #expect(KanbanRank.rebalanced(3) == ["FV", "VV", "kV"])
        #expect(KanbanRank.rebalanced(7) == ["7V", "FV", "NV", "VV", "cV", "kV", "sV"])
        for n in [1, 2, 7, 61, 500] {
            let keys = KanbanRank.rebalanced(n)
            #expect(keys.count == n)
            #expect(keys == keys.sorted { KanbanRank.less($0, $1) })
            #expect(Set(keys).count == n)
            #expect(keys.allSatisfy { KanbanRank.isValid($0) && $0.count <= 4 })
            _ = try KanbanRank.between(keys[0], keys.count > 1 ? keys[1] : nil)
        }
    }

    @Test func compareCardsDesempataPorID() {
        let cards = [card("b", rank: "V"), card("a", rank: "V"), card("c", rank: "U")]
        #expect(cards.sorted(by: KanbanOrder.precedes).map(\.id) == ["c", "a", "b"])
    }

    @Test func rankLocalEntreVecinosYAlFinal() {
        let cards = ["a": card("a", rank: "G"), "b": card("b", rank: "V"), "c": card("c", rank: "l")]
        #expect(KanbanEngine.localRank(cards, columnID: "todo", afterId: "a", beforeId: "b") == (try? KanbanRank.between("G", "V")))
        #expect(KanbanEngine.localRank(cards, columnID: "todo") == (try? KanbanRank.between("l", nil)))
        #expect(KanbanEngine.localRank(cards, columnID: "todo", afterId: nil, beforeId: "a") == (try? KanbanRank.between(nil, "G")))
    }

    @Test func vecinosAlSoltarEnUnaPosicion() {
        let list = [card("a", rank: "G"), card("b", rank: "V"), card("c", rank: "l")]
        #expect(KanbanEngine.neighbors(in: list, at: 0, moving: "c") == (nil, "a"))
        #expect(KanbanEngine.neighbors(in: list, at: 1, moving: "a") == ("b", "c"))
        #expect(KanbanEngine.neighbors(in: list, at: 9, moving: "x") == ("c", nil))
    }
}

@Suite("Tareas · validación")
struct KanbanValidationTests {
    @Test func subtareasIdsYFechasComoLaWeb() {
        let normalized = KanbanSubtasks.normalize([
            KanbanSubtask(id: "x", text: " Uno ", done: true),
            KanbanSubtask(id: "y", text: "", done: false),
        ])
        #expect(normalized == [KanbanSubtask(id: "x", text: "Uno", done: true)])
        #expect(KanbanSubtasks.normalize((0..<31).map { KanbanSubtask(id: "s\($0)", text: "t", done: false) }) == nil)
        let repeated = KanbanSubtasks.normalize([KanbanSubtask(id: "a", text: "A", done: false), KanbanSubtask(id: "a", text: "Otra", done: false)])
        #expect(repeated?.map(\.id) == ["a", "st-1-4-1"])
        #expect(KanbanDates.isISODate("2028-02-29"))
        #expect(!KanbanDates.isISODate("2026-02-29"))
        #expect(!KanbanDates.isISODate("2026-1-01"))
    }

    /// Los límites del servidor cuentan unidades UTF-16 (`slice`), no caracteres.
    @Test func recorteDeTextoPorUnidadesUTF16SinPartirEmojis() {
        #expect(KanbanText.clip("hola", 10) == "hola")
        #expect(KanbanText.clip("abcdef", 3) == "abc")
        // 🎉 ocupa 2 unidades: con límite 3, «a🎉b» queda en «a🎉» y nunca en medio emoji.
        #expect(KanbanText.clip("a🎉b", 3) == "a🎉")
        #expect(KanbanText.clip("a🎉b", 2) == "a")
        let emojis = String(repeating: "🎉", count: 150)
        #expect(emojis.count == 150 && emojis.utf16.count == 300)
        #expect(KanbanText.clip(emojis, KanbanLimits.title).utf16.count == KanbanLimits.title)
        #expect(KanbanText.exceeds(emojis, KanbanLimits.title))
    }

    @Test func coloresPorNombreOHex() {
        #expect(KanbanColor.named("#5865F2") == .blue)
        #expect(KanbanColor.named("purple") == .purple)
        #expect(KanbanColor.named("#123456") == nil)
        #expect(KanbanColor.next(after: ["gray", "blue"]) == .green)
    }
}

@Suite("Tareas · sincronización")
struct KanbanSyncTests {
    @Test func fusionDeSubtareasPorID() {
        let base = [sub("a", "A"), sub("b", "B")]
        let mine = [sub("a", "A", done: true), sub("c", "C")]
        let theirs = [sub("a", "A"), sub("b", "B editada"), sub("d", "D")]
        let merged = KanbanMerge.mergeSubtasks(base: base, mine: mine, theirs: theirs)
        #expect(merged.map { "\($0.id):\($0.done)" } == ["a:true", "d:false", "c:false"])
    }

    @Test func conflictoReintentaLoQueNoChocaYAvisaLoPerdido() {
        var server = card("k", rank: "V")
        server.title = "Suyo"
        server.priority = "normal"
        let result = KanbanMerge.mergeConflict(
            fields: ["title": .string("Mío"), "priority": .string("high")],
            base: ["title": .string("Base"), "priority": .string("normal")],
            server: server
        )
        #expect(result.retry == ["priority": .string("high")])
        #expect(result.lost == ["title"])
        #expect(KanbanMerge.describeLostFields(["title"]) == "el título")
    }

    @Test func respuestaDeltaNoPisaLoMasNuevoYQuitaArchivadas() {
        var state = KanbanServerState()
        let board = KanbanBoard(id: "b", rev: 5, columns: [KanbanColumn(id: "todo", name: "Por hacer", isDone: false)])
        var newer = card("a", rank: "V")
        newer.rev = 9
        newer.title = "Nueva"
        var gone = card("g", rank: "W")
        gone.rev = 3
        state = KanbanEngine.applyBoardResponse(state, KanbanResponse(board: board, cards: [newer, gone], full: true))
        #expect(state.cards.count == 2)
        #expect(state.cursor == 5)

        var stale = card("a", rank: "V")
        stale.rev = 7
        stale.title = "Vieja"
        var archived = card("g", rank: "W")
        archived.rev = 8
        archived.archivedAt = "2026-12-01T00:00:00Z"
        var nextBoard = board
        nextBoard.rev = 8
        state = KanbanEngine.applyBoardResponse(state, KanbanResponse(board: nextBoard, cards: [stale, archived]))
        #expect(state.cards["a"]?.title == "Nueva")
        #expect(state.cards["g"] == nil)
        #expect(state.cursor == 8)

        let unchanged = KanbanEngine.applyBoardResponse(state, KanbanResponse(board: nil, cards: [], unchanged: true, rev: 8))
        #expect(unchanged == state)
    }

    @Test func cambiosPendientesSeVenSobreElServidor() {
        let board = KanbanBoard(id: "b", rev: 1, columns: [
            KanbanColumn(id: "todo", name: "Por hacer", isDone: false, position: 0),
            KanbanColumn(id: "done", name: "Hecho", isDone: true, position: 1),
        ])
        var state = KanbanServerState()
        state = KanbanEngine.applyBoardResponse(state, KanbanResponse(board: board, cards: [card("a", rank: "V")], full: true))
        var created = card("n", rank: nil)
        created.title = "Nueva"
        let ops = [
            KanbanOp(opId: "1", kind: .create, card: created, afterId: "a"),
            KanbanOp(opId: "2", kind: .patch, id: "a", fields: ["title": .string("Editada")]),
            KanbanOp(opId: "3", kind: .move, id: "a", columnId: "done"),
        ]
        let view = KanbanEngine.apply(state, ops)
        #expect(view.cards["n"]?.columnId == "todo")
        #expect(view.cards["a"]?.title == "Editada")
        #expect(view.cards["a"]?.columnId == "done")
        #expect(view.cards["a"]?.completedAt != nil)
        #expect(state.cards["a"]?.title == "tarea a")
    }

    @Test func filtrosMiasVencidasEtiquetaYBusqueda() {
        var c1 = card("c1", rank: "V")
        c1.title = "Mía vencida"
        c1.assignee = KanbanCard.Assignee(id: "me", name: "Yo")
        c1.dueDate = "2026-01-01"
        c1.tagIds = ["t1"]
        c1.number = 12
        var c2 = card("c2", rank: "W")
        c2.title = "Ajena"
        c2.assignee = KanbanCard.Assignee(id: "otra", name: "Otra persona")
        var c3 = card("c3", rank: "X")
        c3.title = "Vencida pero hecha"
        c3.columnId = "done"
        c3.dueDate = "2026-01-01"
        let cards = [c1, c2, c3]
        func ids(_ filter: KanbanEngine.Filter) -> [String] {
            cards.filter { KanbanEngine.matches($0, filter) }.map(\.id).sorted()
        }
        let base = KanbanEngine.Filter(today: "2026-10-15", doneID: "done")
        var mine = base
        mine.show = .mine
        mine.userID = "me"
        var overdue = base
        overdue.show = .overdue
        var tag = base
        tag.tagID = "t1"
        var byNumber = base
        byNumber.query = "#12"
        var byPerson = base
        byPerson.query = "otra"
        #expect(ids(mine) == ["c1"])
        #expect(ids(overdue) == ["c1"])
        #expect(ids(tag) == ["c1"])
        #expect(ids(base) == ["c1", "c2", "c3"])
        #expect(ids(byNumber) == ["c1"])
        #expect(ids(byPerson) == ["c2"])
    }

    @Test func esperaEntreReintentos() {
        #expect(TasksStore.backoff(attempt: 0, retryAfter: nil) == 1)
        #expect(TasksStore.backoff(attempt: 3, retryAfter: nil) == 8)
        #expect(TasksStore.backoff(attempt: 10, retryAfter: nil) == 30)
        #expect(TasksStore.backoff(attempt: 0, retryAfter: 12) == 12)
        #expect(TasksStore.backoff(attempt: 0, retryAfter: 90) == 30)
        #expect(TasksStore.isRetryable(.server(status: 429, code: "rate_limited", message: "")))
        #expect(TasksStore.isRetryable(.offline))
        #expect(!TasksStore.isRetryable(.server(status: 422, code: "board_full", message: "")))
    }
}

@Suite("Tareas · origen de acuerdos")
struct KanbanSourceRefTests {
    @Test(arguments: [
        ("", "45h"), ("a", "3t3a"), ("Hola mundo", "1208fg"), ("b1|Revisar el presupuesto", "x3jh1s"),
        ("ñandú 🎉 café", "1vibwtu"), ("|Sin bloque", "1bedswj"),
    ])
    func stableHashIgualQueLaWeb(text: String, expected: String) {
        #expect(KanbanSourceRef.stableHash(text) == expected)
    }

    @Test func agreementSourceRefIgualQueLaWeb() {
        #expect(KanbanSourceRef.agreement(sessionID: "s-1", agreementID: nil, blockID: "b1", content: "Revisar el presupuesto") == "planner:s-1:x3jh1s")
        #expect(KanbanSourceRef.agreement(sessionID: "s-1", agreementID: "ag:7:x", blockID: nil, content: "x") == "planner:s-1:ag_7_x")
        #expect(KanbanSourceRef.agreement(sessionID: "s-1", agreementID: nil, blockID: nil, content: "Sin bloque") == "planner:s-1:1bedswj")
        #expect(KanbanSourceRef.sessionID(of: "planner:s-1:x3jh1s") == "s-1")
        #expect(KanbanSourceRef.sessionID(of: "otro") == nil)
    }

    @Test func enlaceDeTarjeta() {
        let url = URL(string: "https://bardo.test/?guild=g1&channel=c1&document=kanban-card:abc-123")!
        let link = TasksRoute.link(from: url)
        #expect(link?.guildID == "g1")
        #expect(link?.channelID == "c1")
        #expect(link?.cardID == "abc-123")
        #expect(TasksRoute.link(from: URL(string: "https://bardo.test/?document=doc-1")!) == nil)
        #expect(TasksBoardLogic.cardID(fromDrag: TasksBoardLogic.dragPayload("k-1")) == "k-1")
        #expect(TasksBoardLogic.cardID(fromDrag: "texto suelto") == nil)
    }
}

// MARK: Ayudas

private func card(_ id: String, rank: String?) -> KanbanCard {
    var card = KanbanCard(id: id, number: nil, columnId: "todo", title: "tarea \(id)", assignee: nil, dueDate: nil, archivedAt: nil)
    card.rank = rank
    card.version = 1
    return card
}

private func sub(_ id: String, _ text: String, done: Bool = false) -> KanbanSubtask {
    KanbanSubtask(id: id, text: text, done: done)
}

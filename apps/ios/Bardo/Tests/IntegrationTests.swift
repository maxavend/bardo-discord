import Foundation
import SwiftUI
import Testing
@testable import Bardo

// Pruebas de la integración entre módulos: un enlace llega a la pantalla de su
// módulo, las acciones del sistema llegan a la pestaña dueña y el editor vuelve
// al mismo párrafo que el lector.

@Suite("Integración de enlaces")
@MainActor
struct IntegrationRoutingTests {
    private let hosts: Set<String> = ["bardo.example"]
    private let schemes: Set<String> = ["bardo-ios"]

    private func destination(_ raw: String) -> AppDestination? {
        guard case .open(_, let destination)? = DeepLink.route(from: URL(string: raw)!, webHosts: hosts, schemes: schemes) else { return nil }
        return destination
    }

    private func path(_ destination: ChannelDestination) -> NavigationPath {
        var path = NavigationPath()
        path.append(destination)
        return path
    }

    @Test func documentoReunionYTareaAbrenSuPantalla() throws {
        let router = ChannelRouter()
        router.apply(try #require(destination("https://bardo.example/?guild=1&channel=2&document=doc_9")))
        #expect(router.tab == .docs)
        #expect(router.paths[.docs] == path(.document("doc_9")))

        router.apply(try #require(destination("https://bardo.example/?guild=1&channel=2&document=planner-session:s_1")))
        #expect(router.tab == .meetings)
        #expect(router.paths[.meetings] == path(.meeting("s_1")))

        router.apply(try #require(destination("bardo-ios://open?guild=1&channel=2&document=kanban-card:c_7")))
        #expect(router.tab == .tasks)
        #expect(router.paths[.tasks] == path(.task("c_7")))
    }

    @Test func editarYDocumentoNuevoConTitulo() throws {
        let router = ChannelRouter()
        router.apply(try #require(destination("https://bardo.example/?guild=1&channel=2&document=edit:doc_9")))
        #expect(router.paths[.docs] == path(.editDocument("doc_9")))

        router.apply(try #require(destination("https://bardo.example/?guild=1&channel=2&document=new-doc:Acta")))
        #expect(router.paths[.docs] == path(.newDocument(title: "Acta")))

        router.apply(try #require(destination("https://bardo.example/?guild=1&channel=2&document=new-doc")))
        #expect(router.paths[.docs] == path(.newDocument(personal: false)))
    }

    @Test func accionesDelSistemaVanALaPestanaDuena() {
        let router = ChannelRouter()
        router.apply(.newTask)
        #expect(router.tab == .tasks)
        #expect(router.requestedAction == .newTask)

        router.apply(.recordVoiceNote)
        #expect(router.tab == .voice)
        #expect(router.requestedAction == .recordVoiceNote)
    }

    @Test func losArchivosNoSonEnlaces() {
        #expect(DeepLink.route(from: URL(fileURLWithPath: "/tmp/nota.m4a"), webHosts: hosts, schemes: schemes) == nil)
    }

    @Test func filtroDeBorradoresPorEspacio() {
        #expect(DocsLibraryScope.all.personalFilter == nil)
        #expect(DocsLibraryScope.channel.personalFilter == false)
        #expect(DocsLibraryScope.personal.personalFilter == true)
    }
}

@Suite("Posición de lectura en el editor")
@MainActor
struct EditorReadingLineTests {
    @Test func lineasComoLasCuentaElLector() throws {
        let markdown = "# Plan\n\nPrimer párrafo.\n\n## Sección\n\n- Uno\n- Dos\n\nÚltimo párrafo\nen dos líneas."
        let blocks = EditorMarkdown.blocks(from: markdown, title: "Plan")
        let lines = EditorMarkdown.startLines(blocks)
        let source = markdown.components(separatedBy: "\n")
        for block in blocks {
            let line = try #require(lines[block.id])
            #expect(source.indices.contains(line))
            #expect(!source[line].trimmingCharacters(in: .whitespaces).isEmpty, "La línea \(line) es la de un bloque")
        }
        #expect(blocks.compactMap { lines[$0.id] } == [2, 4, 6, 7, 9])
    }
}

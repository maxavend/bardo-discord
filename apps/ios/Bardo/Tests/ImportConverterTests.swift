import Foundation
import Testing
import UIKit
@testable import Bardo

/// Importar archivos: mismas reglas y mensajes que production-import-normalizer.js
/// y zip-guard.js de la web.
@Suite("Importar archivos")
@MainActor
struct ImportConverterTests {
    // MARK: Nombre y texto

    @Test func elTituloSaleDelNombreDelArchivo() {
        #expect(DocumentImporter.fileTitle("plan_de-trabajo.v2.md") == "plan de trabajo v2")
        #expect(DocumentImporter.fileTitle("Informe.pdf") == "Informe")
        #expect(DocumentImporter.fileTitle(".pdf") == "Documento")
        #expect(DocumentImporter.fileTitle("") == "Documento")
        #expect(DocumentImporter.fileTitle(String(repeating: "a", count: 300) + ".txt").count == 200)
    }

    @Test func losTextosDeWindowsSeLeenConTildes() {
        let latin = Data([0x43, 0x61, 0x6D, 0x69, 0xF3, 0x6E]) // «Camión» en Windows-1252
        #expect(DocumentImporter.decodeText(latin) == "Camión")
        #expect(DocumentImporter.decodeText(Data("\u{FEFF}Hola ñandú".utf8)) == "Hola ñandú")
    }

    @Test func agregaElTituloSiFalta() {
        #expect(DocumentImporter.ensureDocumentTitle("Texto suelto", title: "Notas") == "# Notas\n\nTexto suelto")
        #expect(DocumentImporter.ensureDocumentTitle("\r\n# Propio\r\nTexto", title: "Notas") == "# Propio\nTexto")
        #expect(DocumentImporter.ensureDocumentTitle("   ", title: "Notas") == "# Notas")
    }

    @Test func convierteMarkdownYTexto() throws {
        let file = try DocumentImporter.convert(data: Data("- uno\n- dos".utf8), fileName: "lista.md")
        #expect(file.title == "lista")
        #expect(file.markdown == "# lista\n\n- uno\n- dos")
        #expect(file.sourceName == "lista.md")
    }

    @Test func rechazaConMensajesPropios() {
        #expect(throws: ImportError.emptyText) { try DocumentImporter.convert(data: Data("  \n".utf8), fileName: "vacio.txt") }
        #expect(throws: ImportError.legacyDoc) { try DocumentImporter.convert(data: Data("x".utf8), fileName: "viejo.doc") }
        #expect(throws: ImportError.unsupported) { try DocumentImporter.convert(data: Data("x".utf8), fileName: "foto.png") }
        #expect(throws: ImportError.noFile) { try DocumentImporter.convert(data: Data("x".utf8), fileName: "  ") }
        let big = Data(repeating: 0x61, count: DocumentImporter.maxMarkdownBytes + 10)
        #expect(throws: ImportError.contentTooLarge) { try DocumentImporter.convert(data: big, fileName: "largo.txt") }
        #expect(ImportError.tooManyPages(81).message == "Este PDF tiene 81 páginas y Bardo puede leer hasta 80. Divídelo en partes más pequeñas y súbelas por separado.")
        #expect(ImportError.password("PDF").message == "Este PDF está protegido con contraseña. Quítale la contraseña y vuelve a subirlo.")
    }

    // MARK: Texto de PDF

    @Test func elTextoDeUnPdfSeVuelveMarkdown() throws {
        let text = """
        1. Introducción general
        Este informe resume el trabajo del equipo de pro-
        ducto durante el trimestre.
        Sigue en la misma línea.

        OBJETIVOS
        • Lanzar la beta
        - Medir el uso
        """
        let markdown = try DocumentImporter.pdfTextToMarkdown(text, title: "Informe")
        #expect(markdown == """
        # Informe

        ## 1. Introducción general

        Este informe resume el trabajo del equipo de producto durante el trimestre. Sigue en la misma línea.

        ## OBJETIVOS

        - Lanzar la beta

        - Medir el uso
        """)
    }

    @Test func unPdfSinTextoEsUnEscaneo() {
        #expect(throws: ImportError.noPDFText) { try DocumentImporter.pdfTextToMarkdown("   abc  \n de ", title: "X") }
    }

    @Test func leeUnPdfGenerado() throws {
        let markdown = try DocumentImporter.pdfMarkdown(DemoStore.samplePDF(), title: "Plan")
        #expect(markdown.hasPrefix("# Plan\n\n"))
        #expect(markdown.contains("## 2. Objetivos"))
        #expect(markdown.contains("- Publicar la beta en TestFlight antes del 15 de agosto."))
        #expect(throws: ImportError.unreadable("PDF")) { try DocumentImporter.pdfMarkdown(Data("nada".utf8), title: "X") }
    }

    // MARK: Word

    @Test func convierteUnWordConTitulosListasTablasYEnlaces() throws {
        let markdown = try DocxConverter.markdown(from: DemoStore.sampleDocx(), title: "Minuta")
        #expect(markdown.hasPrefix("# Minuta del taller de onboarding\n\n"))
        #expect(markdown.contains("Revisamos el recorrido de **las primeras 24 horas** de un equipo nuevo en Bardo."))
        #expect(markdown.contains("## Acuerdos\n\n1. Mostrar la plantilla de reuniones en el primer canal.\n2. *Explicar* las notas de voz con un ejemplo."))
        #expect(markdown.contains("| Tarea | Quién |\n| --- | --- |\n| Guion del video | Tomás |\n| Correo de bienvenida | Valentina |"))
        #expect(markdown.contains("Referencia: [guía de Bardo](https://bardo.app/guia)"))
        #expect(markdown.contains("*Imagen: Mapa del recorrido*"))
    }

    @Test func unWordSinTextoAvisa() {
        let document = """
        <?xml version="1.0"?><w:document xmlns:w="w"><w:body><w:p></w:p></w:body></w:document>
        """
        let zip = DemoZipWriter.stored([("word/document.xml", Data(document.utf8))])
        #expect(throws: ImportError.emptyDocx) { try DocxConverter.markdown(from: zip, title: "X") }
    }

    @Test func elTextoDeWordSeEscapa() {
        #expect(DocxInline.escape("2*3 = [seis]") == #"2\*3 = \[seis\]"#)
        #expect(DocxInline.escapeLineStart("# no es título") == ##"\# no es título"##)
        #expect(DocxInline.escapeLineStart("1. no es lista") == #"1\. no es lista"#)
    }

    // MARK: ZIP

    @Test func unZipSanoPasaLaRevision() throws {
        let zip = DemoZipWriter.stored([("a.txt", Data("hola".utf8)), ("b/c.xml", Data("<x/>".utf8))])
        let inspection = try #require(ZipReader.inspect(zip))
        #expect(inspection.entries == 2)
        #expect(inspection.uncompressedBytes == 8)
        let reader = try ZipReader(zip)
        #expect(try reader.extract(["a.txt"])["a.txt"] == Data("hola".utf8))
    }

    @Test func rechazaZipsDanadosOCifrados() {
        #expect(ZipReader.inspect(Data("no es un zip".utf8)) == nil)
        var zip = DemoZipWriter.stored([("a.txt", Data("hola".utf8))])
        // Marca de cifrado en la cabecera central (offset 8 de la entrada).
        let central = zip.count - 22 - (46 + 5)
        zip[central + 8] = 1
        #expect(ZipReader.inspect(zip) == nil)
        #expect(throws: ZipReader.invalidDocx) { try ZipReader(Data("PK".utf8)) }
    }

    @Test func rechazaZipsQueDeclaranDemasiado() {
        var zip = DemoZipWriter.stored([("a.txt", Data("hola".utf8))])
        // Tamaño descomprimido declarado gigante (central y local) → «demasiado grande» o inválido.
        let central = zip.count - 22 - (46 + 5)
        let huge: [UInt8] = [0xff, 0xff, 0xff, 0xfe]
        for (index, byte) in huge.enumerated() {
            zip[central + 24 + index] = byte
            zip[22 + index] = byte
        }
        #expect(throws: ImportError.self) { try ZipReader(zip) }
    }

    @Test func descomprimeDeflateCrudo() throws {
        // «hola hola hola» comprimido con DEFLATE crudo (zlib sin cabecera).
        let deflated = Data([0xcb, 0xc8, 0xcf, 0x49, 0x54, 0xc8, 0x80, 0x11, 0x00])
        var budget = 100
        let output = try ZipReader.inflateRaw(deflated, budget: &budget, keep: true)
        #expect(String(decoding: output, as: UTF8.self) == "hola hola hola")
        var tight = 4
        #expect(throws: ZipReader.tooLargeDocx) { try ZipReader.inflateRaw(deflated, budget: &tight, keep: false) }
    }

    // MARK: Importaciones pendientes

    @Test func dosCortesSeguidosDanElArchivoPorFallido() {
        let defaults = UserDefaults(suiteName: "import-tests-\(UUID().uuidString)")!
        let imports = PendingImports(defaults: defaults)
        imports.markStarted("d1", scope: "s")
        #expect(imports.failure(for: "d1", scope: "s") == nil)
        imports.markStarted("d1", scope: "s")
        #expect(imports.failure(for: "d1", scope: "s")?.message == ImportError.interrupted.message)
        imports.clear("d1", scope: "s")
        imports.record(PendingImports.Failure(code: .password, message: "x"), for: "d2", scope: "s")
        // Persistido en el dispositivo.
        #expect(PendingImports(defaults: defaults).failure(for: "d2", scope: "s")?.code == .password)
    }

    @Test func laDemoConvierteSusImportacionesPendientes() async throws {
        let api = DemoChannelAPI(channelID: "c-producto")
        let pending = try await api.documents().filter { $0.importStatus == "pending" }
        #expect(pending.count >= 2)
        let word = try #require(pending.first { $0.sourceName?.hasSuffix(".docx") == true })
        let source = try await api.importSource(id: word.id)
        let markdown = try DocumentImporter.convertSource(source, title: word.displayTitle)
        let saved = try await api.normalizeImport(id: word.id, markdown: markdown)
        #expect(saved.importStatus == "ready")
        // Repetirlo devuelve la versión ya guardada (409 «already_normalized»), sin pisarla.
        let again = try await api.normalizeImport(id: word.id, markdown: "# Otro")
        #expect(again.markdown == saved.markdown)
        let broken = try #require(pending.first { $0.sourceName?.contains("escaneado") == true })
        let bytes = try await api.importSource(id: broken.id)
        #expect(throws: ImportError.self) { try DocumentImporter.convertSource(bytes, title: "X") }
    }
}

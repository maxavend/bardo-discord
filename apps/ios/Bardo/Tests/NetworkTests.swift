import Foundation
import Testing
@testable import Bardo

@Suite("Red")
struct NetworkTests {
    private func response(_ status: Int, headers: [String: String]? = nil) -> HTTPURLResponse {
        HTTPURLResponse(url: URL(string: "https://bardo.test")!, statusCode: status, httpVersion: nil, headerFields: headers)!
    }

    @Test func soloSeReintentaLoPasajero() {
        let policy = RetryPolicy.interactive
        #expect(policy.shouldRetry(.offline, attempt: 1))
        for status in [429, 500, 502, 503, 504] {
            #expect(policy.shouldRetry(.server(status: status, code: "x", message: "x"), attempt: 1))
        }
        for status in [400, 401, 403, 404, 409, 413, 422] {
            #expect(!policy.shouldRetry(.server(status: status, code: "x", message: "x"), attempt: 1))
        }
        #expect(!policy.shouldRetry(.sessionEnded, attempt: 1))
        #expect(!policy.shouldRetry(.offline, attempt: 3))
    }

    @Test func unPostNoSeRepiteACiegas() {
        let policy = RetryPolicy.default(for: "POST")
        #expect(!policy.shouldRetry(.offline, attempt: 1))
        #expect(!policy.shouldRetry(.server(status: 500, code: "x", message: "x"), attempt: 1))
        #expect(policy.shouldRetry(.server(status: 503, code: "x", message: "x"), attempt: 1))
        #expect(policy.shouldRetry(.server(status: 429, code: "x", message: "x"), attempt: 1))
    }

    @Test func esperaExponencialConTope() {
        let policy = RetryPolicy.interactive
        let first = policy.delay(after: .offline, attempt: 1)
        let second = policy.delay(after: .offline, attempt: 2)
        #expect((1...1.25).contains(first))
        #expect((2...2.5).contains(second))
        #expect(policy.delay(after: .offline, attempt: 10) == 30)
        let busy = BardoError.server(status: 429, code: "x", message: "x", detail: ServerErrorDetail(retryAfter: 7))
        #expect(policy.delay(after: busy, attempt: 1) == 7)
    }

    @Test func reintentaHastaQueResulta() async throws {
        var calls = 0
        let policy = RetryPolicy(maxAttempts: 3, baseDelay: 0.001)
        let value = try await policy.run { () throws -> Int in
            calls += 1
            if calls < 3 { throw BardoError.offline }
            return 42
        }
        #expect(value == 42)
        #expect(calls == 3)
    }

    @Test func noReintentaUnConflicto() async {
        var calls = 0
        let policy = RetryPolicy(maxAttempts: 3, baseDelay: 0.001)
        await #expect(throws: BardoError.self) {
            try await policy.run { () throws -> Int in
                calls += 1
                throw BardoError.server(status: 409, code: "conflict", message: "x")
            }
        }
        #expect(calls == 1)
    }

    @Test func elConflictoTraeElDocumentoActual() {
        let body = Data(#"{"error":"conflict","message":"Otra persona guardó cambios.","document":{"id":"d1","title":"Plan","updatedAt":"2026-12-11T10:00:00.000Z"}}"#.utf8)
        let error = BardoHTTP.failure(body, response(409))
        #expect(error.code == "conflict")
        #expect(error.status == 409)
        #expect(error.message == "Otra persona guardó cambios.")
        #expect(error.currentDocument?.id == "d1")
        #expect(error.currentDocument?.title == "Plan")
    }

    @Test func leeCuantoEsperar() {
        let header = BardoHTTP.failure(Data(), response(429, headers: ["Retry-After": "12"]))
        #expect(header.retryAfter == 12)
        let body = BardoHTTP.failure(Data(#"{"error":"discord_unavailable","retryAfterMs":2000}"#.utf8), response(503))
        #expect(body.retryAfter == 2)
        #expect(body.code == "discord_unavailable")
    }

    @Test func fallasDeRedSonSinConexion() {
        #expect(BardoHTTP.transportError(URLError(.notConnectedToInternet)) == .offline)
        #expect(BardoHTTP.transportError(URLError(.networkConnectionLost)) == .offline)
        #expect(BardoHTTP.transportError(URLError(.timedOut)) == .offline)
        #expect(BardoHTTP.transportError(BardoError.sessionEnded) == .sessionEnded)
    }

    @Test func multipartTieneLimitesYCampos() {
        var form = MultipartFormData(boundary: "b")
        form.append("Nota", name: "name")
        form.append(Data("abc".utf8), name: "file", filename: "nota.m4a", mimeType: "audio/mp4")
        let text = String(decoding: form.encoded(), as: UTF8.self)
        #expect(form.contentType == "multipart/form-data; boundary=b")
        #expect(text.contains("name=\"name\"\r\n\r\nNota\r\n"))
        #expect(text.contains("filename=\"nota.m4a\"\r\nContent-Type: audio/mp4\r\n\r\nabc\r\n"))
        #expect(text.hasSuffix("--b--\r\n"))
    }
}

import AuthenticationServices
import Foundation
import Observation
import SwiftUI

/// Persona de Discord detrás de la sesión, tal como la devuelve /api/app/me.
struct BardoUser: Codable, Hashable, Sendable {
    let id: String
    let username: String?
    let globalName: String?
    let avatar: String?

    enum CodingKeys: String, CodingKey {
        case id, username, avatar
        case globalName = "global_name"
    }

    var displayName: String { globalName ?? username ?? "Usuario de Discord" }

    var avatarURL: URL? {
        guard let avatar else { return nil }
        return URL(string: "https://cdn.discordapp.com/avatars/\(id)/\(avatar).png?size=128")
    }
}

/// Lo que se guarda en el Llavero. El token de acceso vive solo en memoria.
private struct StoredSession: Codable {
    var refreshToken: String
    var user: BardoUser?
    /// Autorización de este iPhone (para marcarla en Conexiones de IA).
    var grantId: String?
}

private struct TokenResponse: Decodable {
    let access_token: String
    let refresh_token: String
    let expires_in: Double?
}

/// Sesión de la app: inicio con Discord (OAuth 2.1 + PKCE contra el servidor de
/// Bardo), renovación del acceso y llamadas a /api/app/*. Mismo contrato que
/// apps/desktop/src/main/session.js.
@Observable
final class SessionStore {
    enum Phase: Equatable {
        case restoring
        case signedOut(reason: String?)
        case signingIn
        case signedIn(BardoUser)
    }

    private(set) var phase: Phase = .restoring
    /// Id de la autorización OAuth de este iPhone (GET /api/app/me → grantId).
    /// Revocarla desde Conexiones de IA cierra esta sesión.
    private(set) var grantID: String?
    /// Cuándo vence la autorización (se desliza 90 días con cada renovación).
    private(set) var grantExpiresAt: Date?

    var user: BardoUser? {
        if case .signedIn(let user) = phase { return user }
        return nil
    }

    private var refreshToken: String?
    /// Persona guardada en el Llavero mientras la fase aún no es `signedIn`
    /// (renovación en segundo plano): así guardar el token rotado no la borra.
    private var storedUser: BardoUser?
    private var accessToken: String?
    private var accessExpiresAt = Date.distantPast
    private var refreshing: Task<String?, Error>?
    private let urlSession: URLSession
    private let origin: URL

    /// Renueva el acceso un minuto antes de que caduque.
    private static let accessMargin: TimeInterval = 60

    init(origin: URL = BardoConfig.origin, urlSession: URLSession = .shared) {
        self.origin = origin
        self.urlSession = urlSession
    }

    // MARK: Ciclo de vida

    /// Lee la sesión guardada. Si hay una, entra de inmediato con los datos
    /// guardados y confirma la identidad en segundo plano.
    func restore() async {
        guard case .restoring = phase else { return }
        guard let saved = Keychain.read(StoredSession.self) else {
            phase = .signedOut(reason: nil)
            return
        }
        refreshToken = saved.refreshToken
        grantID = saved.grantId
        storedUser = saved.user
        if let user = saved.user {
            phase = .signedIn(user)
        }
        do {
            let me: MeResponse = try await get("me")
            apply(me)
        } catch BardoError.sessionEnded {
            // clear() ya dejó la fase en signedOut con su motivo.
        } catch {
            // Sin conexión con una sesión guardada: se sigue con los datos locales.
            if saved.user == nil { phase = .signedOut(reason: error.localizedDescription) }
        }
    }

    /// Abre la autorización de Bardo en una sesión web segura del sistema. Discord
    /// se muestra dentro de ella; la app solo recibe el código de Bardo.
    /// `otherAccount` usa una sesión web efímera: sin las cookies de Bardo ni de
    /// Discord, así se puede entrar con otra cuenta (como «Usar otra cuenta» en la web).
    func signIn(using webAuthentication: WebAuthenticationSession, otherAccount: Bool = false) async throws {
        guard phase != .signingIn else { return }
        phase = .signingIn
        do {
            let pkce = PKCE()
            let state = PKCE.randomURLSafe(byteCount: 24)
            var authorize = URLComponents(url: origin.appending(path: "oauth/authorize"), resolvingAgainstBaseURL: false)!
            authorize.queryItems = [
                .init(name: "client_id", value: BardoConfig.clientID),
                .init(name: "response_type", value: "code"),
                .init(name: "redirect_uri", value: BardoConfig.redirectURI),
                .init(name: "code_challenge", value: pkce.challenge),
                .init(name: "code_challenge_method", value: "S256"),
                .init(name: "scope", value: BardoConfig.scopes),
                .init(name: "state", value: state),
            ]
            let callback: URL
            do {
                callback = try await webAuthentication.authenticate(
                    using: authorize.url!,
                    callback: .customScheme(BardoConfig.callbackScheme),
                    preferredBrowserSession: otherAccount ? .ephemeral : .shared,
                    additionalHeaderFields: [:]
                )
            } catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin {
                throw BardoError.cancelled
            }
            let code = try Self.authorizationCode(from: callback, state: state, issuer: origin)
            let tokens: TokenResponse = try await postForm("oauth/token", [
                "grant_type": "authorization_code",
                "code": code,
                "client_id": BardoConfig.clientID,
                "redirect_uri": BardoConfig.redirectURI,
                "code_verifier": pkce.verifier,
            ])
            accept(tokens)
            let me: MeResponse = try await get("me")
            apply(me)
        } catch {
            // La pantalla de inicio muestra el error; aquí solo se vuelve al estado anterior.
            clear(reason: nil)
            throw error
        }
    }

    /// Valida la vuelta: mismo state, emisor esperado y código presente.
    static func authorizationCode(from callback: URL, state: String, issuer: URL) throws -> String {
        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        func value(_ name: String) -> String? { items.first { $0.name == name }?.value }
        guard value("state") == state else {
            throw BardoError.server(status: 400, code: "invalid_state", message: "Este inicio de sesión no es válido. Vuelve a intentarlo.")
        }
        if let iss = value("iss"), iss != issuer.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")) {
            throw BardoError.server(status: 400, code: "invalid_issuer", message: "La respuesta no vino de Bardo. Vuelve a intentarlo.")
        }
        if let error = value("error") {
            if error == "access_denied" { throw BardoError.cancelled }
            throw BardoError.server(status: 400, code: error, message: authErrorMessage(error))
        }
        guard let code = value("code"), !code.isEmpty else {
            throw BardoError.server(status: 400, code: "missing_code", message: "Falta la autorización. Vuelve a intentarlo.")
        }
        return code
    }

    /// Textos de la web (web-session.js, AUTH_ERRORS) para los errores de la vuelta.
    static func authErrorMessage(_ code: String) -> String {
        switch code {
        case "expired": "El inicio de sesión tardó demasiado. Vuelve a intentarlo."
        case "discord_unavailable", "temporarily_unavailable": "Discord no respondió. Espera unos segundos y vuelve a intentarlo."
        case "too_many": "Demasiados intentos seguidos. Espera un minuto y vuelve a intentarlo."
        case "not_configured": "El inicio de sesión todavía no está configurado en Bardo. Avisa a quien administra el bot."
        case "session_ended": "Tu sesión terminó o se cerró desde otro lugar. Vuelve a entrar con Discord."
        default: "No pudimos iniciar tu sesión con Discord. Vuelve a intentarlo."
        }
    }

    /// La autorización de este iPhone ya se revocó en el servidor (por ejemplo,
    /// desde Conexiones de IA): solo queda olvidarla aquí.
    func endRevokedSession() {
        clear(reason: "Revocaste el acceso de este iPhone. Vuelve a entrar con Discord para seguir usando Bardo.")
    }

    /// Renueva el acceso aunque no haya vencido: así la autorización de primera
    /// parte se desliza 90 días más (tarea en segundo plano). Devuelve si se pudo.
    @discardableResult
    func renewInBackground() async -> Bool {
        // Abierta en segundo plano (BGAppRefreshTask) no hay ventana que llame a
        // `restore()`: el refresh se lee del Llavero sin cambiar la fase, y la
        // persona guardada se conserva al guardar el token rotado.
        if refreshToken == nil, case .restoring = phase, let saved = Keychain.read(StoredSession.self) {
            refreshToken = saved.refreshToken
            grantID = grantID ?? saved.grantId
            storedUser = saved.user
        }
        guard refreshToken != nil else { return false }
        return (try? await validAccessToken(force: true)) != nil
    }

    /// Hay una sesión guardada en este iPhone (aunque aún no se haya restaurado).
    /// Atajos y Siri la usan para no mostrar canales de una cuenta que ya salió.
    static var hasStoredSession: Bool {
        Keychain.read(StoredSession.self) != nil
    }

    /// Cierra la sesión en este iPhone y la revoca en el servidor, junto con sus tokens de canal.
    func signOut() async {
        let token = refreshToken
        clear(reason: nil)
        guard let token else { return }
        // Sin conexión no importa: el token ya no está en el dispositivo y caduca solo.
        _ = try? await rawPostForm("oauth/revoke", ["token": token, "client_id": BardoConfig.clientID])
    }

    #if DEBUG || BARDO_DEMO
    /// Modo demostración: una persona de ejemplo, sin tokens ni red.
    func enterDemo(user: BardoUser) {
        grantID = "demo-grant-iphone"
        grantExpiresAt = Date().addingTimeInterval(90 * 24 * 3600)
        phase = .signedIn(user)
    }

    /// Demo: «revocar este iPhone» o «cerrar sesión» vuelven a la pantalla de inicio.
    func leaveDemo(reason: String? = nil) {
        grantID = nil
        phase = .signedOut(reason: reason)
    }
    #endif

    // MARK: API /api/app/*

    /// Esperas cortas: lo que tarde más (un 429 de un minuto, Discord caído) lo
    /// muestra la pantalla con su cuenta regresiva en vez de un indicador eterno.
    static let readRetry = RetryPolicy(maxAttempts: 3, maxDelay: 5)

    func get<T: Decodable>(_ path: String, query: [URLQueryItem] = [], retry: RetryPolicy = SessionStore.readRetry) async throws -> T {
        try await retry.run {
            try await call(path, method: "GET", query: query, body: nil)
        }
    }

    /// Un POST no se repite: abrir un canal dos veces cuenta dos veces en el límite.
    func post<T: Decodable, Body: Encodable>(_ path: String, body: Body) async throws -> T {
        try await call(path, method: "POST", query: [], body: try JSONEncoder().encode(body))
    }

    func delete<T: Decodable>(_ path: String) async throws -> T {
        try await call(path, method: "DELETE", query: [], body: nil)
    }

    /// GET público (sin token), como /api/app/version, con un plazo corto.
    func getPublic<T: Decodable>(_ path: String, timeout: TimeInterval = 6) async throws -> T {
        var request = URLRequest(url: origin.appending(path: "api/app/\(path)"), timeoutInterval: timeout)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, response) = try await send(request)
        return try Self.decode(data, response)
    }

    private func call<T: Decodable>(_ path: String, method: String, query: [URLQueryItem], body: Data?) async throws -> T {
        var components = URLComponents(url: origin.appending(path: "api/app/\(path)"), resolvingAgainstBaseURL: false)!
        if !query.isEmpty { components.queryItems = query }
        for attempt in 0..<2 {
            guard let token = try await validAccessToken(force: attempt > 0) else { throw BardoError.sessionEnded }
            var request = URLRequest(url: components.url!, timeoutInterval: 20)
            request.httpMethod = method
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            request.setValue("application/json", forHTTPHeaderField: "Accept")
            if let body {
                request.setValue("application/json", forHTTPHeaderField: "Content-Type")
                request.httpBody = body
            }
            let (data, response) = try await send(request)
            if response.statusCode == 401 && attempt == 0 { continue }
            if response.statusCode == 401 {
                clear(reason: BardoError.sessionEnded.errorDescription)
                throw BardoError.sessionEnded
            }
            return try Self.decode(data, response)
        }
        throw BardoError.sessionEnded
    }

    // MARK: Tokens

    private func accept(_ tokens: TokenResponse) {
        refreshToken = tokens.refresh_token
        accessToken = tokens.access_token
        let lifetime = max(0, (tokens.expires_in ?? 0) - Self.accessMargin)
        accessExpiresAt = Date().addingTimeInterval(lifetime)
        persist(user: user)
    }

    /// Una sola renovación a la vez: el servidor rota el refresh y detecta repeticiones.
    private func validAccessToken(force: Bool) async throws -> String? {
        guard let refreshToken else { return nil }
        if !force, let accessToken, Date() < accessExpiresAt { return accessToken }
        if let refreshing { return try await refreshing.value }
        let task = Task { () throws -> String? in
            let (data, response) = try await rawPostForm("oauth/token", [
                "grant_type": "refresh_token",
                "refresh_token": refreshToken,
                "client_id": BardoConfig.clientID,
            ])
            if response.statusCode == 400 || response.statusCode == 401 {
                clear(reason: BardoError.sessionEnded.errorDescription)
                return nil
            }
            // 429 (60 renovaciones por minuto) o 5xx: se informa con su espera, sin cerrar la sesión.
            guard (200..<300).contains(response.statusCode) else {
                throw BardoHTTP.failure(data, response)
            }
            guard let tokens = try? JSONDecoder().decode(TokenResponse.self, from: data) else {
                throw BardoError.unexpected
            }
            accept(tokens)
            return tokens.access_token
        }
        refreshing = task
        defer { refreshing = nil }
        return try await task.value
    }

    private func persist(user: BardoUser?) {
        guard let refreshToken else { return }
        Keychain.write(StoredSession(refreshToken: refreshToken, user: user ?? storedUser, grantId: grantID))
    }

    private func apply(_ me: MeResponse) {
        if let grant = me.grantId { grantID = grant }
        grantExpiresAt = BardoDates.parseISO(me.expiresAt)
        persist(user: me.user)
        phase = .signedIn(me.user)
    }

    private func clear(reason: String?) {
        refreshToken = nil
        storedUser = nil
        accessToken = nil
        grantID = nil
        grantExpiresAt = nil
        accessExpiresAt = .distantPast
        Keychain.remove()
        phase = .signedOut(reason: reason)
    }

    // MARK: Red

    private func postForm<T: Decodable>(_ path: String, _ values: [String: String]) async throws -> T {
        let (data, response) = try await rawPostForm(path, values)
        return try Self.decode(data, response)
    }

    private func rawPostForm(_ path: String, _ values: [String: String]) async throws -> (Data, HTTPURLResponse) {
        var request = URLRequest(url: origin.appending(path: path), timeoutInterval: 20)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        var form = URLComponents()
        form.queryItems = values.map { URLQueryItem(name: $0.key, value: $0.value) }
        // URLComponents deja «+» sin codificar; en un formulario significa espacio.
        request.httpBody = form.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B").data(using: .utf8)
        return try await send(request)
    }

    private func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        do {
            let (data, response) = try await urlSession.data(for: request)
            guard let http = response as? HTTPURLResponse else { throw BardoError.unexpected }
            return (data, http)
        } catch {
            throw BardoHTTP.transportError(error)
        }
    }

    /// Decodifica una respuesta 2xx o lanza el error del servidor (ver `BardoHTTP`).
    static func decode<T: Decodable>(_ data: Data, _ response: HTTPURLResponse) throws -> T {
        try BardoHTTP.decode(data, response)
    }
}

/// GET /api/app/me: {user, expiresAt, scopes, grantId}.
struct MeResponse: Decodable {
    let user: BardoUser
    var expiresAt: String? = nil
    var scopes: [String]? = nil
    var grantId: String? = nil
}

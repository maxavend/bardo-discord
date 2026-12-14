import Foundation

/// Token de un canal: el mismo que usa la Activity, con las mismas
/// comprobaciones. Vive solo en memoria y se renueva si caduca.
///
/// Este archivo solo tiene el transporte. Cada módulo agrega sus llamadas en
/// su propio archivo de `Core/API` con `extension ChannelConnection: XAPI`,
/// usando `get`, `send`, `sendForData` o `sendRaw`.
final class ChannelConnection {
    private let session: SessionStore
    let channel: ChannelRef
    private let urlSession: URLSession
    private var token: String?

    init(session: SessionStore, channel: ChannelRef, urlSession: URLSession = .shared) {
        self.session = session
        self.channel = channel
        self.urlSession = urlSession
    }

    /// La persona de la sesión, para separar por cuenta lo que se guarda en el
    /// dispositivo (como las claves `usuario:` de la web).
    var userID: String? { session.user?.id }

    private struct OpenRequest: Encodable {
        let guildId: String
        let channelId: String
    }

    func mint() async throws {
        let response: ChannelSessionResponse = try await session.post(
            "channel-session",
            body: OpenRequest(guildId: channel.guildId, channelId: channel.channelId)
        )
        token = response.bardo_token
    }

    // MARK: Llamadas para los módulos

    /// GET que devuelve JSON.
    func get<T: Decodable>(_ path: String, query: [URLQueryItem] = [], retry: RetryPolicy = .interactive) async throws -> T {
        try await send("GET", path, query: query, body: Optional<String>.none, retry: retry)
    }

    /// GET con cabeceras extra (por ejemplo x-bardo-custom-id para resolver un enlace).
    func get<T: Decodable>(_ path: String, query: [URLQueryItem] = [], headers: [String: String], retry: RetryPolicy = .interactive) async throws -> T {
        let (data, response) = try await perform("GET", path, query: query, body: nil, accept: "application/json", headers: headers, retry: retry)
        return try BardoHTTP.decode(data, response)
    }

    /// Llamada con cuerpo JSON que devuelve JSON. Sin `retry`, la política
    /// depende del método (un POST no se repite a ciegas).
    func send<T: Decodable, Body: Encodable>(
        _ method: String,
        _ path: String,
        query: [URLQueryItem] = [],
        body: Body?,
        retry: RetryPolicy? = nil
    ) async throws -> T {
        let encoded = try body.map { RequestBody.json(try JSONEncoder().encode($0)) }
        let (data, response) = try await perform(method, path, query: query, body: encoded, accept: "application/json", retry: retry)
        return try BardoHTTP.decode(data, response)
    }

    /// Llamada que devuelve bytes (exportar a PDF o Word, descargar audio…).
    /// Lanza el error del servidor si la respuesta no es 2xx.
    func sendForData<Body: Encodable>(
        _ method: String,
        _ path: String,
        query: [URLQueryItem] = [],
        body: Body?,
        accept: String,
        retry: RetryPolicy? = nil
    ) async throws -> (Data, HTTPURLResponse) {
        let encoded = try body.map { RequestBody.json(try JSONEncoder().encode($0)) }
        return try await perform(method, path, query: query, body: encoded, accept: accept, retry: retry)
    }

    /// GET de bytes, sin cuerpo.
    func getData(_ path: String, query: [URLQueryItem] = [], accept: String, retry: RetryPolicy = .interactive) async throws -> (Data, HTTPURLResponse) {
        try await perform("GET", path, query: query, body: nil, accept: accept, retry: retry)
    }

    /// Cuerpo ya armado (un archivo, multipart…) que devuelve JSON.
    func sendRaw<T: Decodable>(
        _ method: String,
        _ path: String,
        query: [URLQueryItem] = [],
        body: Data,
        contentType: String,
        retry: RetryPolicy? = nil
    ) async throws -> T {
        let (data, response) = try await perform(
            method, path, query: query, body: .raw(body, contentType: contentType), accept: "application/json", retry: retry
        )
        return try BardoHTTP.decode(data, response)
    }

    /// Formulario multipart (subir audio o archivos) que devuelve JSON.
    func sendMultipart<T: Decodable>(
        _ method: String,
        _ path: String,
        query: [URLQueryItem] = [],
        form: MultipartFormData,
        retry: RetryPolicy? = nil
    ) async throws -> T {
        try await sendRaw(method, path, query: query, body: form.encoded(), contentType: form.contentType, retry: retry)
    }

    // MARK: Transporte

    enum RequestBody {
        case json(Data)
        case raw(Data, contentType: String)
    }

    /// Hace la llamada con reintentos (`RetryPolicy`) y devuelve una respuesta 2xx.
    private func perform(
        _ method: String,
        _ path: String,
        query: [URLQueryItem],
        body: RequestBody?,
        accept: String,
        headers: [String: String] = [:],
        retry: RetryPolicy?
    ) async throws -> (Data, HTTPURLResponse) {
        var components = URLComponents(url: BardoConfig.origin.appending(path: path), resolvingAgainstBaseURL: false)!
        if !query.isEmpty { components.queryItems = query }
        guard let url = components.url else { throw BardoError.unexpected }
        let policy = retry ?? .default(for: method)
        return try await policy.run {
            let (data, response) = try await authorized(method, url: url, body: body, accept: accept, headers: headers)
            try BardoHTTP.check(data, response)
            return (data, response)
        }
    }

    /// Una llamada con el token del canal. Un token vencido (401) se pide de nuevo una vez.
    private func authorized(_ method: String, url: URL, body: RequestBody?, accept: String, headers: [String: String] = [:]) async throws -> (Data, HTTPURLResponse) {
        for attempt in 0..<2 {
            if token == nil || attempt > 0 { try await mint() }
            guard let token else { throw BardoError.sessionEnded }
            var request = URLRequest(url: url, timeoutInterval: 20)
            request.httpMethod = method
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            request.setValue(accept, forHTTPHeaderField: "Accept")
            for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
            switch body {
            case .json(let data):
                request.setValue("application/json", forHTTPHeaderField: "Content-Type")
                request.httpBody = data
            case .raw(let data, let contentType):
                request.setValue(contentType, forHTTPHeaderField: "Content-Type")
                request.httpBody = data
            case nil:
                break
            }
            let data: Data
            let response: URLResponse
            do {
                (data, response) = try await urlSession.data(for: request)
            } catch {
                throw BardoHTTP.transportError(error)
            }
            guard let http = response as? HTTPURLResponse else { throw BardoError.unexpected }
            if http.statusCode == 401 && attempt == 0 { continue }
            return (data, http)
        }
        throw BardoError.sessionEnded
    }
}

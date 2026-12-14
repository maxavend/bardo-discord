import Foundation

/// Cuerpo multipart/form-data para subir archivos con `ChannelConnection.sendMultipart`.
struct MultipartFormData {
    let boundary: String
    private var parts: [Data] = []

    init(boundary: String = "bardo-\(UUID().uuidString)") {
        self.boundary = boundary
    }

    var contentType: String { "multipart/form-data; boundary=\(boundary)" }

    /// Campo de texto.
    mutating func append(_ value: String, name: String) {
        var part = Data()
        part.append("--\(boundary)\r\n")
        part.append("Content-Disposition: form-data; name=\"\(Self.escape(name))\"\r\n\r\n")
        part.append(value)
        part.append("\r\n")
        parts.append(part)
    }

    /// Archivo.
    mutating func append(_ data: Data, name: String, filename: String, mimeType: String) {
        var part = Data()
        part.append("--\(boundary)\r\n")
        part.append("Content-Disposition: form-data; name=\"\(Self.escape(name))\"; filename=\"\(Self.escape(filename))\"\r\n")
        part.append("Content-Type: \(mimeType)\r\n\r\n")
        part.append(data)
        part.append("\r\n")
        parts.append(part)
    }

    func encoded() -> Data {
        var body = Data()
        for part in parts { body.append(part) }
        body.append("--\(boundary)--\r\n")
        return body
    }

    private static func escape(_ text: String) -> String {
        text.replacingOccurrences(of: "\"", with: "%22").replacingOccurrences(of: "\r", with: "").replacingOccurrences(of: "\n", with: "")
    }
}

private extension Data {
    mutating func append(_ text: String) {
        append(Data(text.utf8))
    }
}

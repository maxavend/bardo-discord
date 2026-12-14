import CryptoKit
import Foundation

/// PKCE S256 (RFC 7636), con el mismo formato que exige el servidor:
/// verifier y challenge en base64url sin relleno, de 43 a 128 caracteres.
struct PKCE {
    let verifier: String
    let challenge: String

    init() {
        verifier = PKCE.randomURLSafe(byteCount: 48)
        challenge = PKCE.base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))
    }

    static func randomURLSafe(byteCount: Int) -> String {
        var bytes = [UInt8](repeating: 0, count: byteCount)
        let status = SecRandomCopyBytes(kSecRandomDefault, byteCount, &bytes)
        precondition(status == errSecSuccess, "No hay fuente aleatoria segura")
        return base64URL(Data(bytes))
    }

    static func base64URL(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}

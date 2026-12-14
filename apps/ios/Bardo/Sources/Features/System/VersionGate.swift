import Observation
import SwiftUI

/// GET /api/app/version (pública, src/app-api.js versionInfo):
/// {api, minDesktopVersion, latestDesktopVersion, minIosVersion, latestIosVersion}.
struct AppVersionInfo: Decodable, Equatable, Sendable {
    var api: Int
    var minIosVersion: String?
    var latestIosVersion: String?

    init(api: Int, minIosVersion: String? = nil, latestIosVersion: String? = nil) {
        self.api = api
        self.minIosVersion = minIosVersion
        self.latestIosVersion = latestIosVersion
    }

    enum CodingKeys: String, CodingKey { case api, minIosVersion, latestIosVersion }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        api = (try? c.decode(Int.self, forKey: .api)) ?? BardoConfig.knownAPIVersion
        minIosVersion = try? c.decodeIfPresent(String.self, forKey: .minIosVersion)
        latestIosVersion = try? c.decodeIfPresent(String.self, forKey: .latestIosVersion)
    }
}

/// Versión «1.2.3» (se ignora un sufijo como «-beta.1»). Compara número a número.
struct SemanticVersion: Comparable, Sendable, CustomStringConvertible {
    let parts: [Int]

    init?(_ raw: String?) {
        guard var text = raw?.trimmingCharacters(in: .whitespaces), !text.isEmpty else { return nil }
        if text.hasPrefix("v") || text.hasPrefix("V") { text.removeFirst() }
        let core = text.split(whereSeparator: { $0 == "-" || $0 == "+" }).first.map(String.init) ?? text
        let numbers = core.split(separator: ".", omittingEmptySubsequences: false).map { Int($0) }
        guard !numbers.isEmpty, numbers.count <= 4, numbers.allSatisfy({ $0 != nil && $0! >= 0 }) else { return nil }
        var values = numbers.compactMap { $0 }
        while values.count < 3 { values.append(0) }
        parts = values
    }

    static func < (lhs: SemanticVersion, rhs: SemanticVersion) -> Bool {
        let count = max(lhs.parts.count, rhs.parts.count)
        for index in 0..<count {
            let a = index < lhs.parts.count ? lhs.parts[index] : 0
            let b = index < rhs.parts.count ? rhs.parts[index] : 0
            if a != b { return a < b }
        }
        return false
    }

    static func == (lhs: SemanticVersion, rhs: SemanticVersion) -> Bool { !(lhs < rhs) && !(rhs < lhs) }

    var description: String { parts.map(String.init).joined(separator: ".") }
}

enum VersionDecision: Equatable, Sendable {
    case supported
    /// Hay una versión nueva, pero esta sigue funcionando.
    case updateAvailable(latest: String)
    /// Esta versión ya no entiende al servidor.
    case updateRequired(minimum: String?)
}

enum VersionGate {
    /// Decide sin bloquear de más: una versión ilegible del servidor no impide entrar.
    static func decide(_ info: AppVersionInfo, current: String, knownAPI: Int = BardoConfig.knownAPIVersion) -> VersionDecision {
        if info.api > knownAPI { return .updateRequired(minimum: info.minIosVersion) }
        guard let installed = SemanticVersion(current) else { return .supported }
        if let minimum = SemanticVersion(info.minIosVersion), installed < minimum {
            return .updateRequired(minimum: minimum.description)
        }
        if let latest = SemanticVersion(info.latestIosVersion), installed < latest {
            return .updateAvailable(latest: latest.description)
        }
        return .supported
    }
}

/// Consulta la versión al abrir la app y al volver a ella (como mucho cada seis
/// horas). Sin conexión nunca bloquea: se queda con la última decisión.
@Observable
final class VersionGateModel {
    private(set) var decision: VersionDecision = .supported
    /// «Hay una versión nueva» se puede cerrar hasta la próxima versión.
    var dismissedLatest: String? {
        get { UserDefaults.standard.string(forKey: "bardo.ios.dismissedLatestVersion") }
        set { UserDefaults.standard.set(newValue, forKey: "bardo.ios.dismissedLatestVersion") }
    }
    @ObservationIgnored private var checkedAt: Date?
    /// Una consulta a la vez (al abrir, la app y cada ventana la piden juntas).
    @ObservationIgnored private var checking = false

    var isBlocked: Bool {
        if case .updateRequired = decision { return true }
        return false
    }

    var availableUpdate: String? {
        if case .updateAvailable(let latest) = decision, latest != dismissedLatest { return latest }
        return nil
    }

    func check(using api: any BardoAPI, force: Bool = false) async {
        if !force, let checkedAt, Date().timeIntervalSince(checkedAt) < 6 * 3600 { return }
        guard !checking else { return }
        checking = true
        defer { checking = false }
        guard let info = try? await api.version() else { return }
        checkedAt = Date()
        let decision = VersionGate.decide(info, current: BardoConfig.appVersion)
        if decision != self.decision {
            withAnimation(.smooth) { self.decision = decision }
        }
    }
}

/// Pantalla que bloquea la app cuando esta versión ya no es compatible.
struct UpdateRequiredView: View {
    let minimum: String?
    @Environment(\.openURL) private var openURL

    var body: some View {
        ContentUnavailableView {
            Label {
                Text("Necesitas actualizar Bardo")
                    .font(.bardoDisplay(.title2))
            } icon: {
                BardoMark()
                    .frame(width: 64, height: 64)
            }
        } description: {
            VStack(spacing: 8) {
                Text("Esta versión de Bardo ya no funciona con el servidor. Instala la versión nueva para seguir trabajando; tus documentos, reuniones y tareas están a salvo.")
                if let minimum {
                    Text("Necesitas Bardo \(minimum) o posterior. Tienes la \(BardoConfig.appVersion).")
                        .font(.footnote)
                }
            }
        } actions: {
            if let store = BardoConfig.appStoreURL {
                Button("Actualizar Bardo") { openURL(store) }
                    .buttonStyle(.glassProminent)
            } else {
                Text("Instala la versión nueva desde el App Store o TestFlight.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            Button("Abrir Bardo en el navegador") { openURL(BardoConfig.origin) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(.background)
    }
}

/// Aviso discreto: hay una versión nueva, pero no hace falta actualizar ya.
struct UpdateAvailableBanner: View {
    let latest: String
    let onDismiss: () -> Void
    @Environment(\.openURL) private var openURL

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: "arrow.down.circle")
                .foregroundStyle(.tint)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text("Hay una versión nueva de Bardo")
                    .font(.subheadline.weight(.semibold))
                Text("Bardo \(latest) ya está disponible.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
            if let store = BardoConfig.appStoreURL {
                Button("Actualizar") { openURL(store) }
                    .buttonStyle(.glass)
            }
            Button("Ahora no", systemImage: "xmark", action: onDismiss)
                .labelStyle(.iconOnly)
                .buttonStyle(.borderless)
        }
        .accessibilityElement(children: .contain)
    }
}

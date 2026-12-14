import SwiftUI

/// Quién usa Bardo en este servidor: nombre y avatar del servidor y su rol más
/// alto sin @everyone. Port de readProfile (UserMenu.jsx).
struct ServerProfile: Equatable {
    struct Role: Equatable {
        let name: String
        let color: String?
    }

    let name: String
    /// @usuario, solo si es distinto del nombre que se muestra.
    let username: String?
    let avatarURL: URL?
    let role: Role?

    static func make(user: BardoUser, context: ChannelContext?) -> ServerProfile {
        let member = context?.members.first { $0.id == user.id }
        let memberRoles = Set(member?.roles ?? [])
        // El contexto entrega los roles de mayor a menor posición.
        let sorted = (context?.roles ?? []).enumerated().sorted { lhs, rhs in
            let a = lhs.element.position ?? Int.min, b = rhs.element.position ?? Int.min
            return a != b ? a > b : lhs.offset < rhs.offset
        }.map(\.element)
        let role = sorted.first { memberRoles.contains($0.id) && $0.name != "@everyone" }
        let name = nonEmpty(member?.globalName) ?? nonEmpty(user.globalName) ?? nonEmpty(user.username) ?? "Tú"
        let username = user.username.flatMap { $0 != name && !$0.isEmpty ? $0 : nil }
        let avatar = nonEmpty(member?.avatar).flatMap(URL.init(string:)) ?? user.avatarURL
        return ServerProfile(name: name, username: username, avatarURL: avatar,
                             role: role.map { Role(name: $0.name, color: $0.color) })
    }

    private static func nonEmpty(_ value: String?) -> String? {
        guard let value, !value.isEmpty else { return nil }
        return value
    }

    /// Iniciales para el avatar sin foto.
    var initials: String {
        name.split(whereSeparator: \.isWhitespace).prefix(2).compactMap(\.first).map(String.init).joined().uppercased()
    }
}

extension Color {
    /// «#e67e22» de un rol de Discord. nil si no es un color válido.
    init?(discordHex hex: String?) {
        guard var text = hex?.trimmingCharacters(in: .whitespaces), !text.isEmpty else { return nil }
        if text.hasPrefix("#") { text.removeFirst() }
        guard text.count == 6, let value = UInt32(text, radix: 16) else { return nil }
        self.init(red: Double((value >> 16) & 0xFF) / 255, green: Double((value >> 8) & 0xFF) / 255, blue: Double(value & 0xFF) / 255)
    }
}

/// Avatar del servidor (o de Discord) con iniciales de respaldo.
struct ProfileAvatar: View {
    let profile: ServerProfile
    var size: CGFloat = 36

    @ScaledMetric private var scale: CGFloat = 1

    var body: some View {
        let side = size * scale
        AsyncImage(url: profile.avatarURL) { phase in
            if let image = phase.image {
                image.resizable().scaledToFill()
            } else {
                Circle()
                    .fill(.tint.opacity(0.18))
                    .overlay {
                        Text(profile.initials)
                            .font(.system(size: side * 0.4, weight: .semibold, design: .rounded))
                            .foregroundStyle(.tint)
                    }
            }
        }
        .frame(width: side, height: side)
        .clipShape(.circle)
        .accessibilityHidden(true)
    }
}

/// Cápsula del rol más alto, con el color del rol en Discord.
struct RoleCapsule: View {
    let role: ServerProfile.Role

    var body: some View {
        let color = Color(discordHex: role.color) ?? .secondary
        HStack(spacing: 5) {
            Circle()
                .fill(color)
                .frame(width: 8, height: 8)
                .accessibilityHidden(true)
            Text(role.name)
                .lineLimit(1)
        }
        .font(.caption.weight(.medium))
        .padding(.horizontal, 8)
        .padding(.vertical, 3)
        .background(color.opacity(0.14), in: .capsule)
        .accessibilityLabel("Rol: \(role.name)")
    }
}

/// «Beta», como el chip de la web.
struct BetaBadge: View {
    var body: some View {
        Text("Beta")
            .font(.caption2.weight(.semibold))
            .textCase(.uppercase)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .foregroundStyle(.tint)
            .background(.tint.opacity(0.14), in: .capsule)
    }
}

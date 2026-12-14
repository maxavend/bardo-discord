import CoreText
import SwiftUI
import UIKit

/// Identidad de Bardo en nativo: el símbolo (onda y renglón en tinta, punto en
/// el acento), Lexend para títulos y el violeta como acento. El resto es sistema.
enum BardoFonts {
    /// Lexend variable (OFL), la misma de la web. Se registra al iniciar la app.
    static func register() {
        guard let url = Bundle.main.url(forResource: "Lexend", withExtension: "woff2") else { return }
        CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
    }

    /// Títulos de barra de navegación en Lexend: solo la fuente, sin fondos,
    /// para que las barras sigan siendo Liquid Glass del sistema.
    static func applyNavigationTitles() {
        let appearance = UINavigationBar.appearance()
        if let large = lexend(size: 34, weight: .semibold, textStyle: .largeTitle) {
            appearance.largeTitleTextAttributes = [.font: large]
        }
        if let inline = lexend(size: 17, weight: .semibold, textStyle: .headline) {
            appearance.titleTextAttributes = [.font: inline]
        }
    }

    static func lexend(size: CGFloat, weight: UIFont.Weight, textStyle: UIFont.TextStyle) -> UIFont? {
        let descriptor = UIFontDescriptor(fontAttributes: [
            .family: "Lexend",
            .traits: [UIFontDescriptor.TraitKey.weight: weight],
        ])
        let font = UIFont(descriptor: descriptor, size: size)
        guard font.familyName == "Lexend" else { return nil }
        return UIFontMetrics(forTextStyle: textStyle).scaledFont(for: font)
    }
}

extension Font {
    private static func baseSize(_ style: Font.TextStyle) -> CGFloat {
        switch style {
        case .largeTitle: 34
        case .title: 28
        case .title2: 22
        case .title3: 20
        case .headline, .body: 17
        case .callout: 16
        case .subheadline: 15
        case .footnote: 13
        default: 12
        }
    }

    /// Lexend semibold que escala con Dynamic Type, como los títulos de la web.
    static func bardoDisplay(_ style: Font.TextStyle) -> Font {
        .custom("Lexend", size: baseSize(style), relativeTo: style).weight(.semibold)
    }
}

/// El símbolo de Bardo. La onda y el renglón siguen el color del texto; el
/// punto («lo que concluye») usa el acento, igual que en la web.
struct BardoMark: View {
    var body: some View {
        ZStack {
            Image("BardoTrazo")
                .resizable()
                .scaledToFit()
                .foregroundStyle(Color.primary)
            Image("BardoPunto")
                .resizable()
                .scaledToFit()
                .foregroundStyle(.tint)
        }
        .accessibilityElement()
        .accessibilityLabel("Bardo")
    }
}

/// Logo de Discord para «Continuar con Discord».
struct DiscordGlyph: View {
    var body: some View {
        Image("DiscordGlyph")
            .resizable()
            .scaledToFit()
            .accessibilityHidden(true)
    }
}

/// Ícono de un servidor de Discord, o sus iniciales si no tiene.
struct GuildIcon: View {
    let id: String
    let name: String
    let icon: String?
    var size: CGFloat = 36

    @ScaledMetric private var scale: CGFloat = 1

    private var url: URL? {
        guard let icon else { return nil }
        return URL(string: "https://cdn.discordapp.com/icons/\(id)/\(icon).png?size=128")
    }

    private var initials: String {
        name.split(whereSeparator: \.isWhitespace).prefix(2)
            .compactMap { $0.first.map(String.init) }
            .joined()
            .uppercased()
    }

    var body: some View {
        let side = size * scale
        AsyncImage(url: url) { phase in
            if let image = phase.image {
                image.resizable().scaledToFill()
            } else {
                Text(initials.isEmpty ? "?" : initials)
                    .font(.system(size: side * 0.36, weight: .semibold))
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(.fill.tertiary)
            }
        }
        .frame(width: side, height: side)
        .clipShape(.rect(cornerRadius: side * 0.3))
        .accessibilityHidden(true)
    }
}

/// Avatar de Discord de la persona, o su inicial.
struct UserAvatar: View {
    let user: BardoUser
    var size: CGFloat = 28

    var body: some View {
        AsyncImage(url: user.avatarURL) { phase in
            if let image = phase.image {
                image.resizable().scaledToFill()
            } else {
                // Sin foto: iniciales sobre el acento suave, como en Discord.
                Circle()
                    .fill(.tint.opacity(0.18))
                    .overlay {
                        Text(initials)
                            .font(.system(size: size * 0.4, weight: .semibold, design: .rounded))
                            .foregroundStyle(.tint)
                    }
            }
        }
        .frame(width: size, height: size)
        .clipShape(.circle)
        .accessibilityHidden(true)
    }

    private var initials: String {
        let words = user.displayName.split(separator: " ").prefix(2)
        return words.compactMap(\.first).map(String.init).joined().uppercased()
    }
}

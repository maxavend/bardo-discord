import SwiftUI
import TipKit

/// Bienvenida de la primera vez, sin carrusel: consejos del sistema (TipKit) en
/// el lugar donde sirven. Mismos textos que la bienvenida de escritorio
/// (DesktopWelcome.jsx); el paso de los atajos no aplica en el iPhone.
enum BardoTips {
    private static var configured = false

    /// Se puede llamar varias veces; solo configura la primera.
    static func configure() {
        guard !configured else { return }
        configured = true
        try? Tips.configure([.displayFrequency(.immediate), .datastoreLocation(.applicationDefault)])
    }
}

/// En Mis servidores, la primera vez: qué es Bardo.
struct WelcomeTip: Tip {
    static let chooseTheme = "elegir-tema"
    var name: String = ""

    var title: Text {
        Text(name.isEmpty ? "Te damos la bienvenida a Bardo" : "Hola, \(name)")
    }

    var message: Text? {
        Text("Cada canal de Discord tiene su espacio en Bardo: documentos, reuniones y tareas. Aquí ves los mismos canales que en Discord y la app recuerda dónde quedaste.")
    }

    var image: Image? { Image(systemName: "hand.wave") }

    var actions: [Action] {
        [Action(id: Self.chooseTheme, title: "Elegir cómo se ve")]
    }
}

/// Sobre tu avatar en un canal: dónde están el cambio de canal y los ajustes.
struct ChannelMenuTip: Tip {
    var title: Text { Text("Tu panel") }
    var message: Text? { Text("Cambia de canal, ajusta Bardo y elige el tema desde tu avatar.") }
    var image: Image? { Image(systemName: "person.crop.circle") }
}

/// Consejo de bienvenida para Mis servidores. Su acción abre el tema en Ajustes.
struct BardoWelcomeTipView: View {
    let user: BardoUser
    @State private var showsSettings = false

    var body: some View {
        TipView(WelcomeTip(name: user.globalName ?? user.username ?? "")) { action in
            if action.id == WelcomeTip.chooseTheme { showsSettings = true }
        }
        .tipBackground(.fill.quinary)
        .task { BardoTips.configure() }
        .sheet(isPresented: $showsSettings) {
            SettingsSheet(initialPage: .personal)
        }
    }
}

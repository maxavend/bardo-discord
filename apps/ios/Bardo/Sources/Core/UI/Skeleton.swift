import SwiftUI

// MARK: Esqueletos de carga
//
// Un solo kit para todo lo que carga: las vistas reales con datos de ejemplo,
// tapadas con `.redacted(reason: .placeholder)` (como en las apps de Apple) y un
// pulso suave que se detiene con Reducir movimiento. Para VoiceOver, una sola
// etiqueta «Cargando…» en vez de leer texto de relleno. Las filas tienen la
// misma altura que las reales: al llegar el contenido no salta nada.
// `ProgressView` queda solo para acciones cortas en su lugar.

extension View {
    /// Muestra la vista como esqueleto mientras `active` es verdadero: relleno
    /// del sistema, pulso suave, sin toques y una sola etiqueta para VoiceOver.
    /// Al pasar a falso, el contenido real aparece con un fundido.
    /// `pulses: false` para pantallas enteras (una `List` completa): el fondo
    /// no debe parpadear, solo las filas.
    func skeleton(_ active: Bool = true, label: LocalizedStringKey = "Cargando…", pulses: Bool = true) -> some View {
        modifier(SkeletonModifier(active: active, label: label, pulses: pulses))
    }

    /// Fundido entre el esqueleto y el contenido cuando cambia `value`.
    func loadingTransition<Value: Equatable>(_ value: Value) -> some View {
        modifier(LoadingTransitionModifier(value: value))
    }
}

private struct SkeletonModifier: ViewModifier {
    let active: Bool
    let label: LocalizedStringKey
    let pulses: Bool

    func body(content: Content) -> some View {
        if active {
            content
                .redacted(reason: .placeholder)
                .modifier(SkeletonPulse(enabled: pulses))
                .allowsHitTesting(false)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(label))
                .accessibilityAddTraits(.updatesFrequently)
        } else {
            content
        }
    }
}

/// Pulso de opacidad lento y sutil. Con Reducir movimiento queda quieto.
private struct SkeletonPulse: ViewModifier {
    var enabled = true
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var dimmed = false

    func body(content: Content) -> some View {
        content
            .opacity(dimmed && enabled && !reduceMotion ? 0.5 : 1)
            .onAppear {
                guard enabled, !reduceMotion else { return }
                withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) {
                    dimmed = true
                }
            }
            .onChange(of: reduceMotion) { _, reduce in
                if reduce {
                    var quiet = Transaction()
                    quiet.disablesAnimations = true
                    withTransaction(quiet) { dimmed = false }
                }
            }
    }
}

private struct LoadingTransitionModifier<Value: Equatable>: ViewModifier {
    let value: Value
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content.animation(reduceMotion ? .linear(duration: 0.15) : .smooth(duration: 0.3), value: value)
    }
}

// MARK: Piezas

/// Fila de esqueleto con la forma de una fila de lista: ícono, título y
/// subtítulo. Mismo alto que `DocumentRow`, `MeetingRow` o una nota de voz.
struct SkeletonRow: View {
    var symbol: String? = "doc.text"
    var title = "Título de un elemento del canal"
    var subtitle: String? = "Actualizado hace un rato"

    var body: some View {
        HStack(spacing: 12) {
            if let symbol {
                Image(systemName: symbol)
                    .foregroundStyle(.secondary)
                    .frame(width: 28)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.body)
                if let subtitle {
                    Text(subtitle)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
            }
        }
    }
}

/// Filas de esqueleto para una sección de `List` o `Form`. VoiceOver solo
/// anuncia la primera («Cargando…»); el resto queda oculto.
struct SkeletonRows: View {
    var count = 4
    var symbol: String? = "doc.text"
    var titles = ["Título de un documento del canal", "Notas de la reunión semanal", "Plan de trabajo", "Ideas para el próximo mes"]
    var subtitle: String? = "Actualizado hace un rato"
    var label: LocalizedStringKey = "Cargando…"

    var body: some View {
        ForEach(0..<count, id: \.self) { index in
            SkeletonRow(symbol: symbol, title: titles[index % titles.count], subtitle: subtitle)
                .skeleton(label: label)
                .accessibilityHidden(index > 0)
        }
    }
}

/// Lista completa de esqueleto, para pantallas que todavía no tienen nada.
struct SkeletonList: View {
    var sections = 1
    var rows = 5
    var symbol: String? = "doc.text"
    var subtitle: String? = "Actualizado hace un rato"
    var label: LocalizedStringKey = "Cargando…"

    var body: some View {
        List {
            ForEach(0..<sections, id: \.self) { section in
                Section {
                    SkeletonRows(count: rows, symbol: symbol, subtitle: subtitle, label: label)
                        .accessibilityHidden(section > 0)
                } header: {
                    if sections > 1 {
                        Text("Sección").skeleton().accessibilityHidden(true)
                    }
                }
            }
        }
        .scrollDisabled(true)
    }
}

/// Esqueleto de un texto largo (lector de documentos, transcripción, detalle):
/// título, una línea de datos y párrafos.
struct SkeletonDocument: View {
    var paragraphs = 4
    var showsTitle = true
    var label: LocalizedStringKey = "Cargando…"

    private static let lines = [
        "Este es un párrafo de ejemplo que ocupa el lugar del contenido mientras llega del servidor y se acomoda.",
        "Otro párrafo un poco más corto para que la forma se parezca al texto real.",
        "Las listas, los títulos y las imágenes aparecen en su lugar cuando termina de cargar el documento completo.",
        "Un cierre breve.",
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if showsTitle {
                Text("Título del documento")
                    .font(.bardoDisplay(.title))
                Text("Actualizado hace un rato · Canal")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            ForEach(0..<paragraphs, id: \.self) { index in
                Text(Self.lines[index % Self.lines.count])
                    .font(.body)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .skeleton(label: label)
    }
}

/// Formulario de esqueleto (ajustes, detalle de tarea o de reunión): grupos
/// de filas con etiqueta y valor, como un `Form` real.
struct SkeletonForm: View {
    var sections = 3
    var rowsPerSection = 3
    var label: LocalizedStringKey = "Cargando…"

    private static let labels = ["Nombre", "Avisos", "Zona horaria", "Recordatorio", "Responsable", "Fecha"]

    var body: some View {
        Form {
            ForEach(0..<sections, id: \.self) { section in
                Section {
                    ForEach(0..<rowsPerSection, id: \.self) { row in
                        LabeledContent(Self.labels[(section + row) % Self.labels.count], value: "Valor actual")
                    }
                } header: {
                    Text("Sección de ajustes")
                }
                .skeleton(label: label)
                .accessibilityHidden(section > 0)
            }
        }
        .scrollDisabled(true)
    }
}

#if DEBUG
#Preview("Esqueletos") {
    NavigationStack {
        List {
            Section("Filas") { SkeletonRows(count: 3) }
            Section("Documento") { SkeletonDocument(paragraphs: 2) }
        }
        .navigationTitle("Cargando")
    }
}

#Preview("Formulario") {
    NavigationStack { SkeletonForm().navigationTitle("Ajustes") }
}
#endif

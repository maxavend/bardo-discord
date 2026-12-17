import SwiftUI

/// Campo de nombre o título para una fila de `Form`/`List` agrupada: sin
/// borde propio (la fila es el campo, como en Ajustes o Recordatorios), botón
/// para borrar mientras se escribe, «Listo» en el teclado y, si se pide, foco
/// automático con todo el texto seleccionado para reemplazar el nombre por
/// defecto de una vez.
struct NameField: View {
    let title: LocalizedStringKey
    @Binding var text: String
    var autofocus = false
    var selectsAllOnFocus = true
    var maxLength: Int? = nil
    /// Foco de quien lo usa (para cerrar el teclado desde fuera); si no, el propio.
    var focus: FocusState<Bool>.Binding? = nil
    var onSubmit: () -> Void = {}

    @FocusState private var ownFocus: Bool
    @State private var selection: TextSelection?

    private var binding: FocusState<Bool>.Binding { focus ?? $ownFocus }
    private var focused: Bool { binding.wrappedValue }

    var body: some View {
        HStack(spacing: 8) {
            TextField(title, text: $text, selection: $selection)
                .focused(binding)
                .submitLabel(.done)
                .textInputAutocapitalization(.sentences)
                .onSubmit(onSubmit)
            if focused && !text.isEmpty {
                Button("Borrar texto", systemImage: "xmark.circle.fill") { text = "" }
                    .labelStyle(.iconOnly)
                    .buttonStyle(.plain)
                    .foregroundStyle(.tertiary)
                    .transition(.opacity)
            }
        }
        .animation(.smooth(duration: 0.15), value: focused && !text.isEmpty)
        .onChange(of: text) { _, value in
            if let maxLength, value.count > maxLength { text = String(value.prefix(maxLength)) }
        }
        .onChange(of: focused) { _, isFocused in
            guard isFocused, selectsAllOnFocus, !text.isEmpty else { return }
            selection = TextSelection(range: text.startIndex..<text.endIndex)
        }
        .task {
            guard autofocus else { return }
            // Tras la animación de la hoja: el teclado sube una sola vez.
            try? await Task.sleep(for: .milliseconds(450))
            binding.wrappedValue = true
        }
    }
}

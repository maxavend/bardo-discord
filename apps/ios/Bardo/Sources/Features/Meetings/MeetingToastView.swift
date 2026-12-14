import SwiftUI

/// Avisos breves de Reuniones al pie de la pantalla («Reunión creada»,
/// «Bloque eliminado · Deshacer»…). Se anuncian a VoiceOver y desaparecen solos.
struct MeetingToastOverlay: ViewModifier {
    @Bindable var store: MeetingsStore
    /// Arriba cuando abajo están los controles de la reunión en curso.
    var edge: VerticalEdge = .bottom
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .overlay(alignment: edge == .top ? .top : .bottom) {
                if let toast = store.toast {
                    MeetingToastBar(toast: toast) {
                        toast.action?()
                        store.toast = nil
                    } dismiss: {
                        if store.toast == toast { store.toast = nil }
                    }
                    .id(toast.id)
                    .padding(.horizontal, 16)
                    .padding(edge == .top ? .top : .bottom, 12)
                    .transition(reduceMotion ? .opacity : .move(edge: edge == .top ? .top : .bottom).combined(with: .opacity))
                }
            }
            .animation(reduceMotion ? nil : .snappy, value: store.toast)
            .sensoryFeedback(trigger: store.toast) { _, new in
                new?.actionTitle != nil ? .warning : nil
            }
    }
}

extension View {
    func meetingToasts(_ store: MeetingsStore, edge: VerticalEdge = .bottom) -> some View {
        modifier(MeetingToastOverlay(store: store, edge: edge))
    }
}

private struct MeetingToastBar: View {
    let toast: MeetingToast
    let act: () -> Void
    let dismiss: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            Text(toast.message)
                .font(.subheadline)
                .frame(maxWidth: .infinity, alignment: .leading)
                .fixedSize(horizontal: false, vertical: true)
            if let title = toast.actionTitle {
                Button(title, action: act)
                    .font(.subheadline.weight(.semibold))
                    .buttonStyle(.borderless)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .glassEffect(.regular, in: .rect(cornerRadius: 18))
        .accessibilityElement(children: .combine)
        .accessibilityAction(named: Text(toast.actionTitle ?? "Cerrar aviso")) {
            toast.actionTitle != nil ? act() : dismiss()
        }
        .task {
            AccessibilityNotification.Announcement(toast.actionTitle.map { "\(toast.message). \($0) disponible." } ?? toast.message).post()
            try? await Task.sleep(for: .seconds(toast.seconds))
            dismiss()
        }
    }
}

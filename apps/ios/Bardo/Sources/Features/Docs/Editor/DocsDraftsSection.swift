import SwiftUI

/// «Borrador sin terminar» y «Cambios sin enviar»: lo que quedó en este
/// dispositivo sin llegar a Bardo (sin conexión, app cerrada a mitad…). Inicio y
/// la biblioteca la colocan; sin nada pendiente no ocupa lugar. Además envía lo
/// pendiente del canal al abrirlo, al volver la conexión y al volver a la app.
///
/// `personal`: nil muestra los dos espacios; true/false, solo ese.
struct DocsDraftsSection: View {
    var personal: Bool? = nil

    @Environment(DocsStore.self) private var docs
    @Environment(ChannelSpace.self) private var space
    @Environment(SessionStore.self) private var session: SessionStore?
    @Environment(Connectivity.self) private var connectivity: Connectivity?
    @Environment(\.scenePhase) private var scenePhase
    @State private var retrying: String?
    @State private var confirmDiscard: DocsOutboxEntry?

    private let outbox = DocsOutbox.shared

    private var scope: String { DocsOutbox.scope(userID: session?.user?.id, channel: space.channel) }

    var body: some View {
        let drafts = outbox.drafts(in: scope, personal: personal)
        let pending = outbox.pendingChanges(in: scope).filter { personal == nil || $0.personal == personal }
        let events = outbox.events
        VStack(alignment: .leading, spacing: 16) {
            ForEach(events) { event in
                eventRow(event)
            }
            if !drafts.isEmpty {
                section("Borrador sin terminar") {
                    ForEach(drafts) { draft in
                        NavigationLink(value: ChannelDestination.newDocument(personal: draft.personal)) {
                            row(title: draft.displayTitle, detail: "Solo tú lo ves, en este dispositivo", systemImage: "doc.badge.ellipsis")
                        }
                        .simultaneousGesture(TapGesture().onEnded { outbox.requestedDraftID = draft.id })
                        .buttonStyle(.plain)
                        .contextMenu {
                            Button("Descartar borrador", systemImage: "trash", role: .destructive) { confirmDiscard = draft }
                        }
                    }
                }
            }
            if !pending.isEmpty {
                section(pending.count == 1 ? "1 cambio sin enviar" : "\(pending.count) cambios sin enviar") {
                    ForEach(pending) { entry in
                        pendingRow(entry)
                    }
                }
            }
        }
        // También convierte las importaciones pendientes del canal (PDF y Word subidos desde Discord).
        .normalizesPendingImports()
        .task(id: scope) { await flush() }
        .onChange(of: connectivity?.isOnline) { _, online in
            if online == true { Task { await flush() } }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await flush() } }
        }
        .confirmationDialog("¿Descartar estos cambios?", isPresented: Binding(
            get: { confirmDiscard != nil },
            set: { if !$0 { confirmDiscard = nil } }
        ), titleVisibility: .visible, presenting: confirmDiscard) { entry in
            Button("Descartar", role: .destructive) { outbox.remove(entry.id, in: scope) }
            Button("Cancelar", role: .cancel) {}
        } message: { entry in
            Text("Lo que escribiste en «\(entry.displayTitle)» no llegó a Bardo. Si lo descartas, no se puede recuperar.")
        }
    }

    private func flush() async {
        guard connectivity?.isOnline != false else { return }
        await outbox.flush(scope: scope, docs: docs)
    }

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(.headline)
                .accessibilityAddTraits(.isHeader)
            content()
        }
    }

    private func row(title: String, detail: String, systemImage: String) -> some View {
        HStack(spacing: 12) {
            Image(systemName: systemImage)
                .font(.title3)
                .foregroundStyle(.tint)
                .frame(width: 32)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.body.weight(.medium))
                    .lineLimit(2)
                Text(detail)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.tertiary)
                .accessibilityHidden(true)
        }
        .padding(12)
        .background(.fill.quaternary, in: .rect(cornerRadius: 14))
        .contentShape(.rect(cornerRadius: 14))
        .accessibilityElement(children: .combine)
    }

    private func pendingRow(_ entry: DocsOutboxEntry) -> some View {
        HStack(spacing: 12) {
            Image(systemName: entry.lastError == nil ? "icloud.and.arrow.up" : "exclamationmark.triangle")
                .font(.title3)
                .foregroundStyle(entry.lastError == nil ? AnyShapeStyle(.tint) : AnyShapeStyle(.orange))
                .frame(width: 32)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(entry.displayTitle)
                    .font(.body.weight(.medium))
                    .lineLimit(2)
                Text(entry.lastError ?? "Se enviará cuando haya conexión.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
            if retrying == entry.id {
                ProgressView()
            } else {
                Menu {
                    Button("Reintentar", systemImage: "arrow.clockwise") { retry(entry) }
                    Button("Descartar", systemImage: "trash", role: .destructive) { confirmDiscard = entry }
                } label: {
                    Image(systemName: "ellipsis.circle")
                        .font(.title3)
                        .frame(width: 44, height: 44)
                        .contentShape(.rect)
                }
                .accessibilityLabel("Opciones de los cambios sin enviar")
            }
        }
        .padding(12)
        .background(.fill.quaternary, in: .rect(cornerRadius: 14))
    }

    private func eventRow(_ event: DocsOutboxEvent) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "doc.on.doc")
                .foregroundStyle(.tint)
                .accessibilityHidden(true)
            Text(event.message)
                .font(.subheadline)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button("Cerrar aviso", systemImage: "xmark") { outbox.dismiss(event) }
                .labelStyle(.iconOnly)
                .buttonStyle(.plain)
                .foregroundStyle(.secondary)
        }
        .padding(12)
        .background(Color.accentColor.opacity(0.1), in: .rect(cornerRadius: 14))
        .accessibilityElement(children: .combine)
    }

    private func retry(_ entry: DocsOutboxEntry) {
        retrying = entry.id
        Task {
            _ = await outbox.retry(entry.id, scope: scope, docs: docs)
            retrying = nil
        }
    }
}

/// `DocsDraftsSection` como sección de una `List` (Inicio y la biblioteca):
/// sin nada pendiente no deja una fila vacía. Lo que la sección hace al abrir
/// el canal (enviar lo pendiente) solo hace falta cuando hay algo pendiente; la
/// conversión de importaciones la pide la lista con `.normalizesPendingImports()`.
struct DocsDraftsListSection: View {
    var personal: Bool? = nil

    @Environment(ChannelSpace.self) private var space
    @Environment(SessionStore.self) private var session: SessionStore?

    private let outbox = DocsOutbox.shared

    var body: some View {
        let scope = DocsOutbox.scope(userID: session?.user?.id, channel: space.channel)
        let hasContent = !outbox.events.isEmpty
            || !outbox.drafts(in: scope, personal: personal).isEmpty
            || outbox.pendingChanges(in: scope).contains { personal == nil || $0.personal == personal }
        if hasContent {
            Section {
                DocsDraftsSection(personal: personal)
                    .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
            }
        }
    }
}

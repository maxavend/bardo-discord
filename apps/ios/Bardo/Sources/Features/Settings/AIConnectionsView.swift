import SwiftUI
import UIKit

/// Conexiones de IA (clientes MCP) de la cuenta: conectar un agente y ver o
/// revocar las herramientas autorizadas. Mismo contenido y textos que la web
/// (web/WebConnectionsDialog.jsx), con la API de la app (GET y DELETE
/// /api/app/connections). Revocar la autorización de este iPhone cierra la
/// sesión. Se empuja en una pila de navegación (Ajustes o Mis servidores).
struct AIConnectionsView: View {
    @Environment(\.bardoAPI) private var api
    @Environment(SessionStore.self) private var session
    @Environment(\.scenePhase) private var scenePhase

    @State private var state: LoadState<[AIConnection]> = .loading
    @State private var refreshFailed = false
    @State private var isLoading = false
    @State private var revoking: String?
    @State private var pendingRevoke: AIConnection?
    @State private var notice: String?
    @State private var revokedCount = 0

    var body: some View {
        List {
            Section {
                Text("Tu agente solo puede trabajar en los canales que ves en Discord.")
                    .foregroundStyle(.secondary)
            }
            MCPSetupSection()
            authorizations
        }
        .navigationTitle("Conexiones de IA")
        .refreshable { await load() }
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("Actualizar conexiones", systemImage: "arrow.clockwise") { Task { await load() } }
                    .disabled(isLoading || revoking != nil)
            }
        }
        .task { await load() }
        // Como la web al volver a la pestaña: la lista se actualiza al volver a la app.
        .onChange(of: scenePhase) { _, phase in
            if phase == .active, revoking == nil { Task { await load() } }
        }
        .confirmationDialog(confirmTitle, isPresented: confirmShown, titleVisibility: .visible, presenting: pendingRevoke) { connection in
            Button(connection.current ? "Revocar y cerrar sesión" : "Revocar", role: .destructive) {
                Task { await revoke(connection) }
            }
        } message: { connection in
            Text(connection.current
                 ? "Este iPhone perderá el acceso a Bardo y tendrás que volver a entrar con Discord."
                 : "\(connection.clientName) dejará de poder usar Bardo hasta que lo vuelvas a autorizar.")
        }
        .sensoryFeedback(.success, trigger: revokedCount)
    }

    // MARK: Herramientas autorizadas

    @ViewBuilder
    private var authorizations: some View {
        Section {
            if let notice {
                Text(notice)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .accessibilityAddTraits(.updatesFrequently)
            }
            switch state {
            case .loading:
                Label {
                    Text("Cargando conexiones…")
                } icon: {
                    ProgressView()
                }
                .foregroundStyle(.secondary)
            case .failed(let error):
                failure(error, hasList: false)
            case .loaded(let connections):
                if refreshFailed {
                    failure(nil, hasList: !connections.isEmpty)
                }
                if connections.isEmpty {
                    Text("Todavía no has conectado ninguna herramienta.")
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(AIConnectionFormat.rows(connections)) { row in
                        ConnectionRow(row: row, revoking: revoking == row.id, busy: isLoading || revoking != nil) {
                            pendingRevoke = row.connection
                        }
                    }
                }
            }
        } header: {
            Text("Herramientas autorizadas")
        }
    }

    @ViewBuilder
    private func failure(_ error: BardoError?, hasList: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label {
                Text(failureText(error, hasList: hasList))
            } icon: {
                Image(systemName: "exclamationmark.triangle")
            }
            .foregroundStyle(.orange)
            Button("Intentar de nuevo") { Task { await load() } }
                .disabled(isLoading)
        }
    }

    private func failureText(_ error: BardoError?, hasList: Bool) -> String {
        if let error, error.status == 429 || error.status == 403 { return error.errorDescription ?? "" }
        return "No pudimos actualizar tus conexiones." + (hasList ? " Se muestra la última lista disponible." : "")
    }

    private var confirmTitle: String {
        guard let pendingRevoke else { return "" }
        return pendingRevoke.current ? "¿Revocar el acceso de este iPhone?" : "¿Revocar \(pendingRevoke.clientName)?"
    }

    private var confirmShown: Binding<Bool> {
        Binding(get: { pendingRevoke != nil }, set: { if !$0 { pendingRevoke = nil } })
    }

    // MARK: Datos

    private func load() async {
        // Durante una revocación no se lee la lista: una respuesta que salió
        // antes del DELETE volvería a mostrar la conexión revocada.
        guard !isLoading, revoking == nil else { return }
        isLoading = true
        defer { isLoading = false }
        do {
            let connections = try await api.connections()
            withAnimation(.smooth) {
                state = .loaded(connections)
                refreshFailed = false
            }
        } catch BardoError.sessionEnded {
            // La sesión ya volvió a la pantalla de inicio («Tu sesión terminó…»).
        } catch {
            if state.value != nil {
                refreshFailed = true
            } else {
                state = .failed(error.asBardoError)
            }
        }
    }

    private func revoke(_ connection: AIConnection) async {
        guard revoking == nil else { return }
        revoking = connection.id
        notice = nil
        defer { revoking = nil }
        do {
            let result = try await api.revokeConnection(id: connection.id)
            remove(connection)
            revokedCount += 1
            if result.current == true || connection.current {
                endThisSession()
                return
            }
            notice = "Se revocó esta conexión de \(connection.clientName)."
        } catch let error as BardoError where error.status == 404 && error.code == "not_found" {
            // Ya no existía: el resultado es el mismo.
            remove(connection)
            if connection.current { endThisSession() } else { notice = "Se revocó esta conexión de \(connection.clientName)." }
        } catch BardoError.sessionEnded {
            // La sesión terminó mientras tanto.
        } catch let error as BardoError where error.status != nil {
            notice = "No se confirmó la revocación de \(connection.clientName). \(error.message ?? "Inténtalo de nuevo.")"
        } catch {
            notice = "No pudimos revocar \(connection.clientName). Inténtalo de nuevo."
        }
    }

    private func remove(_ connection: AIConnection) {
        guard let list = state.value else { return }
        withAnimation(.smooth) { state = .loaded(list.filter { $0.id != connection.id }) }
    }

    private func endThisSession() {
        #if DEBUG || BARDO_DEMO
        if BardoConfig.isDemo {
            session.leaveDemo(reason: "Revocaste el acceso de este iPhone. Vuelve a entrar para seguir usando Bardo.")
            return
        }
        #endif
        session.endRevokedSession()
    }
}

/// Una autorización: cliente, permisos, fechas y «Revocar».
private struct ConnectionRow: View {
    let row: AIConnectionFormat.Row
    let revoking: Bool
    let busy: Bool
    let onRevoke: () -> Void

    var body: some View {
        let connection = row.connection
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(connection.clientName)
                        .font(.headline)
                    if connection.current {
                        Text("Este iPhone")
                            .font(.caption.weight(.semibold))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(.tint.opacity(0.15), in: .capsule)
                            .foregroundStyle(.tint)
                    }
                }
                if !connection.scopes.isEmpty {
                    Text(AIConnectionFormat.scopes(connection))
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                Group {
                    if let created = row.created { Text("Autorizada el \(created)") }
                    if let reference = row.reference { Text("Referencia \(reference)") }
                    if let lastUsed = AIConnectionFormat.date(connection.lastUsedAt) {
                        Text("Último uso el \(lastUsed)")
                    } else {
                        Text("Sin usar todavía")
                    }
                }
                .font(.footnote)
                .foregroundStyle(.secondary)
            }
            Spacer(minLength: 8)
            Button(revoking ? "Revocando…" : "Revocar", role: .destructive, action: onRevoke)
                .buttonStyle(.bordered)
                .controlSize(.small)
                .disabled(busy)
                .accessibilityLabel("Revocar \(connection.clientName)\(row.detail.isEmpty ? "" : " · \(row.detail)")")
        }
        .padding(.vertical, 2)
        .swipeActions(edge: .trailing) {
            Button("Revocar", role: .destructive, action: onRevoke)
                .disabled(busy)
        }
    }
}

/// «Conectar un agente»: elegir el cliente, copiar el prompt o enviarlo al
/// computador, y la configuración manual (URL y comandos).
private struct MCPSetupSection: View {
    @State private var client: MCPSetup.Client = .codex
    @State private var feedback: String?
    @State private var copies = 0

    private var url: String { BardoConfig.mcpURL.absoluteString }
    private var setup: MCPSetup.Setup { MCPSetup.make(client, url: url) }

    var body: some View {
        Section {
            Picker("Elige tu agente", selection: $client) {
                ForEach(MCPSetup.Client.allCases) { client in
                    Text(client.label).tag(client)
                }
            }
            .pickerStyle(.segmented)
            .listRowSeparator(.hidden)
            .onChange(of: client) { feedback = nil }

            Text(MCPSetup.pasteHint(client))
                .font(.subheadline)
                .foregroundStyle(.secondary)

            Button {
                copy(setup.prompt, success: "Prompt copiado. Pégalo en tu agente para continuar.")
            } label: {
                Label("Copiar prompt para mi agente", systemImage: "doc.on.doc")
            }

            // Desde el teléfono, lo habitual es pasar el prompt al computador (AirDrop, Mensajes…).
            ShareLink(item: setup.prompt, subject: Text("Conectar Bardo a mi agente"), preview: SharePreview("Prompt para mi agente")) {
                Label("Enviar el prompt a mi computador", systemImage: "square.and.arrow.up")
            }

            DisclosureGroup("Configuración manual") {
                codeBlock(title: "URL del servidor MCP", code: url, copyLabel: "Copiar URL", success: "URL copiada.")
                if setup.commands.isEmpty {
                    Text(MCPSetup.manualOtherHint)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                } else {
                    codeBlock(title: "Comandos de terminal", code: setup.commands, copyLabel: "Copiar comandos", success: "Comandos copiados.")
                }
                if let followUp = MCPSetup.followUp(client) {
                    Text(LocalizedStringKey(followUp))
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }

            if let feedback {
                Text(feedback)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .accessibilityAddTraits(.updatesFrequently)
            }
        } header: {
            Text("Conectar un agente")
        }
        .sensoryFeedback(.success, trigger: copies)
    }

    private func codeBlock(title: String, code: String, copyLabel: String, success: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(title)
                    .font(.subheadline.weight(.semibold))
                Spacer()
                Button(copyLabel, systemImage: "doc.on.doc") { copy(code, success: success) }
                    .labelStyle(.iconOnly)
                    .buttonStyle(.borderless)
                    .accessibilityLabel(copyLabel)
            }
            Text(code)
                .font(.callout.monospaced())
                .textSelection(.enabled)
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(.quaternary.opacity(0.6), in: .rect(cornerRadius: 10))
        }
        .padding(.vertical, 4)
    }

    private func copy(_ text: String, success: String) {
        UIPasteboard.general.string = text
        feedback = success
        copies += 1
        UIAccessibility.post(notification: .announcement, argument: success)
    }
}

#if DEBUG
#Preview("Conexiones de IA") {
    NavigationStack {
        AIConnectionsView()
    }
    .bardoPreviewEnvironment()
}
#endif

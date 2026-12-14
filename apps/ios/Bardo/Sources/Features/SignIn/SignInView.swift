import AuthenticationServices
import SwiftUI

/// Entrada sin sesión. Una sola acción: continuar con Discord. La identidad
/// siempre es Discord; Bardo no tiene cuentas propias ni ve la contraseña.
struct SignInView: View {
    @Environment(SessionStore.self) private var session
    @Environment(\.webAuthenticationSession) private var webAuthentication
    @Environment(\.openURL) private var openURL

    @State private var error: BardoError?
    @State private var attempts = 0
    @State private var visibleHeight: CGFloat = 0

    private var reason: String? {
        if case .signedOut(let reason) = session.phase { return reason }
        return nil
    }

    private var isSigningIn: Bool { session.phase == .signingIn }

    var body: some View {
        ScrollView {
            VStack(spacing: 28) {
                Spacer(minLength: 24)
                BardoMark()
                    .frame(width: 88, height: 88)
                    .accessibilityHidden(true)

                VStack(spacing: 10) {
                    Text("Bardo")
                        .font(.bardoDisplay(.largeTitle))
                    Text("Documentos, reuniones y tareas de tus canales de Discord.")
                        .font(.title3)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                }

                if let message = error?.errorDescription ?? reason {
                    Label(message, systemImage: error == .cancelled ? "info.circle" : "exclamationmark.triangle")
                        .font(.callout)
                        .foregroundStyle(error == .cancelled ? Color.secondary : Color.orange)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding()
                        .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 14))
                        .transition(.blurReplace)
                        .accessibilityAddTraits(.updatesFrequently)
                }

                Spacer(minLength: 24)
            }
            .frame(maxWidth: 440)
            .padding(.horizontal, 24)
            .frame(maxWidth: .infinity)
            // Centrado en el espacio visible; con texto muy grande, crece y se desplaza.
            .frame(minHeight: visibleHeight)
        }
        .scrollBounceBehavior(.basedOnSize)
        .onGeometryChange(for: CGFloat.self) { proxy in
            proxy.size.height - proxy.safeAreaInsets.top - proxy.safeAreaInsets.bottom
        } action: { height in
            visibleHeight = max(0, height)
        }
        .safeAreaBar(edge: .bottom) {
            VStack(spacing: 14) {
                Button { signIn() } label: {
                    HStack(spacing: 10) {
                        if isSigningIn {
                            ProgressView()
                        } else {
                            DiscordGlyph().frame(width: 22, height: 22)
                        }
                        Text(isSigningIn ? "Esperando a Discord…" : "Continuar con Discord")
                    }
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(.glassProminent)
                .controlSize(.extraLarge)
                .disabled(isSigningIn)
                .sensoryFeedback(.success, trigger: session.user?.id) { _, new in new != nil }
                .sensoryFeedback(.error, trigger: attempts)

                Text("Bardo usa tu cuenta de Discord y nunca ve tu contraseña.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)

                // Sin las cookies del navegador: Discord vuelve a pedir la cuenta.
                if !BardoConfig.isDemo {
                    Button("Usar otra cuenta de Discord") { signIn(otherAccount: true) }
                        .font(.footnote.weight(.semibold))
                        .disabled(isSigningIn)
                        .accessibilityHint("Inicia sesión sin la cuenta guardada en el navegador")
                }
            }
            .frame(maxWidth: 440)
            .padding(.horizontal, 24)
            .padding(.bottom, 8)
        }
        .animation(.smooth, value: error)
    }

    private func signIn(otherAccount: Bool = false) {
        error = nil
        #if DEBUG || BARDO_DEMO
        // En la demo no hay Discord: se vuelve a entrar con la persona de ejemplo.
        if BardoConfig.isDemo {
            session.enterDemo(user: DemoBardoAPI.user)
            return
        }
        #endif
        Task {
            do {
                try await session.signIn(using: webAuthentication, otherAccount: otherAccount)
            } catch let failure as BardoError {
                error = failure
                if failure != .cancelled { attempts += 1 }
            } catch {
                self.error = .unexpected
                attempts += 1
            }
        }
    }
}

#Preview {
    SignInView()
        .environment(SessionStore())
}

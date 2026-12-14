import SwiftUI

extension View {
    /// Monta la grabadora de toda la app (una vez, en la raíz con sesión): la
    /// hoja de grabar y revisar, el dock flotante mientras se graba, los avisos,
    /// las órdenes de Siri o el Centro de control y los audios abiertos desde
    /// otras apps. Tras guardar una
    /// grabación lleva a la pestaña Voz del canal abierto.
    func voiceRecorderHost() -> some View {
        modifier(VoiceRecorderHost())
    }

    /// En el TabView de un canal: la grabación en curso como accesorio inferior
    /// (iOS 26.1+), como el mini reproductor de Música. Hay un solo accesorio
    /// por TabView: sin grabación, `offline` muestra ahí «Sin conexión · Mostrando
    /// lo último guardado» (antes de iOS 26.1, como franja bajo la barra).
    func voiceRecordingAccessory(offline: Bool = false) -> some View {
        modifier(VoiceRecordingAccessory(offline: offline))
    }
}

private struct VoiceRecorderHost: ViewModifier {
    @Environment(VoiceLibrary.self) private var library
    @Environment(ChannelRouter.self) private var router: ChannelRouter?

    func body(content: Content) -> some View {
        content
            .sheet(isPresented: sheet) {
                VoiceRecorderSheet()
            }
            .safeAreaInset(edge: .bottom) {
                if showsFloatingDock {
                    VoiceRecordingDock()
                        .padding(.horizontal)
                        .padding(.bottom, 4)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
            .animation(.smooth, value: showsFloatingDock)
            .onAppear { library.registerHost() }
            .onDisappear { library.unregisterHost() }
            .onChange(of: library.libraryRequest) {
                // «Grabación guardada»: como la web (#voice), a la biblioteca.
                if let router, router.current != nil { router.tab = .voice }
            }
            // «Abrir en Bardo» o Compartir desde Archivos, Notas de voz o WhatsApp:
            // RootView.onOpenURL pasa los archivos a `VoiceLibrary.importOpenedFile`.
            // Atajos, Siri y bardo-ios://new/voice-note: Voz empieza a grabar.
            .onChange(of: router?.requestedAction, initial: true) { _, action in
                guard action == .recordVoiceNote, let router else { return }
                router.requestedAction = nil
                library.recorder.perform(.start)
            }
            .voiceNotices()
    }

    private var sheet: Binding<Bool> {
        Binding(
            get: { library.recorder.presentation == .host && library.recorder.isSheetPresented },
            set: { if !$0 { library.recorder.dismiss() } }
        )
    }

    /// Sin accesorio de pestañas (fuera de un canal o antes de iOS 26.1).
    private var showsFloatingDock: Bool {
        let recorder = library.recorder!
        let pending = recorder.isCapturing || recorder.stage == .review
        return pending && !recorder.isSheetPresented && recorder.presentation == .host && library.accessoryCount == 0
    }
}

private struct VoiceRecordingAccessory: ViewModifier {
    var offline = false

    @Environment(VoiceLibrary.self) private var library

    func body(content: Content) -> some View {
        if #available(iOS 26.1, *) {
            content
                .tabViewBottomAccessory(isEnabled: isRecording || offline) {
                    if isRecording {
                        VoiceRecordingDock(compact: true)
                    } else {
                        OfflineStatusLine()
                    }
                }
                .onAppear { library.registerAccessory() }
                .onDisappear { library.unregisterAccessory() }
        } else {
            content.safeAreaInset(edge: .top, spacing: 0) {
                if offline {
                    OfflineStatusLine()
                        .padding(.vertical, 6)
                        .background(.bar)
                }
            }
        }
    }

    private var isRecording: Bool {
        let recorder = library.recorder!
        return (recorder.isCapturing || recorder.stage == .review) && recorder.presentation == .host
    }
}

/// La grabación en curso, siempre a mano: estado, reloj y Pausar/Detener.
/// Tocarlo vuelve a abrir la grabadora. Con una revisión pendiente muestra
/// «Revisar grabación».
struct VoiceRecordingDock: View {
    var compact = false

    @Environment(VoiceLibrary.self) private var library
    @Environment(\.tabViewBottomAccessoryPlacement) private var placement

    private var recorder: VoiceRecorder { library.recorder }

    var body: some View {
        Group {
            if recorder.stage == .review {
                Button {
                    recorder.isSheetPresented = true
                } label: {
                    Label("Revisar grabación", systemImage: "waveform.badge.checkmark")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.plain)
                .padding(.horizontal, 16)
                .padding(.vertical, compact ? 0 : 12)
            } else {
                HStack(spacing: 10) {
                    Button {
                        recorder.isSheetPresented = true
                    } label: {
                        HStack(spacing: 8) {
                            Circle()
                                .fill(recorder.stage == .paused ? Color.secondary : Color.red)
                                .frame(width: 8, height: 8)
                            Text(status)
                                .font(.subheadline.weight(.medium))
                            Text(VoiceFormat.clock(seconds: recorder.engine.elapsed))
                                .font(.subheadline.monospacedDigit())
                            if placement != .inline {
                                Text(recorder.engine.inputName)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }
                            Spacer(minLength: 0)
                        }
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Grabación en curso, \(status), \(VoiceFormat.clock(seconds: recorder.engine.elapsed))")
                    .accessibilityHint("Abre la grabadora")
                    Button {
                        recorder.togglePause()
                    } label: {
                        Image(systemName: recorder.stage == .paused ? "play.fill" : "pause.fill")
                            .frame(width: 32, height: 32)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(recorder.stage == .paused ? "Reanudar grabación" : "Pausar grabación")
                    Button {
                        Task { await recorder.stop() }
                    } label: {
                        Image(systemName: "stop.fill")
                            .foregroundStyle(.red)
                            .frame(width: 32, height: 32)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Detener grabación")
                }
                .disabled(recorder.stage == .finishing)
                .padding(.horizontal, 16)
                .padding(.vertical, compact ? 0 : 10)
            }
        }
        .modifier(DockBackground(compact: compact))
    }

    private var status: String {
        switch recorder.stage {
        case .paused: "En pausa"
        case .finishing: "Finalizando…"
        default: "Grabando"
        }
    }
}

/// Fuera del accesorio, el dock lleva su propio vidrio.
private struct DockBackground: ViewModifier {
    let compact: Bool

    func body(content: Content) -> some View {
        if compact {
            content
        } else {
            content.glassEffect(.regular.interactive(), in: .capsule)
        }
    }
}

/// Botón «Grabar audio» para las barras de Inicio, Reuniones o Tareas (el
/// disparador global de la web). Si ya hay una grabación, la muestra.
struct VoiceRecordButton: View {
    @Environment(VoiceLibrary.self) private var library

    var body: some View {
        Button {
            library.recorder.begin()
        } label: {
            Label("Grabar audio", systemImage: library.recorder.isCapturing ? "record.circle" : "mic")
        }
        .accessibilityHint("Abre la grabadora de notas de voz")
    }
}

import SwiftUI

/// Tono de los indicadores expresivos (el «spaghetti» y la forma que muta):
/// el acento de Bardo, aviso (quedan 5 min o pausa), peligro (tiempo cumplido)
/// o completado. A más urgencia, onda más corta y más rápida, como en la web.
nonisolated enum ExpressiveTone: Hashable, Sendable {
    case accent, warning, danger, success

    var style: AnyShapeStyle {
        switch self {
        case .accent: AnyShapeStyle(.tint)
        case .warning: AnyShapeStyle(.orange)
        case .danger: AnyShapeStyle(.red)
        case .success: AnyShapeStyle(.green)
        }
    }
}

/// Progreso ondulado de Material 3 Expressive, port de
/// `activity-app/src/planner/MaterialWavyProgress.jsx`: una onda senoidal que
/// viaja, con una envolvente cúbica que la ancla al centro en ambos extremos
/// (puntas redondeadas), la pista gris después de la punta y un punto de
/// parada al final. En pausa la amplitud baja a cero y queda una línea recta;
/// con «Reducir movimiento» es una barra recta y quieta.
///
/// La onda se dibuja con `TimelineView(.animation)`, que se detiene en pausa,
/// fuera de pantalla, con la app en segundo plano o con «Reducir movimiento».
struct WavyProgress: View {
    nonisolated enum Orientation: Sendable { case vertical, horizontal }

    /// Avance de 0 a 1.
    var value: Double
    var orientation: Orientation = .vertical
    var tone: ExpressiveTone = .accent
    var isPaused = false
    var showsStopDot = true
    var lineWidth: CGFloat = 4.5
    var wavelength: CGFloat = 72
    var amplitude: CGFloat = 3.5
    var accessibilityLabel: Text = Text("Avance del bloque")

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @State private var clock = WavePhaseClock()
    @State private var isVisible = true

    /// Grosor del eje transversal (20 px en la web).
    static let thickness: CGFloat = 20

    private var clamped: Double { min(1, max(0, value)) }

    /// Onda más corta cuanto más urgente (36 / 48 / 72 px en la web).
    private var effectiveWavelength: CGFloat {
        switch tone {
        case .danger: 36
        case .warning: 48
        default: wavelength
        }
    }

    /// Un ciclo completo de la onda: 0,8 s / 1,4 s / 2,8 s.
    private var cycleDuration: Double {
        switch tone {
        case .danger: 0.8
        case .warning: 1.4
        default: 2.8
        }
    }

    private var isStill: Bool { reduceMotion || isPaused }
    private var timelinePaused: Bool { isStill || !isVisible || scenePhase != .active }
    private var targetAmplitude: CGFloat { isStill ? 0 : amplitude }

    var body: some View {
        TimelineView(.animation(minimumInterval: nil, paused: timelinePaused)) { context in
            let phase = clock.phase(at: context.date, running: !timelinePaused, cycle: cycleDuration)
            ZStack {
                WavyTrackShape(fraction: clamped, orientation: orientation)
                    .stroke(.quaternary, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
                if showsStopDot && clamped < 0.94 {
                    WavyStopDotShape(orientation: orientation, radius: lineWidth / 2)
                        .fill(.tertiary)
                        .transition(.opacity)
                }
                WavyWaveShape(fraction: clamped, amplitude: targetAmplitude, phase: phase,
                              wavelength: effectiveWavelength, orientation: orientation)
                    .stroke(tone.style, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round, lineJoin: .round))
            }
        }
        // El relleno avanza de forma continua y la onda se aplana al pausar,
        // igual que el suavizado exponencial de la web (≈ 0,5 s y ≈ 0,4 s).
        .animation(reduceMotion ? nil : .smooth(duration: 0.5), value: clamped)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.4), value: targetAmplitude)
        .animation(.easeInOut(duration: 0.3), value: tone)
        .frame(width: orientation == .vertical ? Self.thickness : nil,
               height: orientation == .horizontal ? Self.thickness : nil)
        .onAppear { isVisible = true }
        .onDisappear { isVisible = false }
        .onScrollVisibilityChange(threshold: 0.01) { isVisible = $0 }
        .accessibilityElement()
        .accessibilityLabel(accessibilityLabel)
        .accessibilityValue("\(Int((clamped * 100).rounded())) % del bloque")
        .accessibilityAddTraits(.updatesFrequently)
    }
}

/// Fase angular de la onda, acumulada cuadro a cuadro para que no salte al
/// cambiar de tono ni al reanudar (el paso se limita a 64 ms, como en la web).
/// No es observable a propósito: solo la lee el cuerpo del `TimelineView`.
@MainActor
final class WavePhaseClock {
    private var angle: Double = 0
    private var last: Date?

    func phase(at date: Date, running: Bool, cycle: Double) -> Double {
        defer { last = date }
        guard running, let last else { return angle }
        let delta = min(0.064, max(0, date.timeIntervalSince(last)))
        angle = (angle + 2 * .pi * delta / cycle).truncatingRemainder(dividingBy: 2 * .pi)
        return angle
    }
}

// MARK: Geometría

/// Coordenadas «a lo largo» y «a lo ancho» de la pista, para dibujar una sola
/// vez y servir a las dos orientaciones.
private nonisolated struct WavyAxis {
    let rect: CGRect
    let orientation: WavyProgress.Orientation

    var length: CGFloat { orientation == .vertical ? rect.height : rect.width }
    var center: CGFloat { orientation == .vertical ? rect.midX : rect.midY }

    func point(along: CGFloat, across: CGFloat) -> CGPoint {
        orientation == .vertical
            ? CGPoint(x: across, y: rect.minY + along)
            : CGPoint(x: rect.minX + along, y: across)
    }

    /// Largo del tramo activo: nunca menos de 16 px, como en la web.
    func activeLength(_ fraction: Double) -> CGFloat {
        min(length, max(16, CGFloat(fraction) * length))
    }
}

/// La pista que queda después de la punta.
nonisolated struct WavyTrackShape: Shape {
    var fraction: Double
    var orientation: WavyProgress.Orientation

    var animatableData: Double {
        get { fraction }
        set { fraction = newValue }
    }

    func path(in rect: CGRect) -> Path {
        let axis = WavyAxis(rect: rect, orientation: orientation)
        let start = axis.activeLength(fraction)
        var path = Path()
        guard start < axis.length else { return path }
        path.move(to: axis.point(along: start, across: axis.center))
        path.addLine(to: axis.point(along: axis.length, across: axis.center))
        return path
    }
}

/// El punto de parada al final de la pista.
nonisolated struct WavyStopDotShape: Shape {
    var orientation: WavyProgress.Orientation
    var radius: CGFloat

    func path(in rect: CGRect) -> Path {
        let axis = WavyAxis(rect: rect, orientation: orientation)
        let center = axis.point(along: max(0, axis.length - 1), across: axis.center)
        return Path(ellipseIn: CGRect(x: center.x - radius, y: center.y - radius, width: radius * 2, height: radius * 2))
    }
}

/// El tramo activo: senoide viajera con envolvente que vale cero en ambos extremos.
nonisolated struct WavyWaveShape: Shape {
    var fraction: Double
    var amplitude: CGFloat
    var phase: Double
    var wavelength: CGFloat
    var orientation: WavyProgress.Orientation

    var animatableData: AnimatablePair<Double, CGFloat> {
        get { AnimatablePair(fraction, amplitude) }
        set {
            fraction = newValue.first
            amplitude = newValue.second
        }
    }

    func path(in rect: CGRect) -> Path {
        let axis = WavyAxis(rect: rect, orientation: orientation)
        let length = axis.activeLength(fraction)
        var path = Path()
        guard length > 2 else { return path }
        let center = axis.center
        path.move(to: axis.point(along: 0, across: center))

        // Sin amplitud (pausa o «Reducir movimiento»): trazo recto exacto.
        guard amplitude > 0.02 else {
            path.addLine(to: axis.point(along: length, across: center))
            return path
        }

        let step: CGFloat = 3
        let dampZone = min(28, length * 0.35)
        let count = Int((length / step).rounded(.up))
        for index in 1...max(1, count) {
            let along = min(length, CGFloat(index) * step)
            let inFactor = dampZone > 0 ? min(1, along / dampZone) : 1
            let outFactor = dampZone > 0 ? min(1, (length - along) / dampZone) : 1
            // Smoothstep (3x² − 2x³) en la entrada y en la punta.
            let easeIn = inFactor * inFactor * (3 - 2 * inFactor)
            let easeOut = outFactor * outFactor * (3 - 2 * outFactor)
            let angle = 2 * Double.pi * Double(along) / Double(wavelength) + phase
            let across = center + amplitude * easeIn * easeOut * CGFloat(sin(angle))
            path.addLine(to: axis.point(along: along, across: across))
        }
        // La punta cae justo en el centro de la pista.
        path.addLine(to: axis.point(along: length, across: center))
        return path
    }
}

#Preview("Progreso ondulado") {
    VStack(spacing: 32) {
        HStack(spacing: 32) {
            WavyProgress(value: 0.35)
            WavyProgress(value: 0.8, tone: .warning)
            WavyProgress(value: 1, tone: .danger)
            WavyProgress(value: 0.5, isPaused: true)
        }
        .frame(height: 220)
        WavyProgress(value: 0.6, orientation: .horizontal)
            .frame(width: 260)
    }
    .padding()
    .tint(.purple)
}

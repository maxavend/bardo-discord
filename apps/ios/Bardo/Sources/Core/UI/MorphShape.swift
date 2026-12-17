import SwiftUI

/// Forma que muta de Material 3 Expressive, port de
/// `activity-app/src/planner/MaterialMorphShape.jsx`: un círculo que pasa por
/// una estrella de cinco puntas, un guijarro y un festón, mientras gira. Todas
/// las formas usan los mismos 16 segmentos cúbicos, así que se interpolan sin
/// saltos. Más urgente el tono, más rápido muta y gira. En pausa se congela;
/// con «Reducir movimiento» es un punto quieto.
struct MorphShape: View {
    var size: CGFloat = 14
    var tone: ExpressiveTone = .accent
    var isPaused = false

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @State private var clock = MorphClock()
    @State private var isVisible = true

    /// Una vuelta completa por las cuatro formas: 8 s / 3,2 s / 1,6 s.
    private var morphDuration: Double {
        switch tone {
        case .danger: 1.6
        case .warning: 3.2
        default: 8
        }
    }

    /// Una rotación completa: 16 s / 6 s / 3 s.
    private var rotationDuration: Double {
        switch tone {
        case .danger: 3
        case .warning: 6
        default: 16
        }
    }

    private var timelinePaused: Bool { reduceMotion || isPaused || !isVisible || scenePhase != .active }

    var body: some View {
        Group {
            if reduceMotion {
                Circle()
                    .fill(tone.style)
                    .padding(size * 4 / 32)
            } else {
                TimelineView(.animation(minimumInterval: nil, paused: timelinePaused)) { context in
                    let frame = clock.frame(at: context.date, running: !timelinePaused,
                                            morphDuration: morphDuration, rotationDuration: rotationDuration)
                    MorphBlobShape(numbers: MorphGeometry.numbers(phase: frame.phase))
                        .fill(tone.style)
                        .rotationEffect(.degrees(frame.rotation))
                }
            }
        }
        .frame(width: size, height: size)
        .animation(.easeInOut(duration: 0.3), value: tone)
        .onAppear { isVisible = true }
        .onDisappear { isVisible = false }
        .onScrollVisibilityChange(threshold: 0.01) { isVisible = $0 }
        .accessibilityHidden(true)
    }
}

/// Fase de la mutación (0..<4, una unidad por forma) y ángulo de giro,
/// acumulados cuadro a cuadro (paso máximo de 64 ms, como en la web).
@MainActor
final class MorphClock {
    private var phase: Double = 0
    private var rotation: Double = 0
    private var last: Date?

    func frame(at date: Date, running: Bool, morphDuration: Double, rotationDuration: Double) -> (phase: Double, rotation: Double) {
        defer { last = date }
        guard running, let last else { return (phase, rotation) }
        let delta = min(0.064, max(0, date.timeIntervalSince(last)))
        phase = (phase + delta / morphDuration * 4).truncatingRemainder(dividingBy: 4)
        rotation = (rotation + 360 * delta / rotationDuration).truncatingRemainder(dividingBy: 360)
        return (phase, rotation)
    }
}

// MARK: Geometría

/// Las formas, en una caja de 32 × 32 como el `viewBox` de la web: 2 números
/// del punto inicial y 16 segmentos cúbicos de 6 números cada uno.
nonisolated enum MorphGeometry {
    static let segments = 16

    static let circle = shape { _ in 12 }
    static let fivePoint = shape { 11.5 + 2.8 * cos(5 * $0 - .pi / 2) }
    static let pebble = shape { 11.5 + 3.4 * cos(2 * $0 - 0.7) }
    static let scallop = shape { 11.2 + 2.4 * cos(8 * $0) }

    /// círculo → estrella → guijarro → festón → círculo.
    static let sequence: [[Double]] = [circle, fivePoint, pebble, scallop, circle]

    /// La forma para una fase de 0 a 4, con la curva de la web
    /// (cubic-bezier(0.77, 0, 0.175, 1)) dentro de cada tramo.
    static func numbers(phase: Double) -> [Double] {
        let wrapped = max(0, min(3.999_999, phase))
        let index = Int(wrapped)
        let progress = easing(wrapped - Double(index))
        let from = sequence[index]
        let to = sequence[index + 1]
        return zip(from, to).map { $0 + ($1 - $0) * progress }
    }

    private static func shape(_ radius: (Double) -> Double) -> [Double] {
        let cx = 16.0, cy = 16.0
        let deltaTheta = 2 * Double.pi / Double(segments)
        var points: [(x: Double, y: Double)] = []
        var tangents: [(x: Double, y: Double)] = []
        for index in 0..<segments {
            let theta = Double(index) * deltaTheta
            let r = radius(theta)
            points.append((cx + r * cos(theta), cy + r * sin(theta)))
            let derivative = (radius(theta + 0.01) - radius(theta - 0.01)) / 0.02
            let scale = deltaTheta / 3
            tangents.append(((derivative * cos(theta) - r * sin(theta)) * scale,
                             (derivative * sin(theta) + r * cos(theta)) * scale))
        }
        var numbers = [points[0].x, points[0].y]
        for index in 0..<segments {
            let next = (index + 1) % segments
            numbers += [
                points[index].x + tangents[index].x, points[index].y + tangents[index].y,
                points[next].x - tangents[next].x, points[next].y - tangents[next].y,
                points[next].x, points[next].y,
            ]
        }
        return numbers
    }

    /// cubic-bezier(0.77, 0, 0.175, 1) resuelto con Newton-Raphson, como en la web.
    static func easing(_ progress: Double) -> Double {
        let x1 = 0.77, y1 = 0.0, x2 = 0.175, y2 = 1.0
        func curveX(_ t: Double) -> Double { ((1 - 3 * x2 + 3 * x1) * t * t * t) + ((3 * x2 - 6 * x1) * t * t) + (3 * x1 * t) }
        func curveY(_ t: Double) -> Double { ((1 - 3 * y2 + 3 * y1) * t * t * t) + ((3 * y2 - 6 * y1) * t * t) + (3 * y1 * t) }
        func derivativeX(_ t: Double) -> Double { (3 * (1 - 3 * x2 + 3 * x1) * t * t) + (2 * (3 * x2 - 6 * x1) * t) + (3 * x1) }
        var t = progress
        for _ in 0..<5 {
            let derivative = derivativeX(t)
            if abs(derivative) < 0.0001 { break }
            t -= (curveX(t) - progress) / derivative
        }
        return curveY(min(1, max(0, t)))
    }
}

/// Dibuja una forma de `MorphGeometry` escalada al rectángulo.
nonisolated struct MorphBlobShape: Shape {
    var numbers: [Double]

    func path(in rect: CGRect) -> Path {
        var path = Path()
        guard numbers.count >= 2 + MorphGeometry.segments * 6 else { return path }
        let scale = min(rect.width, rect.height) / 32
        let origin = CGPoint(x: rect.midX - 16 * scale, y: rect.midY - 16 * scale)
        func point(_ index: Int) -> CGPoint {
            CGPoint(x: origin.x + numbers[index] * scale, y: origin.y + numbers[index + 1] * scale)
        }
        path.move(to: point(0))
        var cursor = 2
        for _ in 0..<MorphGeometry.segments {
            path.addCurve(to: point(cursor + 4), control1: point(cursor), control2: point(cursor + 2))
            cursor += 6
        }
        path.closeSubpath()
        return path
    }
}

#Preview("Forma que muta") {
    HStack(spacing: 24) {
        MorphShape(size: 18)
        MorphShape(size: 18, tone: .warning)
        MorphShape(size: 18, tone: .danger)
        MorphShape(size: 18, isPaused: true)
    }
    .padding()
    .tint(.purple)
}

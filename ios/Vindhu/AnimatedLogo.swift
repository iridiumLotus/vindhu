import SwiftUI

/// The app icon opening like a flower while the app starts: five equal hearts grow out of the middle
/// together. Then it loops for as long as it's on screen: two heartbeats, the flower folds, turns by
/// one heart and opens again. Same timeline as Android's AnimatedLogo.kt.
///
/// The five hearts always share one size, one turn and one moment: no heart leads or stands apart.
/// With Reduce Motion on, the finished flower fades in and stays still.
///
/// Shapes and colours are the app icon's, in its units: the circle shows the middle 72 of its 108.
/// The default size matches the launch screen's circle (LaunchCircle, 192 pt).
struct AnimatedLogo: View {
    var size: CGFloat = 192
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var start = Date()
    @State private var shown = false

    var body: some View {
        ZStack {
            Canvas { context, area in Self.circle(context, area) }
            if reduceMotion {
                Canvas { context, area in Self.flower(context, area, LogoPose(length: 1, width: 1, turn: 0)) }
                    .opacity(shown ? 1 : 0)
                    .onAppear { withAnimation(.easeOut(duration: 0.3)) { shown = true } }
            } else {
                TimelineView(.animation) { timeline in
                    let pose = LogoPose.at(ms: timeline.date.timeIntervalSince(start) * 1000)
                    Canvas { context, area in Self.flower(context, area, pose) }
                }
            }
        }
        .frame(width: size, height: size)
        .accessibilityElement()
        .accessibilityLabel("Vindhu")
    }

    /// The icon's background as a circle: the same picture as the launch screen's.
    private static func circle(_ context: GraphicsContext, _ area: CGSize) {
        let u = area.width / 72
        let disc = Path(ellipseIn: CGRect(origin: .zero, size: area))
        context.fill(disc, with: .linearGradient(
            Gradient(stops: [
                .init(color: Color(hex: 0x3A22A0), location: 0),
                .init(color: Color(hex: 0x7A2A98), location: 0.46),
                .init(color: Color(hex: 0xC02A78), location: 1),
            ]),
            startPoint: CGPoint(x: 2 * u, y: -2 * u), endPoint: CGPoint(x: 70 * u, y: 74 * u)))
        context.fill(disc, with: .radialGradient(
            Gradient(colors: [Color(hex: 0x7C5CF0).opacity(0.38), Color(hex: 0x7C5CF0).opacity(0)]),
            center: CGPoint(x: 16 * u, y: 8 * u), startRadius: 0, endRadius: 46 * u))
    }

    private static func flower(_ context: GraphicsContext, _ area: CGSize, _ pose: LogoPose) {
        guard pose.length > 0 else { return }
        let u = area.width / 72
        for i in 0..<5 {
            var heartContext = context
            heartContext.translateBy(x: area.width / 2, y: area.height / 2)
            heartContext.rotate(by: .degrees(pose.turn + 72 * Double(i)))
            heartContext.scaleBy(x: pose.width * u, y: pose.length * u)
            heartContext.fill(heart, with: .linearGradient(heartFill, startPoint: CGPoint(x: 0, y: -5), endPoint: CGPoint(x: 0, y: -26)))
        }
    }

    /// Pink towards the middle of the flower, white at the rim.
    private static let heartFill = Gradient(stops: [
        .init(color: Color(hex: 0xFF86B8), location: 0),
        .init(color: Color(hex: 0xFFD0E2), location: 0.5),
        .init(color: .white, location: 0.95),
    ])

    /// One heart, pointing up, around the middle of the flower (0,0), in icon units.
    private static let heart: Path = {
        var path = Path()
        path.move(to: CGPoint(x: 0, y: -22.88))
        for c in curves {
            path.addCurve(to: CGPoint(x: c.4, y: c.5), control1: CGPoint(x: c.0, y: c.1), control2: CGPoint(x: c.2, y: c.3))
        }
        path.closeSubpath()
        return path
    }()

    /// Its Bézier curves: control point 1, control point 2, end point.
    private static let curves: [(Double, Double, Double, Double, Double, Double)] = [
        (0.067, -22.88, 0.183, -22.92, 0.243, -23.004),
        (0.367, -23.176, 0.429, -23.42, 0.519, -23.613),
        (0.673, -23.947, 0.842, -24.275, 1.03, -24.591),
        (2.26, -26.663, 4.159, -27.923, 6.642, -27.539),
        (8.257, -27.29, 9.53, -26.268, 10.284, -24.84),
        (10.684, -24.085, 10.923, -23.251, 11.055, -22.409),
        (11.215, -21.383, 11.194, -20.346, 10.965, -19.333),
        (10.097, -15.484, 6.11, -11.416, 3.574, -8.541),
        (3.024, -7.919, 2.478, -7.294, 1.944, -6.659),
        (1.637, -6.295, 1.214, -5.628, 0.763, -5.369),
        (0.637, -5.297, 0.501, -5.237, 0.359, -5.204),
        (0.241, -5.177, 0.121, -5.161, 0, -5.161),
        (-0.121, -5.161, -0.241, -5.177, -0.359, -5.204),
        (-0.501, -5.237, -0.637, -5.297, -0.763, -5.369),
        (-1.214, -5.628, -1.637, -6.295, -1.944, -6.659),
        (-2.478, -7.294, -3.024, -7.919, -3.574, -8.541),
        (-6.11, -11.416, -10.097, -15.484, -10.965, -19.333),
        (-11.194, -20.346, -11.215, -21.383, -11.055, -22.409),
        (-10.923, -23.251, -10.684, -24.085, -10.284, -24.84),
        (-9.53, -26.268, -8.257, -27.29, -6.642, -27.539),
        (-4.159, -27.923, -2.26, -26.663, -1.03, -24.591),
        (-0.842, -24.275, -0.673, -23.947, -0.519, -23.613),
        (-0.429, -23.42, -0.367, -23.176, -0.243, -23.004),
        (-0.183, -22.92, -0.067, -22.88, 0, -22.88),
    ]
}

/// How all five hearts stand at one moment: how long and wide they are (1 = the icon) and the flower's turn.
struct LogoPose {
    var length: Double
    var width: Double
    var turn: Double

    private static let introMs: Double = 1100
    private static let loopMs: Double = 3600

    static func at(ms: Double) -> LogoPose {
        if ms < introMs {
            let length = easeOutBack(smooth(clamp01(ms / 1000)))
            let width = length * (0.65 + 0.35 * smooth(clamp01((ms - 100) / 800)))
            return LogoPose(length: length, width: width, turn: -72 * (1 - smooth(clamp01(ms / introMs))))
        }
        let u = (ms - introMs).truncatingRemainder(dividingBy: loopMs)
        let beat = 1 + 0.07 * pulse(u, 450, 300) + 0.05 * pulse(u, 770, 380)
        // 0 = open, 1 = folded.
        let fold = u < 2300 ? easeInOut(clamp01((u - 1700) / 600)) : 1 - easeOutBack(smooth(clamp01((u - 2300) / 900)))
        // A fifth of a turn looks the same at rest: no jump between loops.
        return LogoPose(length: beat * (1 - 0.45 * fold), width: beat * (1 - 0.62 * fold),
                        turn: 72 * easeInOut(clamp01((u - 1700) / 1500)))
    }

    private static func clamp01(_ x: Double) -> Double { min(max(x, 0), 1) }

    private static func smooth(_ x: Double) -> Double { x * x * (3 - 2 * x) }

    private static func easeInOut(_ x: Double) -> Double {
        let y = -2 * x + 2
        return x < 0.5 ? 4 * x * x * x : 1 - y * y * y / 2
    }

    /// Ease-out with a small overshoot.
    private static func easeOutBack(_ x: Double) -> Double {
        let c = 1.25, y = x - 1
        return 1 + (c + 1) * y * y * y + c * y * y
    }

    /// 0 -> 1 -> 0 over `duration` from `start`.
    private static func pulse(_ u: Double, _ start: Double, _ duration: Double) -> Double {
        let x = (u - start) / duration
        guard x > 0, x < 1 else { return 0 }
        let y = sin(Double.pi * x)
        return y * y
    }
}

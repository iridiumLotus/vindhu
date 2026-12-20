import SwiftUI

/// The app icon assembling itself while the app starts: the heart appears and the blossoms bloom one
/// by one up its right side. Then it loops for as long as it's on screen: the whole heart fills with
/// flowers, the right half turns solid (the icon mirrored), it fills again, and the left half turns
/// solid (the icon again). Same timeline as Android's AnimatedLogo.kt.
///
/// The pieces (Assets.xcassets/Logo) are cut from the icon artwork; positions are in that artwork's
/// pixels (547 x 450). The default size matches the launch screen's circle (LaunchCircle, 192 pt).
struct AnimatedLogo: View {
    var size: CGFloat = 192
    @State private var start = Date()

    private struct Piece {
        let name: String
        let x: CGFloat, y: CGFloat, w: CGFloat, h: CGFloat
        let cx: CGFloat, cy: CGFloat
        /// Whole blossoms turn; the ones cut off by the heart's edge don't.
        var whole = true
        /// Gets a mirror image on the left half (not the tip blossom, which sits on the centre line).
        var mirrored = true
        /// The piece's own centre, as an anchor for scaling and rotating it.
        var anchor: UnitPoint { UnitPoint(x: (cx - x) / w, y: (cy - y) / h) }
    }

    private static let markW: CGFloat = 547
    private static let markH: CGFloat = 450
    private static let introMs: Double = 1500

    private static let heart = Piece(name: "LogoHeart", x: 0, y: 0, w: 419, h: 422, cx: 209.5, cy: 211.0)
    /// Bottom to top, so they bloom up the heart's right side.
    private static let blossoms = [
        Piece(name: "LogoBlossom0", x: 226, y: 322, w: 133, h: 128, cx: 292.5, cy: 386.0, whole: true, mirrored: false),
        Piece(name: "LogoBlossom1", x: 306, y: 221, w: 135, h: 129, cx: 373.5, cy: 285.5, whole: true, mirrored: true),
        Piece(name: "LogoBlossom2", x: 376, y: 128, w: 134, h: 130, cx: 443.0, cy: 193.0, whole: true, mirrored: true),
        Piece(name: "LogoBlossom3", x: 451, y: 70, w: 96, h: 91, cx: 499.0, cy: 115.5, whole: true, mirrored: true),
        Piece(name: "LogoBlossom4", x: 329, y: 4, w: 137, h: 129, cx: 397.5, cy: 68.5, whole: true, mirrored: true),
        Piece(name: "LogoBlossom5", x: 445, y: 13, w: 72, h: 72, cx: 481.0, cy: 49.0, whole: false, mirrored: true),
    ]
    /// Whole blossoms with their purple outline and centre, used to fill the flower heart (drawn on top, so they stay distinct).
    private static let stickers = [
        Piece(name: "LogoSticker0", x: 0, y: 0, w: 153, h: 145, cx: 76.5, cy: 72.5),
        Piece(name: "LogoSticker1", x: 0, y: 0, w: 150, h: 146, cx: 75.0, cy: 73.0),
        Piece(name: "LogoSticker2", x: 0, y: 0, w: 151, h: 145, cx: 75.5, cy: 72.5),
        Piece(name: "LogoSticker3", x: 0, y: 0, w: 149, h: 144, cx: 74.5, cy: 72.0),
    ]

    /// 0...1 progress of a step that starts at `startMs` and lasts `durMs` on the intro timeline.
    private static func step(_ t: Double, _ startMs: Double, _ durMs: Double) -> Double {
        min(max((t * introMs - startMs) / durMs, 0), 1)
    }

    /// Ease-out with a small overshoot, for things that pop into place.
    private static func easeOutBack(_ x: Double) -> Double {
        let c = 1.7, y = x - 1
        return 1 + (c + 1) * y * y * y + c * y * y
    }

    /// Mirror line of the mark: the heart's vertical centre.
    private static let axis: CGFloat = 273.5
    /// Where extra blossoms bloom so the flower heart has no gaps (artwork pixels).
    private static let fills: [CGPoint] = [
        CGPoint(x: 273.0, y: 165.0), CGPoint(x: 273.0, y: 267.0), CGPoint(x: 362.0, y: 152.0), CGPoint(x: 185.0, y: 152.0), CGPoint(x: 311.0, y: 82.0), CGPoint(x: 236.0, y: 82.0), CGPoint(x: 211.0, y: 362.0), CGPoint(x: 336.0, y: 362.0), CGPoint(x: 333.0, y: 222.0), CGPoint(x: 214.0, y: 222.0), CGPoint(x: 102.0, y: 266.0), CGPoint(x: 445.0, y: 266.0), CGPoint(x: 315.0, y: 321.0), CGPoint(x: 232.0, y: 321.0), CGPoint(x: 116.0, y: 127.0), CGPoint(x: 431.0, y: 127.0), CGPoint(x: 44.0, y: 178.0), CGPoint(x: 503.0, y: 178.0), CGPoint(x: 393.0, y: 228.0), CGPoint(x: 154.0, y: 228.0),
    ]
    /// One loop after the intro: icon, flowers, mirrored icon, flowers, icon.
    private static let loopMs: Double = 8000
    private static let toFlowers1: Double = 700, toMirrored: Double = 2700, toFlowers2: Double = 4400, toIcon: Double = 6400
    private static let changeMs: Double = 1000

    private static func clamp01(_ x: Double) -> Double { min(max(x, 0), 1) }

    private static func easeInOut(_ x: Double) -> Double {
        x < 0.5 ? 4 * x * x * x : 1 - pow(-2 * x + 2, 3) / 2
    }

    /// 0 -> 1 over one change starting at `start`.
    private static func ramp(_ u: Double, _ start: Double) -> Double { easeInOut(clamp01((u - start) / changeMs)) }

    /// How solid the left half is (the icon), 0 when the whole heart is flowers or mirrored.
    private static func left(_ u: Double, _ d: Double) -> Double { u < 0 ? 1 : 1 - ramp(u - d, toFlowers1) + ramp(u - d, toIcon) }
    /// How solid the right half is (the icon mirrored).
    private static func right(_ u: Double, _ d: Double) -> Double { u < 0 ? 0 : ramp(u - d, toMirrored) - ramp(u - d, toFlowers2) }

    var body: some View {
        TimelineView(.animation) { context in
            let elapsed = context.date.timeIntervalSince(start) * 1000
            let t = min(elapsed / Self.introMs, 1)
            let u = elapsed >= Self.introMs ? (elapsed - Self.introMs).truncatingRemainder(dividingBy: Self.loopMs) : -1
            // Each change turns the blossoms a fifth of a turn, which looks the same at rest: no jump between loops.
            let turn = u < 0 ? 0 : 72 * (Self.ramp(u, Self.toFlowers1) + Self.ramp(u, Self.toMirrored) + Self.ramp(u, Self.toFlowers2) + Self.ramp(u, Self.toIcon))
            let h = Self.step(t, 0, 450)
            // The mark fills 60% of the circle, a touch above centre like the app icon.
            let s = size * 0.6 / Self.markW
            let ox = (size - Self.markW * s) / 2
            let oy = (size - Self.markH * s) / 2 - size * 0.01

            ZStack(alignment: .topLeading) {
                Circle()
                    .fill(LinearGradient(colors: [Color(hex: 0x382585), Color(hex: 0xE33D7A)],
                                         startPoint: .topLeading, endPoint: .bottomTrailing))
                    .frame(width: size, height: size)
                piece(Self.heart, s, ox, oy, alpha: h * Self.left(u, 0), scale: 0.7 + 0.3 * Self.easeOutBack(h))
                piece(Self.heart, s, ox, oy, alpha: Self.right(u, 0), mirror: true)
                ForEach(Array(Self.blossoms.enumerated()), id: \.offset) { i, b in
                    // The icon's blossoms mirrored onto the left half.
                    let v = u < 0 || !b.mirrored ? 0 : 1 - Self.left(u, Double(i) * 60)
                    piece(b, s, ox, oy, alpha: Self.clamp01(v * 2), scale: Self.easeOutBack(max(v, 0)),
                          rotation: b.whole ? turn : 0, mirror: true)
                }
                ForEach(Array(Self.blossoms.enumerated()), id: \.offset) { i, b in
                    let p = Self.step(t, 400 + Double(i) * 140, 480)
                    // The tip blossom sits on the centre line, so it stays in the mirrored icon too.
                    let v = b.mirrored ? 1 - Self.right(u, Double(i) * 60) : 1
                    piece(b, s, ox, oy, alpha: min(p * 2, 1) * Self.clamp01(v * 2), scale: Self.easeOutBack(p) * Self.easeOutBack(v),
                          rotation: -90 * (1 - p) + (b.whole ? turn : 0))
                }
                // Fill the whole heart while it's all flowers; drawn last so they sit on top and cover every gap.
                ForEach(Array(Self.fills.enumerated()), id: \.offset) { i, f in
                    let v = u < 0 ? 0 : 1 - Self.left(u, Double(i) * 30) - Self.right(u, Double(i) * 30)
                    let st = Self.stickers[i % Self.stickers.count]
                    piece(st, s, ox, oy, alpha: Self.clamp01(v * 2), scale: 0.85 * Self.easeOutBack(max(v, 0)),
                          rotation: 37 * Double(i) + turn, dx: f.x - st.cx, dy: f.y - st.cy)
                }
            }
            .frame(width: size, height: size)
        }
        .accessibilityElement()
        .accessibilityLabel("Vindhu")
    }

    private func piece(_ p: Piece, _ s: CGFloat, _ ox: CGFloat, _ oy: CGFloat,
                       alpha: Double, scale: Double = 1, rotation: Double = 0,
                       dx: CGFloat = 0, dy: CGFloat = 0, mirror: Bool = false) -> some View {
        // A mirrored piece is flipped and placed on the other side of the mark's mirror line.
        let x = mirror ? 2 * Self.axis - p.x - p.w : p.x
        return Image(p.name)
            .resizable()
            .frame(width: p.w * s, height: p.h * s)
            .scaleEffect(x: mirror ? -1 : 1, y: 1)
            .scaleEffect(max(scale, 0.001), anchor: p.anchor)
            .rotationEffect(.degrees(rotation), anchor: p.anchor)
            .opacity(alpha)
            .offset(x: ox + (x + dx) * s, y: oy + (p.y + dy) * s)
    }
}

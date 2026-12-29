import SwiftUI

/// Plum-tinted neutrals and one accent, the same tokens as the website (web/index.html).
/// Surfaces stay quiet so the profile art carries the colour.
struct Palette {
    var base: Color      // page
    var surface: Color   // cards and rows
    var raised: Color    // inputs, the other person's bubbles
    var line: Color      // hairline borders
    var accent: Color
    var onAccent: Color

    static let dark = Palette(
        base: Color(hex: 0x141016),
        surface: Color(hex: 0x1B161E),
        raised: Color(hex: 0x251F29),
        line: Color(hex: 0xEFE9F1, alpha: 0.08),
        accent: Color(hex: 0xCDA4F2),
        onAccent: Color(hex: 0x1A141D)
    )

    static let light = Palette(
        base: Color(hex: 0xF8F5F7),
        surface: Color(hex: 0xFFFFFF),
        raised: Color(hex: 0xF1ECF0),
        line: Color(hex: 0x1F1724, alpha: 0.08),
        accent: Color(hex: 0x6E2FA6),
        onAccent: Color(hex: 0xFFFFFF)
    )

    static func of(_ scheme: ColorScheme) -> Palette { scheme == .dark ? .dark : .light }

    /// Smaller, quieter text. The system's secondary colour is too faint on these backgrounds.
    static let muted = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(Color(hex: 0xAAA1AE)) : UIColor(Color(hex: 0x5B5160)) })

    /// The accent for `.tint`, which has no colour scheme of its own.
    static let tint = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(Palette.dark.accent) : UIColor(Palette.light.accent) })
}

/// Light or dark appearance, chosen on the Me screen. System follows the phone's own setting.
enum ThemeMode: String, CaseIterable {
    case system, light, dark

    /// Where the choice is kept (UserDefaults). Signing out doesn't reset it.
    static let storageKey = "theme_mode"

    var scheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }

    var label: String {
        switch self {
        case .system: "System"
        case .light: "Light"
        case .dark: "Dark"
        }
    }
}

extension Color {
    init(hex: UInt32, alpha: Double = 1) {
        self.init(.sRGB,
                  red: Double((hex >> 16) & 0xFF) / 255,
                  green: Double((hex >> 8) & 0xFF) / 255,
                  blue: Double(hex & 0xFF) / 255,
                  opacity: alpha)
    }
}

/// The still page colour behind every screen.
struct AppBackground: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        Palette.of(scheme).base.ignoresSafeArea()
    }
}

extension View {
    /// Fills the screen and puts the page colour behind it. Each navigation screen calls this,
    /// because NavigationStack paints its own opaque background otherwise.
    func appBackground() -> some View {
        frame(maxWidth: .infinity, maxHeight: .infinity)
            .background { AppBackground() }
    }

    /// A solid card: surface fill with a hairline edge. Liquid Glass is kept for bars and floating controls.
    func surface(_ radius: CGFloat = 16) -> some View { modifier(Surface(radius: radius)) }
}

private struct Surface: ViewModifier {
    var radius: CGFloat
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        let p = Palette.of(scheme)
        content
            .background(p.surface, in: .rect(cornerRadius: radius))
            .overlay(RoundedRectangle(cornerRadius: radius).strokeBorder(p.line))
    }
}

/// The one filled button per screen: solid accent, text in the accent's contrast colour.
struct PrimaryButtonStyle: ButtonStyle {
    @Environment(\.colorScheme) private var scheme
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        let p = Palette.of(scheme)
        configuration.label
            .foregroundStyle(p.onAccent)
            .multilineTextAlignment(.center)
            .frame(minHeight: 44)
            .padding(.horizontal, 16)
            .background(p.accent.opacity(enabled ? 1 : 0.4), in: .capsule)
            .opacity(configuration.isPressed ? 0.85 : 1)
            .contentShape(.capsule)
    }
}

extension ButtonStyle where Self == PrimaryButtonStyle {
    static var primary: PrimaryButtonStyle { PrimaryButtonStyle() }
}

/// Flower art for profile cards: tropical flowers,
/// in Assets.xcassets/Flowers as flower_00 ... flower_14. Same images and order as FlowerArt.kt on Android.
/// Picker order: neighbouring tiles always differ in flower and background colour.
private let flowerImages = [
    "flower_00", // red hibiscus
    "flower_01", // white frangipani
    "flower_02", // purple orchid
    "flower_03", // orange ixora
    "flower_04", // pink lotus
    "flower_05", // jasmine
    "flower_06", // magenta bougainvillea
    "flower_07", // red rose
    "flower_08", // yellow sea hibiscus
    "flower_09", // pink frangipani
    "flower_10", // white orchid
    "flower_11", // white lotus
    "flower_12", // red ixora
    "flower_13", // pink rose
    "flower_14", // orange bougainvillea
]

/// Sea and island scenes (art 15-24) for people who'd rather not have a flower. Same order as Android's SeaImages.
private let seaImages = [
    "sea_00", // coral reef
    "sea_01", // palms at sunset
    "sea_02", // wave
    "sea_03", // seashell and starfish
    "sea_04", // manta ray
    "sea_05", // dhoni
    "sea_06", // moon over the sea
    "sea_07", // sandbank
    "sea_08", // island and lagoon
    "sea_09", // sea turtle
]

private let cardImages = flowerImages + seaImages

/// Flowers are art 0..<flowerStyles; the sea scenes follow.
let flowerStyles = flowerImages.count

/// How many card designs people can pick from (the API accepts 0..<artStyles).
let artStyles = cardImages.count

/// Colours offered for each picture: original (nil), then hue shifts in degrees. The shift turns the whole picture,
/// leaves, sand and water too, so only the ones that look right are here. Same lists as artHues on Android.
/// The API takes any shift, and a colour saved before stays as it was.
private let cardHues: [[Int?]] = [
    [nil, 270, 315], // red hibiscus
    [nil, 270, 315], // white frangipani
    [nil, 45, 90, 315], // purple orchid
    [nil, 270, 315], // orange ixora
    [nil, 270, 315], // pink lotus
    [nil, 90, 180, 225], // jasmine
    [nil, 45, 90, 315], // magenta bougainvillea
    [nil, 270, 315], // red rose
    [nil, 270, 315], // yellow sea hibiscus
    [nil, 270, 315], // pink frangipani
    [nil, 180, 225, 315], // white orchid
    [nil, 225, 270, 315], // white lotus
    [nil, 270, 315], // red ixora
    [nil, 45, 270, 315], // pink rose
    [nil, 270, 315], // orange bougainvillea
    [nil, 45, 315], // coral reef
    [nil, 225, 270, 315], // palms at sunset
    [nil, 45, 90, 315], // wave
    [nil, 270, 315], // seashell and starfish
    [nil, 45, 315], // manta ray
    [nil, 45, 270, 315], // dhoni
    [nil, 45, 90, 315], // moon over the sea
    [nil, 45, 315], // sandbank
    [nil, 45, 315], // island and lagoon
    [nil, 45, 315], // sea turtle
]

/// The colours to offer for a picture, Auto's included.
func artHues(seed: String, art: Int?) -> [Int?] { cardHues[artIndex(seed: seed, art: art)] }

/// The picked art, or a flower chosen from the person's id so it never changes for them.
private func artIndex(seed: String, art: Int?) -> Int {
    if let art, (0..<artStyles).contains(art) { return art }
    // Auto is always a flower, so existing people keep theirs.
    return stableHash(seed) % flowerStyles
}

/// Stable across launches (Swift's hashValue is randomised per process). Matches Android's
/// `String.hashCode() and 0x7FFFFFFF` for the ASCII ids the API uses.
private func stableHash(_ s: String) -> Int {
    var h: UInt32 = 0
    for b in s.utf8 { h = h &* 31 &+ UInt32(b) }
    return Int(h & 0x7FFF_FFFF)
}

/// Flower art per person. Vindhu doesn't show photos before a match, so every card gets a tropical
/// flower: the one the person picked (`art`), or one chosen from `seed` (their id), optionally recoloured
/// by `hue` degrees. The main bloom sits in the upper part of each picture, so it's cropped from the top.
struct ProfileArt: View {
    var seed: String
    var art: Int? = nil
    var hue: Int? = nil

    var body: some View {
        GeometryReader { geo in
            Image(cardImages[artIndex(seed: seed, art: art)])
                .resizable()
                .scaledToFill()
                .hueRotation(.degrees(Double(hue ?? 0)))
                .frame(width: geo.size.width, height: geo.size.height, alignment: .top)
                .clipped()
        }
    }
}
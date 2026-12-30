import Accessibility
import SwiftUI

/// English label on the left, Dhivehi on the right, like a bilingual form.
struct BilingualLabel: View {
    var english: String
    var dhivehi: String

    var body: some View {
        HStack {
            Text(english).font(.caption.weight(.medium))
            Spacer(minLength: 8)
            Text(dhivehi).font(.caption)
        }
        .foregroundStyle(Palette.muted)
    }
}

struct InfoCell: View {
    var english: String
    var dhivehi: String
    var value: String

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            BilingualLabel(english: english, dhivehi: dhivehi)
            Text(value).font(.body).lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct Avatar: View {
    var seed: String
    var art: Int? = nil
    var hue: Int? = nil
    var size: CGFloat = 52

    var body: some View {
        ProfileArt(seed: seed, art: art, hue: hue)
            .frame(width: size, height: size)
            .clipShape(Circle())
    }
}

struct EncryptedBadge: View {
    var text = "End-to-end encrypted"

    var body: some View {
        Label(text, systemImage: "lock.fill")
            // Toolbars render Labels icon-only by default; always show the words.
            .labelStyle(.titleAndIcon)
            .font(.caption.weight(.medium))
            .foregroundStyle(Palette.muted)
    }
}

struct EmptyStateView: View {
    var title: String
    var message: String
    var systemImage: String

    var body: some View {
        ContentUnavailableView(title, systemImage: systemImage, description: Text(message).foregroundStyle(Palette.muted))
    }
}

/// A list row on a solid card.
struct CardRow<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        content
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .surface(16)
    }
}

/// Segmented choice: the picked option gets a soft accent fill.
struct Choices: View {
    var options: [(String, String)]
    @Binding var selection: String
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dynamicTypeSize) private var textSize

    /// Up to three fit on one line; longer lists wrap into rows of two. One per line with very large text.
    private var slots: Int {
        if textSize.isAccessibilitySize { return 1 }
        return options.count > 3 ? 2 : max(options.count, 1)
    }

    var body: some View {
        let groups = stride(from: 0, to: options.count, by: slots).map { Array(options[$0..<min($0 + slots, options.count)]) }
        VStack(spacing: 8) {
            ForEach(groups.indices, id: \.self) { r in
                HStack(spacing: 8) {
                    ForEach(groups[r], id: \.0) { value, label in
                        choice(value, label)
                    }
                    // Keeps a short last row's options the same width as the rows above.
                    ForEach(0..<max(slots - groups[r].count, 0), id: \.self) { _ in
                        Color.clear.frame(height: 0).frame(maxWidth: .infinity)
                    }
                }
            }
        }
    }

    private func choice(_ value: String, _ label: String) -> some View {
        let active = value == selection
        let p = Palette.of(scheme)
        return Button {
            withAnimation(.easeOut(duration: 0.15)) { selection = value }
        } label: {
            Text(label)
                .font(.subheadline.weight(.medium))
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .frame(maxWidth: .infinity, minHeight: 44)
                .foregroundStyle(active ? p.accent : .primary)
                .background(active ? p.accent.opacity(0.12) : p.surface, in: .rect(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(active ? p.accent.opacity(0.5) : p.line))
                .contentShape(.rect(cornerRadius: 10))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(active ? .isSelected : [])
    }
}

/// One interest as a small capsule; tappable on the edit form, plain on a profile.
struct InterestChip: View {
    var label: String
    var selected = false
    var onToggle: (() -> Void)?
    @Environment(\.colorScheme) private var scheme
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        let p = Palette.of(scheme)
        let chip = Text(label)
            .font(.subheadline.weight(.medium))
            .foregroundStyle(selected ? p.accent : .primary)
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .background(selected ? p.accent.opacity(0.12) : p.surface, in: .capsule)
            .overlay(Capsule().strokeBorder(selected ? p.accent.opacity(0.5) : p.line))
            .opacity(isEnabled ? 1 : 0.4)
        if let onToggle {
            // Tall enough to tap, though the chip itself is smaller (see `ChipFlow.lineSpacing`).
            Button(action: onToggle) { chip.frame(minHeight: 44).contentShape(.rect) }
                .buttonStyle(.plain)
                .accessibilityAddTraits(selected ? .isSelected : [])
        } else {
            chip
        }
    }
}

/// Lays chips out left to right and wraps onto new lines (like Compose's FlowRow).
struct ChipFlow: Layout {
    var spacing: CGFloat = 8
    /// Between lines; 0 for chips that can be tapped, whose touch areas already keep them apart.
    var lineSpacing: CGFloat = 8

    private struct Line {
        var items: [(index: Int, size: CGSize)] = []
        var width: CGFloat = 0
        var height: CGFloat = 0
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let lines = arrange(maxWidth: proposal.width ?? .infinity, subviews: subviews)
        let width = lines.map(\.width).max() ?? 0
        let height = lines.map(\.height).reduce(0, +) + lineSpacing * CGFloat(max(lines.count - 1, 0))
        return CGSize(width: width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for line in arrange(maxWidth: bounds.width, subviews: subviews) {
            var x = bounds.minX
            for item in line.items {
                subviews[item.index].place(at: CGPoint(x: x, y: y), anchor: .topLeading, proposal: ProposedViewSize(item.size))
                x += item.size.width + spacing
            }
            y += line.height + lineSpacing
        }
    }

    private func arrange(maxWidth: CGFloat, subviews: Subviews) -> [Line] {
        var lines: [Line] = []
        var current = Line()
        for index in subviews.indices {
            var size = subviews[index].sizeThatFits(.unspecified)
            // A chip wider than the whole line gets the full line, and the height to wrap in if it may.
            if size.width > maxWidth {
                size = subviews[index].sizeThatFits(ProposedViewSize(width: maxWidth, height: nil))
                size.width = min(size.width, maxWidth)
            }
            // Half a point more than fits: a row placed at exactly its own width mustn't wrap over a rounding difference.
            if !current.items.isEmpty, current.width + spacing + size.width > maxWidth + 0.5 {
                lines.append(current)
                current = Line()
            }
            current.width += (current.items.isEmpty ? 0 : spacing) + size.width
            current.height = max(current.height, size.height)
            current.items.append((index: index, size: size))
        }
        if !current.items.isEmpty { lines.append(current) }
        return lines
    }
}

/// A tab's title row, matching Android: large title (and an optional line under it) on the left,
/// buttons on the right, right under the status bar.
struct ScreenHeader<Trailing: View>: View {
    var title: String
    var subtitle: String?
    @ViewBuilder var trailing: Trailing

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.largeTitle.weight(.semibold))
                if let subtitle, !subtitle.isEmpty {
                    Text(subtitle).font(.subheadline).foregroundStyle(Palette.muted)
                }
            }
            Spacer(minLength: 0)
            trailing
        }
        .padding(.leading, 20)
        .padding(.trailing, 16)
        .padding(.top, 8)
        .padding(.bottom, 8)
    }
}

extension View {
    /// Puts [ScreenHeader] above a tab's content in place of the navigation bar's large title.
    /// Screens pushed from the tab still get the normal bar with a back button.
    func tabScreen<Trailing: View>(_ title: String, subtitle: String? = nil, @ViewBuilder trailing: () -> Trailing) -> some View {
        let header = ScreenHeader(title: title, subtitle: subtitle, trailing: trailing)
        return VStack(spacing: 0) {
            header
            frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .toolbar(.hidden, for: .navigationBar)
        .navigationTitle(title)
    }

    func tabScreen(_ title: String, subtitle: String? = nil) -> some View {
        tabScreen(title, subtitle: subtitle) { EmptyView() }
    }

    /// The title of a page. A large one would be cut off with large text, so then it's the small one in the bar.
    func pageTitle(_ title: String) -> some View { modifier(PageTitle(title: title)) }

    /// Room for a line's icon that grows with the text, so the icon never touches the words.
    func iconWidth(_ width: CGFloat) -> some View { modifier(IconWidth(width: width)) }

    /// Covers private content (messages, photos) whenever the app isn't in front, so the app
    /// switcher snapshot doesn't capture it.
    func hiddenWhenInactive() -> some View { modifier(HiddenWhenInactive()) }
}

private struct PageTitle: ViewModifier {
    @Environment(\.dynamicTypeSize) private var textSize
    var title: String

    func body(content: Content) -> some View {
        content
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(textSize >= .xxxLarge ? .inline : .automatic)
    }
}

private struct IconWidth: ViewModifier {
    @ScaledMetric private var width: CGFloat

    init(width: CGFloat) { _width = ScaledMetric(wrappedValue: width) }

    func body(content: Content) -> some View { content.frame(width: width) }
}

private struct HiddenWhenInactive: ViewModifier {
    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        content.overlay {
            if scenePhase != .active { AppBackground() }
        }
    }
}

/// Short messages at the top of the screen, where they don't cover the buttons at the bottom.
@MainActor
@Observable
final class Notices {
    private(set) var text: String?
    private(set) var undo: (() -> Void)?
    @ObservationIgnored private var hiding: Task<Void, Never>?

    /// With `undo`, an Undo button is shown and the message stays longer.
    func show(_ text: String, undo: (() -> Void)? = nil) {
        hiding?.cancel()
        withAnimation(.spring) {
            self.text = text
            self.undo = undo
        }
        AccessibilityNotification.Announcement(text).post()
        hiding = Task { [weak self] in
            try? await Task.sleep(for: .seconds(undo == nil ? 3.5 : 7))
            if !Task.isCancelled { self?.close() }
        }
    }

    func close() {
        hiding?.cancel()
        withAnimation(.spring) {
            text = nil
            undo = nil
        }
    }
}

private struct NoticeHost: ViewModifier {
    var notices: Notices?

    func body(content: Content) -> some View {
        content.overlay(alignment: .top) {
            if let notices, let text = notices.text {
                HStack(spacing: 14) {
                    Text(text).font(.subheadline.weight(.medium)).multilineTextAlignment(.leading)
                    if let undo = notices.undo {
                        Button("Undo") {
                            notices.close()
                            undo()
                        }
                        .font(.subheadline.weight(.semibold))
                        .frame(minHeight: 32)
                    }
                }
                .padding(.horizontal, 18)
                .padding(.vertical, 12)
                .glassEffect(in: .rect(cornerRadius: 24))
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
    }
}

extension View {
    func noticeHost(_ notices: Notices?) -> some View { modifier(NoticeHost(notices: notices)) }
}

/// Fills the screen like a plain column, and scrolls when large text makes the content taller than it.
struct ScrollingPage<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        GeometryReader { geo in
            ScrollView {
                VStack(alignment: .leading, spacing: 0) { content }
                    .padding(.horizontal, 24)
                    .frame(minHeight: geo.size.height)
            }
            .scrollBounceBehavior(.basedOnSize)
            .scrollDismissesKeyboard(.interactively)
        }
    }
}

/// Runs `work` when the app comes back on screen, maybe from a notification about what's new in it.
private struct OnReturn: ViewModifier {
    let work: () async -> Void
    @Environment(\.scenePhase) private var phase
    @State private var wasAway = false

    func body(content: Content) -> some View {
        content.onChange(of: phase) {
            switch phase {
            case .background: wasAway = true
            case .active where wasAway:
                wasAway = false
                Task { await work() }
            default: break
            }
        }
    }
}

extension View {
    func onReturn(_ work: @escaping () async -> Void) -> some View { modifier(OnReturn(work: work)) }
}

extension View {
    /// Keeps a field to what the server takes, counted the same way (UTF-16).
    func limited(_ text: Binding<String>, to max: Int) -> some View {
        onChange(of: text.wrappedValue) { _, new in
            if new.utf16.count > max { text.wrappedValue = new.pieces(max)[0] }
        }
    }
}

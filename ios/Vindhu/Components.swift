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
        .foregroundStyle(.secondary)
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
            .foregroundStyle(.secondary)
    }
}

struct EmptyStateView: View {
    var title: String
    var message: String
    var systemImage: String

    var body: some View {
        ContentUnavailableView(title, systemImage: systemImage, description: Text(message))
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

    /// Up to three fit on one line; longer lists wrap into rows of two.
    private var rowGroups: [[(String, String)]] {
        guard options.count > 3 else { return [options] }
        return stride(from: 0, to: options.count, by: 2).map { Array(options[$0..<min($0 + 2, options.count)]) }
    }

    var body: some View {
        let groups = rowGroups
        let slots = groups.count > 1 ? 2 : options.count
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
                .frame(maxWidth: .infinity, minHeight: 40)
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
            Button(action: onToggle) { chip }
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

    private struct Line {
        var items: [(index: Int, size: CGSize)] = []
        var width: CGFloat = 0
        var height: CGFloat = 0
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let lines = arrange(maxWidth: proposal.width ?? .infinity, subviews: subviews)
        let width = lines.map(\.width).max() ?? 0
        let height = lines.map(\.height).reduce(0, +) + spacing * CGFloat(max(lines.count - 1, 0))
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
            y += line.height + spacing
        }
    }

    private func arrange(maxWidth: CGFloat, subviews: Subviews) -> [Line] {
        var lines: [Line] = []
        var current = Line()
        for index in subviews.indices {
            var size = subviews[index].sizeThatFits(.unspecified)
            // A chip wider than the whole line gets the full line and truncates.
            size.width = min(size.width, maxWidth)
            if !current.items.isEmpty, current.width + spacing + size.width > maxWidth {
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
                    Text(subtitle).font(.subheadline).foregroundStyle(.secondary)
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

    /// Covers private content (messages, photos) whenever the app isn't in front, so the app
    /// switcher snapshot doesn't capture it.
    func hiddenWhenInactive() -> some View { modifier(HiddenWhenInactive()) }
}

private struct HiddenWhenInactive: ViewModifier {
    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        content.overlay {
            if scenePhase != .active { AppBackground() }
        }
    }
}
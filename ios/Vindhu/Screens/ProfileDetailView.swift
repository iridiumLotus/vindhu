import SwiftUI

extension String {
    var isBlank: Bool { trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    /// Right to left when the first letter is Thaana, Arabic or Hebrew, so people's own words
    /// (names, bios) read the way they were written whatever the phone's language.
    var contentDirection: LayoutDirection {
        for scalar in unicodeScalars where CharacterSet.letters.contains(scalar) {
            switch scalar.value {
            case 0x0590...0x08FF, 0xFB1D...0xFDFF, 0xFE70...0xFEFF: return .rightToLeft
            default: return .leftToRight
            }
        }
        return .leftToRight
    }
}

extension View {
    /// Lays out free text by its own direction: right-aligned for Dhivehi, left-aligned for English.
    func contentDirection(of text: String) -> some View {
        frame(maxWidth: .infinity, alignment: .leading)
            .environment(\.layoutDirection, text.contentDirection)
    }

    /// "Block <name>?", the same everywhere.
    func blockConfirmation(_ name: String, isPresented: Binding<Bool>, onBlock: @escaping () -> Void) -> some View {
        alert("Block \(name)?", isPresented: isPresented) {
            Button("Block", role: .destructive, action: onBlock)
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("You won't see each other in Vindhu, and any chat between you closes for good. You can unblock them later in Me.")
        }
    }
}

/// What someone is looking for, as a short phrase.
func seekingPhrase(_ lookingFor: String) -> String {
    switch lookingFor {
    case "marriage": "Looking for marriage"
    case "second_wife": "Looking for a second wife"
    case "third_wife": "Looking for a third wife"
    case "fourth_wife": "Looking for a fourth wife"
    case "not_sure": "Not sure yet"
    case "friendship": "Looking for friendship"
    default: lookingFor
    }
}

/// Two round thumbs on a thin track, like dating apps' age pickers. Kept inset from the edges.
struct AgeRangeSlider: View {
    @Binding var lower: Int
    @Binding var upper: Int
    var bounds: ClosedRange<Int>
    var tint: Color

    /// Each thumb's touch area; the circle drawn inside it is smaller.
    private let hit: CGFloat = 44
    private let dot: CGFloat = 28
    /// Which thumb the current drag moves, picked when the finger goes down.
    @State private var moving: Thumb?
    private enum Thumb { case lower, upper }

    var body: some View {
        GeometryReader { geo in
            let width = geo.size.width - hit
            let span = CGFloat(bounds.upperBound - bounds.lowerBound)
            let x = { (v: Int) in CGFloat(v - bounds.lowerBound) / span * width }
            let value = { (px: CGFloat) in bounds.lowerBound + Int((min(max(px, 0), width) / width * span).rounded()) }
            ZStack(alignment: .leading) {
                Capsule().fill(tint.opacity(0.2)).frame(height: 4).padding(.horizontal, hit / 2)
                Capsule().fill(tint)
                    .frame(width: max(0, x(upper) - x(lower)), height: 4)
                    .offset(x: x(lower) + hit / 2)
                knob.offset(x: x(lower))
                    .accessibilityElement()
                    .accessibilityLabel("Youngest age")
                    .accessibilityValue("\(lower)")
                    .accessibilityAdjustableAction { d in
                        lower = d == .increment ? min(lower + 1, upper - 1) : max(lower - 1, bounds.lowerBound)
                    }
                knob.offset(x: x(upper))
                    .accessibilityElement()
                    .accessibilityLabel("Oldest age")
                    .accessibilityValue(upper >= bounds.upperBound ? "\(upper) or older" : "\(upper)")
                    .accessibilityAdjustableAction { d in
                        upper = d == .increment ? min(upper + 1, bounds.upperBound) : max(upper - 1, lower + 1)
                    }
            }
            .frame(maxHeight: .infinity)
            // One drag over the whole row: a touch anywhere moves the nearest thumb (the lower one
            // for touches left of the track), so the edges of a thumb's touch area always work.
            .contentShape(.rect)
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { g in
                        if moving == nil {
                            let start = g.startLocation.x - hit / 2
                            let toLower = abs(start - x(lower)), toUpper = abs(start - x(upper))
                            moving = toUpper < toLower || (toUpper == toLower && start > x(upper)) ? .upper : .lower
                        }
                        let v = value(g.location.x - hit / 2)
                        if moving == .lower { lower = min(v, upper - 1) } else { upper = max(v, lower + 1) }
                    }
                    .onEnded { _ in moving = nil }
            )
        }
        .frame(height: hit)
    }

    private var knob: some View {
        Circle()
            .fill(.white)
            .overlay(Circle().stroke(tint, lineWidth: 2))
            .shadow(color: .black.opacity(0.2), radius: 3, y: 1)
            .frame(width: dot, height: dot)
            .frame(width: hit, height: hit)
    }
}

/// Everything on someone's profile: the art, every field and the whole bio, with the actions that fit
/// where it was opened from (Discover, Received, Sent or Favourites). Actions left nil aren't shown.
struct ProfileDetailView: View {
    var profile: Profile
    var onInterest: (() -> Void)?
    var onWithdraw: (() -> Void)?
    var onAccept: (() -> Void)?
    var onDecline: (() -> Void)?
    var onFavorite: ((Bool) -> Void)?
    /// "Not for me": leaves them out of Discover for a while.
    var onHide: (() -> Void)?
    /// After a report: whether they were blocked too, and what to tell the user. Nil hides Report.
    var onReported: ((Bool, String) -> Void)?
    var onBlock: (() -> Void)?
    /// A question that came with the interest: who asks, and which.
    var asked: (who: String, question: String)?
    /// Opened from the chat with them.
    var matched = false
    /// Messages from the screen underneath, which would be covered by this one.
    var notices: Notices?

    @Environment(\.colorScheme) private var scheme
    @State private var confirmBlock = false
    @State private var reporting = false
    @State private var aboutBadge = false
    @State private var gettingBadge = false
    @Environment(AppModel.self) private var model
    @Environment(\.viewer) private var viewer

    /// Not for someone who has the badge, or while there are no checks.
    private var canGetBadge: Bool {
        guard let viewer, let offer = model.idCheck else { return false }
        return offer.left != false && viewer.wrappedValue.idChecked != true
    }

    private var accent: Color { Palette.of(scheme).accent }

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                ProfileArt(seed: profile.id, art: profile.art, hue: profile.artHue)
                    .frame(height: 340)
                    .clipShape(.rect(cornerRadius: 24))
                VStack(alignment: .leading, spacing: 16) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(profile.displayName)
                            .font(.title.weight(.semibold))
                            .environment(\.layoutDirection, profile.displayName.contentDirection)
                        Text("\(profile.age)")
                            .font(.title2)
                            .monospacedDigit()
                            .foregroundStyle(Palette.muted)
                    }
                    ChipFlow(spacing: 8) {
                        if profile.idChecked == true {
                            Button { aboutBadge = true } label: {
                                HStack(spacing: 0) {
                                    FactChip(icon: "checkmark.seal", text: "Verified", strong: true)
                                    Image(systemName: "info.circle").font(.footnote).foregroundStyle(Palette.muted).padding(.trailing, 8)
                                }
                                // Easier to hit than the small words are high.
                                .contentShape(.rect.inset(by: -12))
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Verified")
                            .accessibilityHint("What this means")
                        }
                        if profile.nameHidden { FactChip(icon: "eye.slash", text: "Name hidden", wraps: true) }
                        if !profile.place.isEmpty { FactChip(icon: "mappin", text: profile.place, wraps: true) }
                        if let cm = profile.heightCm { FactChip(icon: "ruler", text: "\(cm) cm") }
                        if !profile.job.isBlank { FactChip(icon: "briefcase", text: profile.job, wraps: true) }
                        if !profile.education.isBlank { FactChip(icon: "graduationcap", text: profile.education, wraps: true) }
                        FactChip(icon: "person", text: profile.maritalLabel, wraps: true)
                        // Not to a match: they'd see when someone changes between marriage and friendship.
                        if !matched && profile.contact != "matched" {
                            FactChip(icon: profile.lookingFor == "friendship" ? "person.2" : "heart", text: seekingPhrase(profile.lookingFor), wraps: true)
                        }
                    }
                    if !profile.about.isBlank {
                        Text(profile.about)
                            .multilineTextAlignment(.leading)
                            .contentDirection(of: profile.about)
                            .fixedSize(horizontal: false, vertical: true)
                            .environment(\.layoutDirection, profile.about.contentDirection)
                    }
                }
                .padding(20)
                .frame(maxWidth: .infinity, alignment: .leading)
                .surface(20)
                if let asked { QuestionNote(who: asked.who, question: asked.question) }
                ForEach(profile.answers ?? [], id: \.question) { a in
                    if let prompt = allPrompts.first(where: { $0.0 == a.question })?.1 {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(prompt).font(.subheadline.weight(.medium)).foregroundStyle(Palette.muted)
                            Text(a.answer)
                                .multilineTextAlignment(.leading)
                                .contentDirection(of: a.answer)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .padding(.horizontal, 20)
                        .padding(.vertical, 16)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .surface(20)
                        .accessibilityElement(children: .combine)
                    }
                }
                let facts = profile.detailFacts
                let interests = (profile.interests ?? []).compactMap(interestLabel)
                if !facts.isEmpty || !interests.isEmpty {
                    VStack(alignment: .leading, spacing: 12) {
                        if !facts.isEmpty {
                            Text("Lifestyle").font(.subheadline.weight(.medium)).foregroundStyle(Palette.muted)
                            ChipFlow(spacing: 8) {
                                ForEach(facts, id: \.text) { FactChip(icon: $0.icon, text: $0.text, wraps: true) }
                            }
                        }
                        if !interests.isEmpty {
                            Text("Interests").font(.subheadline.weight(.medium)).foregroundStyle(Palette.muted)
                            ChipFlow(spacing: 8) {
                                ForEach(interests, id: \.self) { InterestChip(label: $0) }
                            }
                        }
                    }
                    .padding(20)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .surface(20)
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 16)
        }
        .appBackground()
        .navigationTitle(profile.displayName)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if onReported != nil || onBlock != nil {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        if let onHide { Button("Not for me", systemImage: "eye.slash", action: onHide) }
                        if onReported != nil { Button("Report", systemImage: "flag") { reporting = true } }
                        if onBlock != nil {
                            Button("Block", systemImage: "hand.raised", role: .destructive) { confirmBlock = true }
                        }
                    } label: {
                        Image(systemName: "ellipsis")
                    }
                    .accessibilityLabel("More")
                }
            }
        }
        // A bar, not an inset, so the scroll edge effect fades the profile out under the buttons.
        .safeAreaBar(edge: .bottom) { actions }
        // Full screen like a chat (and like Android), so the buttons aren't stacked on the tab bar.
        .toolbar(.hidden, for: .tabBar)
        .alert("What \"Verified\" means", isPresented: $aboutBadge) {
            if canGetBadge { Button("Get yours") { gettingBadge = true } }
            Button("OK", role: .cancel) {}
        } message: {
            Text("Their ID card belongs to them, and the name, age and sex on their profile match it.\n\nIt doesn't show that someone is single or honest. Nothing else on their profile is checked.")
        }
        .navigationDestination(isPresented: $gettingBadge) {
            if let viewer { IdCheckView(me: viewer) }
        }
        .onAppear { if model.demoStart == .badge { aboutBadge = true } }
        .blockConfirmation(profile.displayName, isPresented: $confirmBlock) { onBlock?() }
        .reportSheet(profile, isPresented: $reporting) { blocked, message in onReported?(blocked, message) }
        .noticeHost(notices)
    }

    private var words: ContactWords { ContactWords(profile, viewer: viewer?.wrappedValue) }

    private var actions: some View {
        GlassEffectContainer(spacing: 12) {
            HStack(spacing: 12) {
                if let onDecline {
                    Button(action: onDecline) { wide("Decline", "xmark") }.buttonStyle(.glass)
                }
                if let onAccept {
                    Button(action: onAccept) { wide(words.accept, "checkmark") }.buttonStyle(.primary)
                }
                if let line = words.line(profile.contact) {
                    Text(line).font(.subheadline).foregroundStyle(Palette.muted).frame(maxWidth: .infinity, alignment: .leading)
                }
                if let onInterest {
                    Button(action: onInterest) { wide(words.ask, words.friends ? "hand.wave" : "heart") }.buttonStyle(.primary)
                }
                if let onWithdraw {
                    Button(action: onWithdraw) { wide(words.withdraw, "arrow.uturn.backward") }.buttonStyle(.glass)
                }
                if let onFavorite {
                    let fav = profile.favorite == true
                    Button {
                        onFavorite(!fav)
                    } label: {
                        Image(systemName: fav ? "star.fill" : "star")
                            .font(.title3)
                            .foregroundStyle(fav ? accent : .primary)
                            .frame(width: 44, height: 44)
                    }
                    .buttonStyle(.glass)
                    .buttonBorderShape(.circle)
                    .accessibilityLabel(fav ? "Remove favourite" : "Add favourite")
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        // Larger than this the words don't fit a button any more, and cover the profile.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }

    private func wide(_ title: String, _ icon: String) -> some View {
        Label(title, systemImage: icon)
            .font(.headline)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 8)
    }
}

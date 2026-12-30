import SwiftUI

struct DiscoverView: View {
    @Environment(AppModel.self) private var model
    var myGender: String
    /// Demo screenshots: open the first profile once loaded.
    var openFirst = false
    /// I'm hidden myself: said here too, so a break isn't forgotten.
    var onBreak = false
    var checkedOnly = false
    /// I'm looking for friends: everyone here is too, and of my own gender.
    var friends = false
    /// People accepted, declined or blocked on other screens: they no longer belong here.
    var answered: [String] = []
    /// People whose star was taken away on the Interests screen.
    var unstarred: [String] = []
    /// Goes up when the list should be loaded again (someone may be back: unblocked, withdrawn, unmatched).
    var reload = 0
    var onMatch: () -> Void = {}
    /// Shared by the tabs.
    var notices: Notices
    // Filters are kept between launches.
    @AppStorage("discover.minAge") private var minAge = DiscoverFilter().minAge
    @AppStorage("discover.maxAge") private var maxAge = DiscoverFilter().maxAge
    @AppStorage("discover.atoll") private var atoll = ""
    // Several answers, as "a,b".
    @AppStorage("discover.maritalStatus") private var maritalStatus = ""
    @AppStorage("discover.lookingFor") private var lookingFor = ""
    /// Friends keep a Status filter of their own: leaving out married men mustn't leave out married women, who can only be friends.
    @AppStorage("discover.friendsMaritalStatus") private var friendsMaritalStatus = ""
    /// Whether they've found out that the next person is further down.
    @AppStorage("discover.swiped") private var swiped = false
    @State private var profiles: [Profile] = []
    /// Where the next page starts; nil when everyone has been loaded.
    @State private var nextCursor: String?
    @State private var loadingMore = false
    /// The next page couldn't be loaded.
    @State private var moreError: String?
    @State private var loading = true
    @State private var loadError: String?
    @State private var attempt = 0
    @State private var showFilter = false
    /// Scrolled to the last card.
    @State private var atEnd = false
    /// What the people shown were loaded for, and when.
    @State private var loadedKey: LoadKey?
    @State private var shownFilter: DiscoverFilter?
    @State private var loadedAt = Date.distantPast
    @State private var openId: String?
    /// Whom a question can be asked before the interest goes.
    @State private var asking: Profile?
    /// On their way: a second tap would open the question again for someone already asked.
    @State private var sending: Set<String> = []
    @Environment(\.viewer) private var viewer

    /// What the people shown here can be looking for: they're the opposite gender.
    /// Not friendship: those are only shown to each other, so there's nothing to choose between.
    private var seekingOptions: [(String, String)] {
        friends ? [] : lookingForOptions(gender: myGender == "female" ? "male" : "female").filter { $0.0 != "friendship" }
    }

    private var nobodyHere: String {
        if filtering { return "Your filters may be leaving people out." }
        if friends { return "Here you only see \(myGender == "female" ? "women" : "men") who are looking for friends, like you. Check back later." }
        return "Vindhu is new and still small. Check back later."
    }

    private var filter: DiscoverFilter {
        DiscoverFilter(minAge: minAge, maxAge: maxAge, atoll: atoll.isEmpty ? nil : atoll,
                       maritalStatus: Self.answers(friends ? friendsMaritalStatus : maritalStatus, maritalOptions), lookingFor: Self.answers(lookingFor, seekingOptions))
    }

    /// Only answers still offered, so a hidden one can't keep filtering.
    private static func answers(_ saved: String, _ options: [(String, String)]) -> Set<String> {
        Set(saved.split(separator: ",").map(String.init)).intersection(options.map(\.0))
    }

    var body: some View {
        Group {
            if loading {
                ProgressView()
            } else if let loadError {
                ErrorRetryView(message: loadError, onRetry: { attempt += 1 })
            } else if profiles.isEmpty, let moreError {
                ErrorRetryView(message: moreError, onRetry: { Task { await loadMore() } })
            } else if profiles.isEmpty, loadingMore {
                ProgressView()
            } else if profiles.isEmpty {
                ContentUnavailableView {
                    Label("That's everyone for now", systemImage: "sparkles")
                } description: {
                    Text(nobodyHere).foregroundStyle(Palette.muted)
                } actions: {
                    if filtering { Button("Clear filters") { apply(DiscoverFilter()) }.buttonStyle(.bordered) }
                }
            } else {
                ScrollView(.vertical) {
                    LazyVStack(spacing: 16) {
                        ForEach(profiles) { p in
                            ProfileCard(
                                profile: p,
                                onInterest: { ask(p) },
                                onFavorite: { on in Task { await setFavorite(p, on) } },
                                onBlock: { Task { await block(p) } },
                                onHide: { Task { await hide(p) } },
                                onReported: { blocked, message in reported(p, blocked: blocked, message) },
                                onOpen: { openId = p.id }
                            )
                            .containerRelativeFrame(.vertical) { h, _ in h - 16 }
                            .onAppear { if p.id == profiles.last?.id { Task { await loadMore() } } }
                        }
                        if let moreError {
                            ErrorRetryView(message: moreError, onRetry: { Task { await loadMore() } })
                                .containerRelativeFrame(.vertical) { h, _ in h - 16 }
                        }
                    }
                    .scrollTargetLayout()
                    .padding(.horizontal, 16)
                }
                .scrollTargetBehavior(.viewAligned)
                // A new list starts at the top.
                .id(loadedAt)
                .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y > 200 } action: { _, moved in
                    if moved { swiped = true }
                }
                .onScrollGeometryChange(for: Bool.self) { $0.visibleRect.maxY >= $0.contentSize.height - 40 } action: { _, end in
                    atEnd = end
                }
                .scrollIndicators(.hidden)
                // The next card would sit under the tab bar and tint its glass; keep cards above it.
                .clipped()
            }
        }
        .tabScreen("Discover", subtitle: subtitle) {
            Button { showFilter = true } label: {
                Image(systemName: "slider.horizontal.3")
                    .font(.title3)
                    .frame(width: 44, height: 44)
            }
            .buttonStyle(.glass)
            .buttonBorderShape(.circle)
            .overlay(alignment: .topTrailing) {
                if filtering { Circle().fill(Palette.tint).frame(width: 12, height: 12).allowsHitTesting(false) }
            }
            .accessibilityLabel(filtering ? "Filters, on" : "Filters")
        }
        .appBackground()
        .noticeHost(notices)
        .sheet(isPresented: $showFilter) {
            FilterSheet(filter: filter, seekingOptions: seekingOptions, showsMen: myGender == "female" && !friends, onApply: apply)
                .presentationDetents([.large])
        }
        .askingQuestion($asking, viewer: viewer?.wrappedValue) { p, question in Task { await sendInterest(p, question) } }
        .navigationDestination(item: $openId) { id in
            if let p = profiles.first(where: { $0.id == id }) {
                ProfileDetailView(
                    profile: p,
                    onInterest: { ask(p) },
                    onFavorite: { on in Task { await setFavorite(p, on) } },
                    onHide: { Task { await hide(p) } },
                    onReported: { blocked, message in reported(p, blocked: blocked, message) },
                    onBlock: { Task { await block(p) } },
                    notices: notices
                )
            }
        }
        .task(id: key) { await load() }
        // Among other people now (looking for friends, or no longer): nobody from before stays on screen.
        .onChange(of: friends) {
            profiles = []
            nextCursor = nil
            moreError = nil
            openId = nil
            asking = nil
            loading = true
        }
        // Not under an open profile: it would close.
        .onReturn { if openId == nil { await load(quietly: true) } }
        .onChange(of: answered) { old, new in
            let gone = Set(new.dropFirst(old.count))
            profiles.removeAll { gone.contains($0.id) }
        }
        .onChange(of: unstarred) { old, new in
            let gone = Set(new.dropFirst(old.count))
            for i in profiles.indices where gone.contains(profiles[i].id) { profiles[i].favorite = false }
        }
        .onChange(of: NetworkMonitor.shared.isOnline) { _, online in
            if online && loadError != nil { attempt += 1 }
            if online && moreError != nil { Task { await loadMore() } }
        }
    }

    private var filtering: Bool { filter != DiscoverFilter() }

    private func apply(_ f: DiscoverFilter) {
        minAge = f.minAge
        maxAge = f.maxAge
        atoll = f.atoll ?? ""
        let status = f.maritalStatus.sorted().joined(separator: ",")
        if friends {
            // What someone to marry should be looking for waits until they're looking for that again.
            friendsMaritalStatus = status
        } else {
            maritalStatus = status
            lookingFor = f.lookingFor.sorted().joined(separator: ",")
        }
        showFilter = false
    }

    private struct LoadKey: Equatable {
        var filter: DiscoverFilter
        var attempt: Int
        var reload: Int
        var friends: Bool
    }

    private var key: LoadKey { LoadKey(filter: filter, attempt: attempt, reload: reload, friends: friends) }

    private var subtitle: String {
        if onBreak { return "You're taking a break: nobody new sees you" }
        if !swiped, !loading, profiles.count > 1 { return "Swipe up to see the next person" }
        // Only a real total: with more to load, the number here would just be the first page.
        if loading || profiles.isEmpty || nextCursor != nil || loadedKey == nil { return checkedOnly ? "Showing verified people only" : "" }
        if atEnd, profiles.count > 1 { return "That's everyone for now" }
        guard filtering else { return profiles.count == 1 ? "1 person to meet" : "\(profiles.count) people to meet" }
        return profiles.count == 1 ? "1 person matches your filters" : "\(profiles.count) people match your filters"
    }

    /// `quietly`: back in the app, so nothing changes under a profile that's opened meanwhile.
    private func load(quietly: Bool = false) async {
        let key = self.key
        // Back from another tab or a profile: the same people, at the same place.
        if key == loadedKey, !profiles.isEmpty, Date.now.timeIntervalSince(loadedAt) < 15 * 60 { return }
        loading = profiles.isEmpty
        // Cancelled by a newer load: that one is still busy.
        defer { if !Task.isCancelled, key == self.key { loading = false } }
        do {
            // A filter change or refresh starts from the top.
            let page = try await model.repository.discover(filter, cursor: nil)
            guard key == self.key else { return }
            if quietly, openId != nil, !profiles.isEmpty { return }
            profiles = page.profiles
            nextCursor = page.nextCursor
            moreError = nil
            loadError = nil
            loadedKey = key
            shownFilter = key.filter
            loadedAt = .now
            atEnd = false
            if openFirst && openId == nil { openId = profiles.first?.id }
        } catch {
            if Task.isCancelled || key != self.key { return }
            loadedKey = nil
            // A failed refresh keeps the cards already shown, and where they go on. But people from another
            // filter would look like the answer to this one.
            if shownFilter != key.filter {
                profiles = []
                nextCursor = nil
                moreError = nil
            }
            if profiles.isEmpty { loadError = friendlyMessage(error, fallback: "Couldn't load people. Try again.") }
        }
    }

    /// Appends the next page once the last card is reached.
    private func loadMore() async {
        guard let cursor = nextCursor, !loadingMore else { return }
        loadingMore = true
        defer { loadingMore = false }
        let f = filter
        // Dropped if a refresh or filter change happened meanwhile.
        let page: DiscoverPage
        do {
            page = try await model.repository.discover(f, cursor: cursor)
        } catch {
            if f == filter, cursor == nextCursor { moreError = friendlyMessage(error, fallback: "Couldn't load more people. Try again.") }
            return
        }
        guard f == filter, cursor == nextCursor else { return }
        moreError = nil
        let shown = Set(profiles.map(\.id))
        profiles += page.profiles.filter { !shown.contains($0.id) }
        nextCursor = page.nextCursor
    }

    private func remove(_ p: Profile) {
        if openId == p.id { openId = nil }
        let wasLast = p.id == profiles.last?.id
        withAnimation(.snappy) { profiles.removeAll { $0.id == p.id } }
        // The card that triggers the next page is gone, so ask now.
        if wasLast { Task { await loadMore() } }
    }

    private func ask(_ p: Profile) {
        if !sending.contains(p.id) { asking = p }
    }

    private func sendInterest(_ p: Profile, _ question: String?) async {
        guard sending.insert(p.id).inserted else { return }
        defer { sending.remove(p.id) }
        let words = ContactWords(friends: friends)
        do {
            let r = try await model.repository.sendInterest(p.id, question: question)
            remove(p)
            if r.status == "matched" { onMatch() }
            notices.show(r.status == "matched" ? words.matched : words.sent)
        } catch {
            if isGone(error) { remove(p) }
            notices.show(words.notSent(error))
        }
    }

    private func hide(_ p: Profile) async {
        let index = profiles.firstIndex { $0.id == p.id }
        do {
            try await model.repository.setHidden(p.id, true)
            remove(p)
            notices.show("You won't see \(p.displayName) for a while.") { Task { await unhide(p, at: index) } }
        } catch {
            notices.show(friendlyMessage(error, fallback: Self.saveFailed))
        }
    }

    private func unhide(_ p: Profile, at index: Int?) async {
        do {
            try await model.repository.setHidden(p.id, false)
            guard let index, !profiles.contains(where: { $0.id == p.id }) else { return }
            withAnimation(.snappy) { profiles.insert(p, at: min(index, profiles.count)) }
        } catch {
            notices.show(friendlyMessage(error, fallback: Self.saveFailed))
        }
    }

    private func block(_ p: Profile) async {
        do {
            try await model.repository.block(p.id)
            remove(p)
        } catch {
            notices.show(friendlyMessage(error, fallback: "Couldn't block. Try again."))
        }
    }

    private func reported(_ p: Profile, blocked: Bool, _ message: String) {
        if blocked { remove(p) }
        notices.show(message)
    }

    private func setFavorite(_ p: Profile, _ on: Bool) async {
        do {
            try await model.repository.setFavorite(p.id, on)
            if let i = profiles.firstIndex(where: { $0.id == p.id }) { profiles[i].favorite = on }
        } catch {
            notices.show(friendlyMessage(error, fallback: Self.saveFailed))
        }
    }

    private static let saveFailed = "Couldn't save that. Check your connection and try again."
}

private struct FilterSheet: View {
    @State var filter: DiscoverFilter
    var seekingOptions: [(String, String)]
    var showsMen: Bool
    var onApply: (DiscoverFilter) -> Void
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack {
                    Text("Filters").font(.title2.weight(.semibold))
                    Spacer()
                    if filter != DiscoverFilter() {
                        Button("Clear filters") { onApply(DiscoverFilter()) }.foregroundStyle(Palette.of(scheme).accent)
                    }
                }
                if showsMen {
                    // They set the answers under Status and Looking for, so those always show what is left out.
                    VStack(spacing: 12) {
                        hideSwitch("Hide married men", marriedAnswers, maritalOptions, $filter.maritalStatus)
                        hideSwitch("Hide men looking for another wife", anotherWifeAnswers, seekingOptions, $filter.lookingFor)
                    }
                }
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text("Age").font(.headline)
                        Spacer()
                        Text("\(filter.minAge)–\(shownMax.wrappedValue)\(noLimit ? "+" : "")")
                            .font(.headline)
                            .foregroundStyle(Palette.of(scheme).accent)
                    }
                    AgeRangeSlider(lower: $filter.minAge, upper: shownMax, bounds: 18...DiscoverFilter.sliderEnd, tint: Palette.of(scheme).accent)
                }
                // Under each other at the largest text sizes, where long atoll names don't fit beside the title.
                let row = textSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) : AnyLayout(HStackLayout())
                row {
                    Text("Atoll").font(.headline).accessibilityHidden(true)
                    if !textSize.isAccessibilitySize { Spacer() }
                    Menu {
                        Picker("Atoll", selection: $filter.atoll) {
                            Text("Any atoll").tag(String?.none)
                            ForEach(atolls, id: \.self) { Text($0).tag(String?.some($0)) }
                        }
                    } label: {
                        HStack(spacing: 6) {
                            Text(filter.atoll ?? "Any atoll").multilineTextAlignment(.leading)
                            Image(systemName: "chevron.up.chevron.down").font(.footnote)
                        }
                        .foregroundStyle(Palette.of(scheme).accent)
                        .frame(minHeight: 44)
                    }
                    .accessibilityLabel("Atoll")
                    .accessibilityValue(filter.atoll ?? "Any atoll")
                }
                choices("Status", maritalOptions, $filter.maritalStatus)
                if !seekingOptions.isEmpty { choices("Looking for", seekingOptions, $filter.lookingFor) }
            }
            .padding(24)
        }
        // Stays in sight: nothing changes until it's tapped.
        .safeAreaBar(edge: .bottom) {
            Button {
                onApply(filter)
            } label: {
                Text("Show people").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
            }
            .buttonStyle(.primary)
            .padding(.horizontal, 24)
            .padding(.vertical, 12)
        }
    }

    private var noLimit: Bool { filter.maxAge >= DiscoverFilter.sliderEnd }

    /// The slider's end means no upper limit.
    private var shownMax: Binding<Int> {
        Binding(get: { min(filter.maxAge, DiscoverFilter.sliderEnd) },
                set: { filter.maxAge = $0 >= DiscoverFilter.sliderEnd ? DiscoverFilter.noMaxAge : $0 })
    }

    @ViewBuilder
    private func hideSwitch(_ title: String, _ answers: Set<String>, _ options: [(String, String)], _ chosen: Binding<Set<String>>) -> some View {
        let offered = Set(options.map(\.0))
        if !offered.isDisjoint(with: answers) {
            Toggle(isOn: Binding(
                get: { leavesOut(answers, chosen: chosen.wrappedValue) },
                set: { chosen.wrappedValue = leaveOut(answers, chosen: chosen.wrappedValue, offered: offered, on: $0) }
            )) {
                Text(title).font(.headline)
            }
            .tint(Palette.of(scheme).accent)
        }
    }

    /// Pick any number of answers; none picked shows everyone.
    private func choices(_ title: String, _ options: [(String, String)], _ selected: Binding<Set<String>>) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(title).font(.headline)
                Spacer()
                if selected.wrappedValue.isEmpty {
                    Text("Any").font(.headline).foregroundStyle(Palette.of(scheme).accent)
                }
            }
            ChipFlow(spacing: 8, lineSpacing: textSize.isAccessibilitySize ? 8 : 0) {
                ForEach(options, id: \.0) { value, label in
                    let on = selected.wrappedValue.contains(value)
                    InterestChip(label: label, selected: on) {
                        if on { selected.wrappedValue.remove(value) } else { selected.wrappedValue.insert(value) }
                    }
                }
            }
        }
    }
}

/// The profile card: the person's flower or sea art fills the card, and their name, quick facts
/// and own words sit on the dark fade at the bottom. The art is the one bright thing on the screen.
struct ProfileCard: View {
    @Environment(\.viewer) private var viewer
    var profile: Profile
    var onInterest: (() -> Void)?
    var onFavorite: ((Bool) -> Void)?
    var onBlock: (() -> Void)?
    /// "Not for me": leaves them out of Discover for a while.
    var onHide: (() -> Void)?
    /// After a report: whether they were blocked too, and what to tell the user.
    var onReported: ((Bool, String) -> Void)?
    /// Opens the full profile; tapping the card anywhere that isn't a button.
    var onOpen: (() -> Void)?

    @State private var confirmBlock = false
    @State private var reporting = false
    @State private var bioFullHeight: CGFloat = 0
    @State private var bioShownHeight: CGFloat = 0

    private var accent: Color { Palette.dark.accent }

    var body: some View {
        ZStack {
            ProfileArt(seed: profile.id, art: profile.art, hue: profile.artHue)
            // On a small phone or with large text, the least important words go first; the profile has them all.
            ViewThatFits(in: .vertical) {
                details(.all, about: true)
                details(.all, about: false)
                details(.main, about: false)
                details(.none, about: false)
            }
            .frame(maxHeight: .infinity, alignment: .bottom)
            VStack(spacing: 0) {
                if onBlock != nil, onReported != nil {
                    HStack {
                        Spacer()
                        Menu {
                            if let onHide { Button("Not for me", systemImage: "eye.slash", action: onHide) }
                            Button("Report", systemImage: "flag") { reporting = true }
                            Button("Block", systemImage: "hand.raised", role: .destructive) { confirmBlock = true }
                        } label: {
                            // Its own dark circle: glass over light flowers hides the dots.
                            Image(systemName: "ellipsis")
                                .font(.headline)
                                .foregroundStyle(.white)
                                .frame(width: 44, height: 44)
                                .background(.black.opacity(0.5), in: .circle)
                                .contentShape(.circle)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("More")
                    }
                    .padding(12)
                }
                Spacer(minLength: 0)
            }
        }
        .clipShape(.rect(cornerRadius: 24))
        .contentShape(.rect(cornerRadius: 24))
        .onTapGesture { onOpen?() }
        .accessibilityAction(named: "Open profile") { onOpen?() }
        // With the fade at the bottom, the card reads best with light text in both themes.
        .environment(\.colorScheme, .dark)
        .blockConfirmation(profile.displayName, isPresented: $confirmBlock) { onBlock?() }
        .reportSheet(profile, isPresented: $reporting) { blocked, message in onReported?(blocked, message) }
    }

    /// How far the dark area reaches above the words.
    private static let fade: CGFloat = 88

    /// `main`: whether they're verified, and where they live.
    private enum Facts { case none, main, all }

    private func details(_ facts: Facts, about: Bool) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(profile.displayName)
                    .font(.title.weight(.semibold))
                    .lineLimit(2)
                    .environment(\.layoutDirection, profile.displayName.contentDirection)
                Text("\(profile.age)")
                    .font(.title2)
                    .monospacedDigit()
                    .foregroundStyle(Palette.muted)
            }
            if facts != .none, facts == .all || profile.idChecked == true || !profile.place.isEmpty { ChipFlow(spacing: 8) {
                if profile.idChecked == true { FactChip(icon: "checkmark.seal", text: "Verified", strong: true) }
                if !profile.place.isEmpty { FactChip(icon: "mappin", text: profile.place) }
                if facts == .all {
                    if profile.nameHidden { FactChip(icon: "eye.slash", text: "Name hidden") }
                    if let cm = profile.heightCm { FactChip(icon: "ruler", text: "\(cm) cm") }
                    if !profile.job.isBlank { FactChip(icon: "briefcase", text: profile.job) }
                    if !profile.education.isBlank { FactChip(icon: "graduationcap", text: profile.education) }
                    FactChip(icon: "person", text: profile.maritalLabel)
                    FactChip(icon: profile.lookingFor == "friendship" ? "person.2" : "heart", text: seekingPhrase(profile.lookingFor))
                }
            } }
            if about, !profile.about.isBlank {
                VStack(alignment: .leading, spacing: 4) {
                    Text(profile.about)
                        .lineLimit(3)
                        .multilineTextAlignment(.leading)
                        .contentDirection(of: profile.about)
                        // Compare against the full height to know whether "Read more" is needed.
                        .background {
                            Text(profile.about).fixedSize(horizontal: false, vertical: true)
                                .hidden()
                                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { full in
                                    bioFullHeight = full
                                }
                        }
                        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { shown in
                            bioShownHeight = shown
                        }
                    if onOpen != nil && bioFullHeight > bioShownHeight + 1 {
                        Text("Read more").font(.subheadline.weight(.medium)).foregroundStyle(accent)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .environment(\.layoutDirection, profile.about.contentDirection)
            }
            if onInterest != nil || onFavorite != nil {
                HStack(spacing: 12) {
                    if let onInterest {
                        let words = ContactWords(profile, viewer: viewer?.wrappedValue)
                        Button(action: onInterest) {
                            Label(words.ask, systemImage: words.friends ? "hand.wave" : "heart")
                                .font(.headline)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 4)
                        }
                        .buttonStyle(.primary)
                    }
                    if let onFavorite {
                        let fav = profile.favorite == true
                        Button {
                            onFavorite(!fav)
                        } label: {
                            Image(systemName: fav ? "star.fill" : "star")
                                .font(.title3)
                                .foregroundStyle(fav ? accent : .white)
                                .frame(width: 44, height: 44)
                                // Dark like the menu's: glass can turn pale here.
                                .background(.black.opacity(0.5), in: .circle)
                                .contentShape(.circle)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(fav ? "Remove favourite" : "Add favourite")
                    }
                }
                // Larger than this the words don't fit the button any more.
                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            }
        }
        .padding([.horizontal, .bottom], 20)
        .padding(.top, Self.fade)
        .frame(maxWidth: .infinity, alignment: .leading)
        // The dark area starts above the words and grows with them, so they never sit on light flowers.
        .background {
            VStack(spacing: 0) {
                LinearGradient(colors: [.clear, .black.opacity(0.6)], startPoint: .top, endPoint: .bottom).frame(height: Self.fade)
                LinearGradient(colors: [.black.opacity(0.6), .black.opacity(0.85)], startPoint: .top, endPoint: .bottom)
            }
        }
    }
}

/// One quick fact (island, job, ...): a small line icon and the words, no pill.
struct FactChip: View {
    var icon: String
    var text: String
    var wraps = false
    var strong = false
    @ScaledMetric var gap: CGFloat = 6

    var body: some View {
        HStack(spacing: gap) {
            Image(systemName: icon)
                .font(.footnote)
                .iconWidth(16)
            Text(text)
                .font(.subheadline)
                .lineLimit(wraps ? nil : 1)
                .environment(\.layoutDirection, text.contentDirection)
        }
        .foregroundStyle(strong ? AnyShapeStyle(.primary) : AnyShapeStyle(Palette.muted))
        .padding(.trailing, 8)
    }
}

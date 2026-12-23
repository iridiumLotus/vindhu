import SwiftUI

struct DiscoverView: View {
    @Environment(AppModel.self) private var model
    var myGender: String
    /// Demo screenshots: open the first profile once loaded.
    var openFirst = false
    // Filters are kept between launches.
    @AppStorage("discover.minAge") private var minAge = DiscoverFilter().minAge
    @AppStorage("discover.maxAge") private var maxAge = DiscoverFilter().maxAge
    @AppStorage("discover.atoll") private var atoll = ""
    // Several answers, as "a,b".
    @AppStorage("discover.maritalStatus") private var maritalStatus = ""
    @AppStorage("discover.lookingFor") private var lookingFor = ""
    @State private var profiles: [Profile] = []
    /// Where the next page starts; nil when everyone has been loaded.
    @State private var nextCursor: String?
    @State private var loadingMore = false
    @State private var loading = true
    @State private var loadError: String?
    @State private var attempt = 0
    @State private var showFilter = false
    @State private var toast: String?
    @State private var openId: String?

    /// What the people shown here can be looking for: they're the opposite gender.
    private var seekingOptions: [(String, String)] { lookingForOptions(gender: myGender == "female" ? "male" : "female") }

    private var filter: DiscoverFilter {
        DiscoverFilter(minAge: minAge, maxAge: maxAge, atoll: atoll.isEmpty ? nil : atoll,
                       maritalStatus: Self.answers(maritalStatus, maritalOptions), lookingFor: Self.answers(lookingFor, seekingOptions))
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
            } else if profiles.isEmpty {
                EmptyStateView(title: "That's everyone for now", message: "Try widening your filters, or check back later.", systemImage: "sparkles")
            } else {
                ScrollView(.vertical) {
                    LazyVStack(spacing: 16) {
                        ForEach(profiles) { p in
                            ProfileCard(
                                profile: p,
                                onInterest: { Task { await sendInterest(p) } },
                                onFavorite: { on in Task { await setFavorite(p, on) } },
                                onBlock: { Task { await block(p) } },
                                onReport: { reason in Task { await report(p, reason) } },
                                onOpen: { openId = p.id }
                            )
                            .containerRelativeFrame(.vertical) { h, _ in h - 16 }
                            .onAppear { if p.id == profiles.last?.id { Task { await loadMore() } } }
                        }
                    }
                    .scrollTargetLayout()
                    .padding(.horizontal, 16)
                }
                .scrollTargetBehavior(.viewAligned)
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
            .accessibilityLabel("Filters")
        }
        .appBackground()
        .overlay(alignment: .bottom) {
            if let toast {
                Text(toast)
                    .font(.subheadline.weight(.medium))
                    .padding(.horizontal, 18)
                    .padding(.vertical, 12)
                    .glassEffect(in: .capsule)
                    .padding(.bottom, 12)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .sheet(isPresented: $showFilter) {
            FilterSheet(filter: filter, seekingOptions: seekingOptions) { f in
                minAge = f.minAge
                maxAge = f.maxAge
                atoll = f.atoll ?? ""
                maritalStatus = f.maritalStatus.sorted().joined(separator: ",")
                lookingFor = f.lookingFor.sorted().joined(separator: ",")
                showFilter = false
            }
            .presentationDetents([.large])
        }
        .navigationDestination(item: $openId) { id in
            if let p = profiles.first(where: { $0.id == id }) {
                ProfileDetailView(
                    profile: p,
                    onInterest: { Task { await sendInterest(p) } },
                    onFavorite: { on in Task { await setFavorite(p, on) } },
                    onReport: { reason in Task { await report(p, reason) } },
                    onBlock: { Task { await block(p) } }
                )
            }
        }
        .task(id: LoadKey(filter: filter, attempt: attempt)) { await load() }
        .onChange(of: NetworkMonitor.shared.isOnline) { _, online in
            if online && loadError != nil { attempt += 1 }
        }
    }

    private struct LoadKey: Equatable {
        var filter: DiscoverFilter
        var attempt: Int
    }

    private var subtitle: String {
        if loading || profiles.isEmpty { return "" }
        return profiles.count == 1 ? "1 person matches your filters" : "\(profiles.count) people match your filters"
    }

    private func load() async {
        loading = profiles.isEmpty
        defer { loading = false }
        do {
            // A filter change or refresh starts from the top.
            let page = try await model.repository.discover(filter, cursor: nil)
            profiles = page.profiles
            nextCursor = page.nextCursor
            loadError = nil
            if openFirst && openId == nil { openId = profiles.first?.id }
        } catch {
            // A failed refresh keeps the cards already shown, but they may not match the filter's cursor.
            nextCursor = nil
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
        guard let page = try? await model.repository.discover(f, cursor: cursor),
              f == filter, cursor == nextCursor else { return }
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

    private func sendInterest(_ p: Profile) async {
        guard let r = try? await model.repository.sendInterest(p.id) else {
            show("Couldn't send. Check your connection and try again.")
            return
        }
        remove(p)
        show(r.status == "matched" ? "It's a match. Say salaam in Chats" : "Interest sent. If they feel the same, it's a match")
    }

    private func block(_ p: Profile) async {
        do {
            try await model.repository.block(p.id)
            remove(p)
        } catch {
            show(friendlyMessage(error, fallback: "Couldn't block. Try again."))
        }
    }

    private func report(_ p: Profile, _ reason: ReportReason) async {
        do {
            try await model.repository.report(p.id, reason: reason, evidence: [])
            show("Thanks. Our team will review this profile.")
        } catch {
            show(friendlyMessage(error, fallback: "Couldn't send your report. Try again."))
        }
    }

    private func setFavorite(_ p: Profile, _ on: Bool) async {
        guard (try? await model.repository.setFavorite(p.id, on)) != nil,
              let i = profiles.firstIndex(where: { $0.id == p.id }) else { return }
        profiles[i].favorite = on
    }

    private func show(_ message: String) {
        withAnimation(.spring) { toast = message }
        Task {
            try? await Task.sleep(for: .seconds(2.5))
            withAnimation(.spring) { toast = nil }
        }
    }
}

private struct FilterSheet: View {
    @State var filter: DiscoverFilter
    var seekingOptions: [(String, String)]
    var onApply: (DiscoverFilter) -> Void
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Text("Filters").font(.title2.weight(.semibold))
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text("Age").font(.headline)
                        Spacer()
                        Text("\(filter.minAge)–\(filter.maxAge)\(filter.maxAge >= 70 ? "+" : "")")
                            .font(.headline)
                            .foregroundStyle(Palette.of(scheme).accent)
                    }
                    AgeRangeSlider(lower: $filter.minAge, upper: $filter.maxAge, bounds: 18...70, tint: Palette.of(scheme).accent)
                }
                Picker("Atoll", selection: $filter.atoll) {
                    Text("Any atoll").tag(String?.none)
                    ForEach(atolls, id: \.self) { Text($0).tag(String?.some($0)) }
                }
                .pickerStyle(.menu)
                choices("Status", maritalOptions, $filter.maritalStatus)
                choices("Looking for", seekingOptions, $filter.lookingFor)
                Button {
                    onApply(filter)
                } label: {
                    Text("Show people").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
                }
                .buttonStyle(.primary)
            }
            .padding(24)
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
            ChipFlow(spacing: 8) {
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
    var profile: Profile
    var onInterest: (() -> Void)?
    var onFavorite: ((Bool) -> Void)?
    var onBlock: (() -> Void)?
    var onReport: ((ReportReason) -> Void)?
    /// Opens the full profile; tapping the card anywhere that isn't a button.
    var onOpen: (() -> Void)?

    @State private var confirmBlock = false
    @State private var bioFullHeight: CGFloat = 0
    @State private var bioShownHeight: CGFloat = 0

    private var accent: Color { Palette.dark.accent }

    var body: some View {
        ZStack {
            ProfileArt(seed: profile.id, art: profile.art, hue: profile.artHue)
            // A fade towards the bottom keeps the light text readable over light flowers.
            LinearGradient(stops: [
                .init(color: .clear, location: 0),
                .init(color: .clear, location: 0.3),
                .init(color: .black.opacity(0.6), location: 0.5),
                .init(color: .black.opacity(0.85), location: 1),
            ], startPoint: .top, endPoint: .bottom)
            VStack(spacing: 0) {
                if let onBlock, let onReport {
                    HStack {
                        Spacer()
                        Menu {
                            ForEach(ReportReason.onProfile) { r in
                                Button("Report: \(r.label)", systemImage: "flag") { onReport(r) }
                            }
                            Button("Block", systemImage: "hand.raised", role: .destructive) { confirmBlock = true }
                        } label: {
                            Image(systemName: "ellipsis").frame(width: 40, height: 40)
                        }
                        .buttonStyle(.glass)
                        .buttonBorderShape(.circle)
                        .accessibilityLabel("More")
                    }
                    .padding(12)
                }
                Spacer(minLength: 0)
                details
            }
        }
        .clipShape(.rect(cornerRadius: 24))
        .contentShape(.rect(cornerRadius: 24))
        .onTapGesture { onOpen?() }
        .accessibilityAction(named: "Open profile") { onOpen?() }
        // With the fade at the bottom, the card reads best with light text in both themes.
        .environment(\.colorScheme, .dark)
        .blockConfirmation(profile.displayName, isPresented: $confirmBlock) { onBlock?() }
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(profile.displayName)
                    .font(.title.weight(.semibold))
                    .lineLimit(2)
                    .environment(\.layoutDirection, profile.displayName.contentDirection)
                Text("\(profile.age)")
                    .font(.title2)
                    .monospacedDigit()
                    .foregroundStyle(.secondary)
            }
            ChipFlow(spacing: 8) {
                if profile.nameHidden { FactChip(icon: "eye.slash", text: "Name hidden") }
                if !profile.place.isEmpty { FactChip(icon: "mappin", text: profile.place) }
                if let cm = profile.heightCm { FactChip(icon: "ruler", text: "\(cm) cm") }
                if !profile.job.isBlank { FactChip(icon: "briefcase", text: profile.job) }
                if !profile.education.isBlank { FactChip(icon: "graduationcap", text: profile.education) }
                FactChip(icon: "person", text: profile.maritalLabel)
                FactChip(icon: "heart", text: seekingPhrase(profile.lookingFor))
            }
            if !profile.about.isBlank {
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
                        Button(action: onInterest) {
                            Label("I'm interested", systemImage: "heart")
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
                        }
                        .buttonStyle(.glass)
                        .buttonBorderShape(.circle)
                        .accessibilityLabel(fav ? "Remove favourite" : "Add favourite")
                    }
                }
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// One quick fact (island, job, ...): a small line icon and the words, no pill.
struct FactChip: View {
    var icon: String
    var text: String
    var wraps = false

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: icon)
                .font(.footnote)
                .frame(width: 16)
            Text(text)
                .font(.subheadline)
                .lineLimit(wraps ? nil : 1)
                .environment(\.layoutDirection, text.contentDirection)
        }
        .foregroundStyle(.secondary)
        .padding(.trailing, 8)
    }
}

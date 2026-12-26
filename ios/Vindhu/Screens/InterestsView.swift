import SwiftUI

struct InterestsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dynamicTypeSize) private var textSize
    /// Accepted: goes to Chats.
    var onMatched: () -> Void
    /// Someone answered, asked or blocked here, who no longer belongs in Discover.
    var onAnswered: (String) -> Void = { _ in }
    var onMatch: () -> Void = {}
    var onUnstarred: (String) -> Void = { _ in }
    /// Someone may be back in Discover.
    var onWithdrawn: () -> Void = {}
    /// How many wait for an answer, as far as this list knows.
    var onWaiting: (Int) -> Void = { _ in }
    /// Shared by the tabs.
    var notices: Notices

    @State private var tab = "received"
    @State private var rows: [Profile] = []
    @State private var loading = true
    @State private var loadError: String?
    /// The list that's on screen: coming back to it from a profile or another tab keeps it there while it loads again.
    @State private var loadedTab: String?
    @State private var openId: String?
    @State private var accepting: Profile?

    var body: some View { acceptQuestion(list) }

    private var list: some View {
        ScrollView {
            VStack(spacing: 12) {
                Choices(options: [("received", "Received"), ("sent", "Sent"), ("favourites", "Favourites")], selection: $tab)
                    .padding(.bottom, 8)
                if loading {
                    ProgressView().padding(40)
                } else if let loadError {
                    ErrorRetryView(message: loadError, onRetry: { Task { await load() } })
                } else if rows.isEmpty {
                    EmptyStateView(title: emptyTitle, message: emptyMessage, systemImage: "heart")
                } else {
                    ForEach(rows) { p in
                        // A tap gesture rather than a Button, so the Accept/Decline buttons inside keep working.
                        row(p)
                            .contentShape(.rect)
                            .onTapGesture { openId = p.id }
                            .accessibilityAction(named: "Open profile") { openId = p.id }
                    }
                }
            }
            .padding(.horizontal, 16)
        }
        .tabScreen("Interests", subtitle: subtitle)
        .appBackground()
        .noticeHost(notices)
        .navigationDestination(item: $openId) { id in
            if let p = rows.first(where: { $0.id == id }) { detail(p) }
        }
        .task(id: tab) { await load(quietly: loadedTab == tab) }
        .onReturn { await load(quietly: true) }
        .onChange(of: NetworkMonitor.shared.isOnline) { _, online in
            if online && loadError != nil { Task { await load() } }
        }
    }

    private var subtitle: String {
        switch tab {
        case "received": "Accept an interest to start chatting"
        case "sent": "Waiting for their answer"
        default: "Only you can see who you star"
        }
    }

    @ViewBuilder
    private func detail(_ p: Profile) -> some View {
        switch tab {
        case "received":
            ProfileDetailView(profile: p, onAccept: { Task { await accept(p) } }, onDecline: { Task { await decline(p) } },
                              onReported: { reported(p, blocked: $0, $1) }, onBlock: { Task { await block(p) } }, notices: notices)
        case "sent":
            ProfileDetailView(profile: p, onWithdraw: { Task { await withdraw(p) } },
                              onReported: { reported(p, blocked: $0, $1) }, onBlock: { Task { await block(p) } }, notices: notices)
        default:
            ProfileDetailView(profile: { var f = p; f.favorite = true; return f }(),
                              // Not to someone already asked or matched.
                              onInterest: p.contact == nil ? { Task { await interest(p) } } : nil,
                              onFavorite: { on in if !on { Task { await unfavourite(p) } } },
                              onReported: { reported(p, blocked: $0, $1) }, onBlock: { Task { await block(p) } }, notices: notices)
        }
    }

    private func drop(_ p: Profile) {
        if openId == p.id { openId = nil }
        withAnimation { rows.removeAll { $0.id == p.id } }
        if tab == "received" { onWaiting(rows.count) }
    }

    /// The interest was answered or withdrawn while the list was open. They may be a match now, so Chats looks again.
    private func noLongerThere(_ p: Profile) {
        // A second tap while the first was still on its way.
        guard rows.contains(where: { $0.id == p.id }) else { return }
        drop(p)
        onMatch()
        notices.show("This interest is no longer waiting.")
    }

    private func accept(_ p: Profile) async {
        do {
            _ = try await model.repository.accept(p.id)
            drop(p)
            onAnswered(p.id)
            onMatched()
        } catch where isGone(error) {
            noLongerThere(p)
        } catch {
            notices.show(friendlyMessage(error, fallback: "Couldn't accept. Check your connection and try again."))
        }
    }

    private func decline(_ p: Profile) async {
        do {
            let index = rows.firstIndex { $0.id == p.id } ?? 0
            try await model.repository.decline(p.id)
            drop(p)
            onAnswered(p.id)
            notices.show("Declined \(p.displayName).") { Task { await undoDecline(p, at: index) } }
        } catch where isGone(error) {
            noLongerThere(p)
        } catch {
            notices.show(friendlyMessage(error, fallback: "Couldn't decline. Check your connection and try again."))
        }
    }

    private func undoDecline(_ p: Profile, at index: Int) async {
        do {
            try await model.repository.undoDecline(p.id)
            guard tab == "received" else {
                // Another list is open: count again.
                if let received = try? await model.repository.interests(.received) { onWaiting(received.count) }
                return
            }
            guard !rows.contains(where: { $0.id == p.id }) else { return }
            withAnimation { rows.insert(p, at: min(index, rows.count)) }
            onWaiting(rows.count)
        } catch {
            notices.show("Couldn't undo that.")
        }
    }

    private func withdraw(_ p: Profile) async {
        do {
            try await model.repository.withdrawInterest(p.id)
            drop(p)
            onWithdrawn()
            notices.show("Interest withdrawn.")
        } catch where isGone(error) {
            noLongerThere(p)
        } catch {
            notices.show(friendlyMessage(error, fallback: "Couldn't withdraw. Check your connection and try again."))
        }
    }

    private func interest(_ p: Profile) async {
        do {
            let r = try await model.repository.sendInterest(p.id)
            openId = nil
            if let i = rows.firstIndex(where: { $0.id == p.id }) { rows[i].contact = r.status }
            onAnswered(p.id)
            if r.status == "matched" { onMatch() }
            notices.show(r.status == "matched" ? "It's a match. Say salaam in Chats" : "Interest sent. If they feel the same, it's a match")
        } catch {
            if isGone(error) { drop(p) }
            notices.show(interestMessage(error))
        }
    }

    private func unfavourite(_ p: Profile) async {
        do {
            try await model.repository.setFavorite(p.id, false)
            drop(p)
            onUnstarred(p.id)
        } catch {
            notices.show(friendlyMessage(error, fallback: "Couldn't save that. Check your connection and try again."))
        }
    }

    private func block(_ p: Profile) async {
        do {
            try await model.repository.block(p.id)
            drop(p)
            onAnswered(p.id)
        } catch {
            notices.show(friendlyMessage(error, fallback: "Couldn't block. Try again."))
        }
    }

    private func reported(_ p: Profile, blocked: Bool, _ message: String) {
        if blocked {
            drop(p)
            onAnswered(p.id)
        }
        notices.show(message)
    }

    /// One tap makes a match, so say who it is and what they're looking for first.
    private func acceptQuestion<V: View>(_ content: V) -> some View {
        let shown = Binding(get: { accepting != nil }, set: { if !$0 { accepting = nil } })
        return content.alert("Accept \(accepting?.displayName ?? "")'s interest?", isPresented: shown, presenting: accepting) { p in
            Button("Accept") { Task { await accept(p) } }
            Button("See profile") { openId = p.id }
            Button("Cancel", role: .cancel) {}
        } message: { p in
            Text(acceptText(p))
        }
    }

    private func acceptText(_ p: Profile) -> String {
        let who = [String(p.age), p.place].filter { !$0.isEmpty }.joined(separator: ", ")
        return "\(who). \(p.maritalLabel). \(seekingPhrase(p.lookingFor)). \(p.idChecked == true ? "Verified. " : "")You'll be matched and can chat."
    }

    /// Their status, and that they're looking for another wife when they are: worth knowing before accepting.
    private func statusLine(_ p: Profile) -> String {
        ["second_wife", "third_wife", "fourth_wife"].contains(p.lookingFor)
            ? "\(p.maritalLabel) · \(seekingPhrase(p.lookingFor))" : p.maritalLabel
    }

    private func row(_ p: Profile) -> some View {
        CardRow {
            // With very large text the buttons go under the words.
            let layout = textSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12)) : AnyLayout(HStackLayout(spacing: 12))
            layout {
                Avatar(seed: p.id, art: p.art, hue: p.artHue)
                VStack(alignment: .leading, spacing: 2) {
                    Text(p.displayName).font(.headline).environment(\.layoutDirection, p.displayName.contentDirection)
                    Text([String(p.age), p.place, p.idChecked == true ? "Verified" : ""].filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption).foregroundStyle(Palette.muted)
                    if tab == "received" {
                        Text(statusLine(p)).font(.caption).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
                    }
                    if let line = p.contactLine { Text(line).font(.caption).foregroundStyle(Palette.of(scheme).accent) }
                    if !p.job.isEmpty { Text(p.job).font(.caption).foregroundStyle(Palette.muted).lineLimit(2) }
                }
                Spacer(minLength: 0)
                if tab != "received" {
                    Image(systemName: "chevron.right").foregroundStyle(.tertiary)
                }
                if tab == "received" {
                    HStack(spacing: 8) {
                        Button {
                            Task { await decline(p) }
                        } label: { Image(systemName: "xmark").frame(width: 30, height: 30) }
                            .buttonStyle(.bordered)
                            .buttonBorderShape(.circle)
                            .tint(Color.secondary)
                            .accessibilityLabel("Decline \(p.displayName)")
                        Button {
                            accepting = p
                        } label: { Image(systemName: "checkmark").frame(width: 30, height: 30) }
                            .buttonStyle(.borderedProminent)
                            .buttonBorderShape(.circle)
                            .tint(Palette.tint)
                            .foregroundStyle(Palette.of(scheme).onAccent)
                            .accessibilityLabel("Accept \(p.displayName)")
                    }
                }
            }
        }
    }

    private var emptyTitle: String {
        switch tab {
        case "received": "No new interests"
        case "sent": "Nothing pending"
        default: "No favourites yet"
        }
    }

    private var emptyMessage: String {
        switch tab {
        case "received": "When someone sends you an interest, it shows up here."
        case "sent": "Interests you send wait here until they're answered. Not everyone says yes."
        default: "Tap the star on a profile to keep it here."
        }
    }

    /// `quietly` keeps showing the list there is, also when loading it again fails.
    private func load(quietly: Bool = false) async {
        let list = tab
        if !quietly { loading = true }
        // Another list was picked meanwhile: that one shows its own progress and result.
        defer { if list == tab, !Task.isCancelled { loading = false } }
        do {
            let people = switch list {
            case "received": try await model.repository.interests(.received).map(\.profile)
            case "sent": try await model.repository.interests(.sent).map(\.profile)
            default: try await model.repository.favorites()
            }
            guard list == tab else { return }
            rows = people
            loadedTab = list
            // Withdrawn or gone while their profile was open.
            if let id = openId, !people.contains(where: { $0.id == id }) { openId = nil }
            if list == "received" { onWaiting(people.count) }
            loadError = nil
        } catch {
            if quietly || list != tab || Task.isCancelled { return }
            loadedTab = nil
            rows = []
            loadError = friendlyMessage(error, fallback: "Couldn't load this list. Try again.")
        }
    }
}

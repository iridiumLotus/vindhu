import SwiftUI

struct InterestsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var scheme
    /// Accepted: goes to Chats.
    var onMatched: () -> Void
    /// Someone answered, asked or blocked here, who no longer belongs in Discover.
    var onAnswered: (String) -> Void = { _ in }
    var onMatch: () -> Void = {}
    var onUnstarred: (String) -> Void = { _ in }
    /// Someone may be back in Discover.
    var onWithdrawn: () -> Void = {}

    @State private var tab = "received"
    @State private var rows: [Profile] = []
    @State private var loading = true
    @State private var loadError: String?
    @State private var openId: String?
    @State private var notices = Notices()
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
        .tabScreen("Interests", subtitle: "Accept an interest to start chatting")
        .appBackground()
        .noticeHost(notices)
        .navigationDestination(item: $openId) { id in
            if let p = rows.first(where: { $0.id == id }) { detail(p) }
        }
        .task(id: tab) { await load() }
        .onChange(of: NetworkMonitor.shared.isOnline) { _, online in
            if online && loadError != nil { Task { await load() } }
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
                              onInterest: { Task { await interest(p) } },
                              onFavorite: { on in if !on { Task { await unfavourite(p) } } },
                              onReported: { reported(p, blocked: $0, $1) }, onBlock: { Task { await block(p) } }, notices: notices)
        }
    }

    private func drop(_ p: Profile) {
        if openId == p.id { openId = nil }
        withAnimation { rows.removeAll { $0.id == p.id } }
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
            try await model.repository.decline(p.id)
            drop(p)
            onAnswered(p.id)
        } catch where isGone(error) {
            noLongerThere(p)
        } catch {
            notices.show(friendlyMessage(error, fallback: "Couldn't decline. Check your connection and try again."))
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
        return "\(who). \(p.maritalLabel). \(seekingPhrase(p.lookingFor)). You'll be matched and can chat."
    }

    /// Their status, and that they're looking for another wife when they are: worth knowing before accepting.
    private func statusLine(_ p: Profile) -> String {
        ["second_wife", "third_wife", "fourth_wife"].contains(p.lookingFor)
            ? "\(p.maritalLabel) · \(seekingPhrase(p.lookingFor))" : p.maritalLabel
    }

    private func row(_ p: Profile) -> some View {
        CardRow {
            HStack(spacing: 12) {
                Avatar(seed: p.id, art: p.art, hue: p.artHue)
                VStack(alignment: .leading, spacing: 2) {
                    Text(p.displayName).font(.headline).environment(\.layoutDirection, p.displayName.contentDirection)
                    Text([String(p.age), p.place].filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption).foregroundStyle(Palette.muted)
                    if tab == "received" {
                        Text(statusLine(p)).font(.caption).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
                    }
                    if !p.job.isEmpty { Text(p.job).font(.caption).foregroundStyle(Palette.muted).lineLimit(1) }
                }
                Spacer()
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
        case "sent": "Interests you send wait here until they're answered."
        default: "Tap the star on a profile to keep it here."
        }
    }

    private func load() async {
        let list = tab
        loading = true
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
            loadError = nil
        } catch {
            if list != tab || Task.isCancelled { return }
            rows = []
            loadError = friendlyMessage(error, fallback: "Couldn't load this list. Try again.")
        }
    }
}

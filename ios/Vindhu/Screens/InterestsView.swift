import SwiftUI

struct InterestsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dynamicTypeSize) private var textSize
    @Environment(\.viewer) private var viewer
    /// I'm looking for friends: so is everyone who asks me, or is asked.
    var friends = false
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
    @State private var asking: Profile?
    /// On their way: a second tap would open the question again for someone already asked.
    @State private var sending: Set<String> = []
    /// What was asked with the interests in this list, by person.
    @State private var questions: [String: String] = [:]

    private var words: ContactWords { ContactWords(friends: friends) }

    var body: some View {
        acceptQuestion(list).askingQuestion($asking, viewer: viewer?.wrappedValue) { p, question in Task { await interest(p, question) } }
    }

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
                    EmptyStateView(title: emptyTitle, message: emptyMessage, systemImage: friends ? "hand.wave" : "heart")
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
        .tabScreen(words.tab, subtitle: subtitle)
        .appBackground()
        .noticeHost(notices)
        .navigationDestination(item: $openId) { id in
            if let p = rows.first(where: { $0.id == id }) { detail(p) }
        }
        .task(id: "\(tab)-\(friends)") { await load(quietly: loadedTab == tab) }
        // Among other people now: nobody from before stays on screen.
        .onChange(of: friends) {
            rows = []
            openId = nil
            accepting = nil
            asking = nil
            loadedTab = nil
            loading = true
        }
        .onReturn { await load(quietly: true) }
        .onChange(of: NetworkMonitor.shared.isOnline) { _, online in
            if online && loadError != nil { Task { await load() } }
        }
    }

    private var subtitle: String {
        switch tab {
        case "received": words.answerHint
        case "sent": "Waiting for their answer"
        default: "Only you can see who you star"
        }
    }

    @ViewBuilder
    private func detail(_ p: Profile) -> some View {
        switch tab {
        case "received":
            ProfileDetailView(profile: p, onAccept: { Task { await accept(p) } }, onDecline: { Task { await decline(p) } },
                              onReported: { reported(p, blocked: $0, $1) }, onBlock: { Task { await block(p) } },
                              asked: questions[p.id].map { ("\(p.displayName) asks", $0) }, notices: notices)
        case "sent":
            ProfileDetailView(profile: p, onWithdraw: { Task { await withdraw(p) } },
                              onReported: { reported(p, blocked: $0, $1) }, onBlock: { Task { await block(p) } },
                              asked: questions[p.id].map { ("You asked", $0) }, notices: notices)
        default:
            ProfileDetailView(profile: { var f = p; f.favorite = true; return f }(),
                              // Not to someone already asked or matched. Nor a question to someone whose interest
                              // is waiting: that's a match at once.
                              onInterest: p.contact == nil ? { if p.askedMe == true { Task { await interest(p, nil) } } else if !sending.contains(p.id) { asking = p } } : nil,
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
        notices.show(words.gone)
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
            notices.show(friendlyMessage(error, fallback: words.notAccepted))
        }
    }

    private func decline(_ p: Profile) async {
        do {
            let index = rows.firstIndex { $0.id == p.id } ?? 0
            let question = questions[p.id]
            try await model.repository.decline(p.id)
            drop(p)
            onAnswered(p.id)
            notices.show("Declined \(p.displayName).") { Task { await undoDecline(p, at: index, question) } }
        } catch where isGone(error) {
            noLongerThere(p)
        } catch {
            notices.show(friendlyMessage(error, fallback: "Couldn't decline. Check your connection and try again."))
        }
    }

    private func undoDecline(_ p: Profile, at index: Int, _ question: String?) async {
        do {
            try await model.repository.undoDecline(p.id)
            guard tab == "received" else {
                // Another list is open: count again.
                if let received = try? await model.repository.interests(.received) { onWaiting(received.count) }
                return
            }
            // Not into another list that's still on screen while this one loads.
            if loadedTab == "received", !rows.contains(where: { $0.id == p.id }) {
                if let question { questions[p.id] = question }
                withAnimation { rows.insert(p, at: min(index, rows.count)) }
                onWaiting(rows.count)
            }
            // The list may have been asked for before they were back in it.
            await load(quietly: true)
        } catch {
            notices.show("Couldn't undo that.")
        }
    }

    private func withdraw(_ p: Profile) async {
        do {
            try await model.repository.withdrawInterest(p.id)
            drop(p)
            onWithdrawn()
            notices.show(words.withdrawn)
        } catch where isGone(error) {
            noLongerThere(p)
        } catch {
            notices.show(friendlyMessage(error, fallback: words.notWithdrawn))
        }
    }

    private func interest(_ p: Profile, _ question: String?) async {
        guard sending.insert(p.id).inserted else { return }
        defer { sending.remove(p.id) }
        let between = ContactWords(p, viewer: viewer?.wrappedValue)
        do {
            let r = try await model.repository.sendInterest(p.id, question: question)
            // Not another one opened meanwhile.
            if openId == p.id { openId = nil }
            if let i = rows.firstIndex(where: { $0.id == p.id }) { rows[i].contact = r.status }
            onAnswered(p.id)
            if r.status == "matched" { onMatch() }
            notices.show(r.status == "matched" ? between.matched : between.sent)
        } catch {
            if isGone(error) { drop(p) }
            notices.show(between.notSent(error))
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
        return content.alert(words.acceptTitle(accepting?.displayName ?? ""), isPresented: shown, presenting: accepting) { p in
            Button(words.accept) { Task { await accept(p) } }
            Button("See profile") { openId = p.id }
            Button("Cancel", role: .cancel) {}
        } message: { p in
            Text(acceptText(p))
        }
    }

    private func acceptText(_ p: Profile) -> String {
        let who = [String(p.age), p.place].filter { !$0.isEmpty }.joined(separator: ", ")
        return "\(who). \(p.maritalLabel). \(seekingPhrase(p.lookingFor)). \(p.idChecked == true ? "Verified. " : "")\(words.accepted)"
    }

    /// Their status, and that they're looking for another wife when they are: worth knowing before accepting.
    private func statusLine(_ p: Profile) -> String {
        p.contact != "matched" && ["second_wife", "third_wife", "fourth_wife"].contains(p.lookingFor)
            ? "\(p.maritalLabel) · \(seekingPhrase(p.lookingFor))" : p.maritalLabel
    }

    private func row(_ p: Profile) -> some View {
        CardRow {
            VStack(alignment: .leading, spacing: 12) {
                person(p)
                if tab != "favourites" { QuestionNote(who: tab == "received" ? "\(p.displayName) asks" : "You asked", question: questions[p.id]) }
                if tab == "received" { answerButtons(p) }
            }
        }
    }

    private func answerButtons(_ p: Profile) -> some View {
        // With very large text one goes under the other.
        let layout = textSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 10))
        return layout {
            Button { Task { await decline(p) } } label: { wide("Decline") }
                .buttonStyle(.bordered)
                .tint(Color.secondary)
                .foregroundStyle(.primary)
                .accessibilityLabel("Decline \(p.displayName)")
            Button { accepting = p } label: { wide(words.accept) }
                .buttonStyle(.borderedProminent)
                .tint(Palette.tint)
                .foregroundStyle(Palette.of(scheme).onAccent)
                .accessibilityLabel(words.acceptLabel(p.displayName))
        }
        .buttonBorderShape(.capsule)
    }

    private func wide(_ title: String) -> some View {
        Text(title).font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 30)
    }

    private func person(_ p: Profile) -> some View {
        HStack(spacing: 12) {
            Avatar(seed: p.id, art: p.art, hue: p.artHue)
            VStack(alignment: .leading, spacing: 2) {
                Text(p.displayName).font(.headline).environment(\.layoutDirection, p.displayName.contentDirection)
                Text([String(p.age), p.place, p.idChecked == true ? "Verified" : ""].filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption).foregroundStyle(Palette.muted)
                if tab == "received" {
                    Text(statusLine(p)).font(.caption).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
                }
                if let line = ContactWords(p, viewer: viewer?.wrappedValue).line(p.contact) { Text(line).font(.caption).foregroundStyle(Palette.of(scheme).accent) }
                if !p.job.isEmpty { Text(p.job).font(.caption).foregroundStyle(Palette.muted).lineLimit(2) }
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").foregroundStyle(.tertiary)
        }
    }

    private var emptyTitle: String {
        switch tab {
        case "received": words.noneReceived
        case "sent": "Nothing pending"
        default: "No favourites yet"
        }
    }

    private var emptyMessage: String {
        switch tab {
        case "received": words.aboutReceived
        case "sent": words.aboutSent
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
            let interests: [Interest] = switch list {
            case "received": try await model.repository.interests(.received)
            case "sent": try await model.repository.interests(.sent)
            default: []
            }
            let people = list == "favourites" ? try await model.repository.favorites() : interests.map(\.profile)
            guard list == tab, !Task.isCancelled else { return }
            rows = people
            questions = Dictionary(interests.compactMap { i in i.question.map { (i.profile.id, $0) } }, uniquingKeysWith: { first, _ in first })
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

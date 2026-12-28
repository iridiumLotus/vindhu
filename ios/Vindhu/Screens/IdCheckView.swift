import SafariServices
import SwiftUI

/// The optional "Verified" badge: what it means, what happens with someone's ID, and starting a check.
/// The check itself is a page of the company that does it, opened on top of the app. The result only ever
/// comes from Vindhu's server.
struct IdCheckView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dismiss) private var dismiss
    @Binding var me: Profile

    @State private var check: IdCheck?
    @State private var loadError: String?
    @State private var retries = 0
    @State private var starting = false
    @State private var going: Task<Void, Never>?
    @State private var error: String?
    @State private var fullName = ""
    @State private var filledIn = false
    /// The company's page, while it's on top of this one.
    @State private var page: CheckPage?

    private var open: Bool { check?.state == "open" }
    /// One that's open already can still be finished.
    private var noneLeft: Bool { model.idCheck?.left == false && !open }

    var body: some View {
        ScrollViewReader { scroll in
            content
                // How the check went is said at the top, and the button that started it is at the bottom.
                .onChange(of: check?.state) {
                    if check.flatMap(idCheckNews) != nil || check?.state == "checked" { withAnimation { scroll.scrollTo("top", anchor: .top) } }
                }
        }
        .appBackground()
        .navigationTitle("ID check")
        .task { _ = await model.refreshIdCheck() }
        .task(id: "\(scenePhase == .active)-\(open)-\(retries)-\(page == nil)") { await watch() }
        .fullScreenCover(item: $page) { SafariPage(url: $0.url) { page = nil }.ignoresSafeArea() }
        // Left, or signed out: the page doesn't open any more.
        .onDisappear { if page == nil { going?.cancel() } }
    }

    private var content: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if me.idChecked == true || check?.state == "checked" {
                    points("You have the badge", [
                        "People see \"Verified\" on your profile.",
                        "Under Me you can choose to see, and be seen by, only people who have it too.",
                    ])
                    Button { dismiss() } label: {
                        Text("Done").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
                    }
                    .buttonStyle(.primary)
                } else if let loadError {
                    ErrorRetryView(message: loadError, onRetry: { self.loadError = nil; retries += 1 })
                } else if let offer = model.idCheck {
                    if let check { offered(offer, check) } else { ProgressView().frame(maxWidth: .infinity).padding(40) }
                } else {
                    EmptyStateView(title: "Not offered right now", message: "ID checks aren't offered right now.", systemImage: "person.text.rectangle")
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
            .id("top")
        }
        .scrollDismissesKeyboard(.interactively)
    }

    @ViewBuilder
    private func offered(_ offer: IdCheckOffer, _ check: IdCheck) -> some View {
        if let news = idCheckNews(check) { notice(news.title, news.text) }
        // Before someone types their name for nothing.
        if noneLeft { notice("No ID checks right now", "Only a few can be done each month. Try again later.") }
        points("The \"Verified\" badge", [
            "It shows that your ID card belongs to you, and that the name, birth date and sex on your profile are on it.",
            "It doesn't show that someone is single or honest. Nothing else on your profile is checked.",
            "It's your choice. Without it, only people who chose to see verified people can't find you.",
            "Others only see the badge, not your full name. If you hide your name, it stays hidden.",
        ])
        points("What happens with your ID", [
            offer.about,
            "We keep that you were checked and when, your full name as you type it below, and a scrambled code made from your ID number, so one card can't be used for several accounts. If someone blocked or reported you, the code stays with that when you delete your account.",
            "Your full name, birth date and sex can't be changed afterwards. The name others see can be any part of your full name. If the card says you're under 18, your account is closed.",
        ])
        Link("Privacy policy", destination: URL(string: "https://vindhu.date/privacy")!)
            .font(.subheadline)
            .padding(.horizontal, 6)
        if !noneLeft { form(offer) }
    }

    @ViewBuilder
    private func form(_ offer: IdCheckOffer) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Your full name, as it is on your card").font(.headline).padding(.horizontal, 6)
            TextField("Full name", text: $fullName)
                .textInputAutocapitalization(.words)
                .autocorrectionDisabled()
                .englishLetters($fullName, saved: nil)
                .onChange(of: fullName) { _, new in if new.count > 100 { fullName = String(new.prefix(100)) } }
                .fieldStyle()
                .accessibilityLabel("Your full name, as it is on your card")
            Text("Only you see it. Your name for others, \"\(me.displayName)\", has to be part of it. You can change that one under Me, Edit profile.")
                .font(.footnote).foregroundStyle(Palette.muted).padding(.horizontal, 6)
        }
        if let error { Text(error).font(.subheadline).foregroundStyle(.red).padding(.horizontal, 6) }
        Button { going = Task { await start() } } label: {
            Text(starting ? "Opening…" : open ? "Continue the check" : "I agree, start the check")
                .font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
        }
        .buttonStyle(.primary)
        .disabled(starting || fullName.trimmed.isEmpty)
        Text("Opens a page of \(offer.by) here in the app. Have your card ready.")
            .font(.footnote)
            .foregroundStyle(Palette.muted)
            .padding(.horizontal, 6)
    }

    private func notice(_ title: String, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.headline)
            Text(text).font(.subheadline).foregroundStyle(Palette.muted)
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .surface(20)
        .accessibilityElement(children: .combine)
    }

    private func points(_ title: String, _ points: [String]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(title, systemImage: "person.text.rectangle").font(.headline)
            ForEach(points, id: \.self) { Text("•  \($0)").font(.subheadline).foregroundStyle(Palette.muted) }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .surface(20)
    }

    /// Asked each time the app is back in front, and while a check is open: often at first, when the result is about to come.
    private func watch() async {
        guard scenePhase == .active else { return }
        var asked = 0
        while !Task.isCancelled {
            do {
                let now = try await model.repository.idCheck()
                // Asked before the check was started: too old to say anything about it.
                if Task.isCancelled { return }
                if now.state == "checked" { try await reload() }
                // Closed halfway, or it ran out. Without a word it would look as if nothing had happened.
                let before = check?.state
                check = now.state == "none" && (before == "open" || before == "unfinished") ? IdCheck(state: "unfinished") : now
                // Once, or it would come back while they're clearing it to write another.
                if !filledIn, fullName.trimmed.isEmpty { fullName = now.fullName ?? "" }
                filledIn = true
                loadError = nil
                // Done: the page has nothing more to say, and the result is under it.
                if now.state != "open" { page = nil; return }
            } catch {
                if Task.isCancelled { return }
                // With something on screen already, it's just asked again.
                if check == nil {
                    loadError = friendlyMessage(error, fallback: "Couldn't load this. Try again.")
                    return
                }
            }
            asked += 1
            try? await Task.sleep(for: .seconds(asked <= 12 ? 5 : asked <= 40 ? 10 : 60))
        }
    }

    /// The badge is on the profile now.
    private func reload() async throws {
        if me.idChecked != true, let profile = try await model.repository.me().profile { me = profile }
    }

    private func start() async {
        guard !starting else { return }
        starting = true
        error = nil
        defer { starting = false }
        do {
            let now = try await model.repository.startIdCheck(fullName: fullName.trimmed)
            try Task.checkCancellation()
            if now.state == "checked" { try await reload() }
            check = now
            if let url = now.url.flatMap(URL.init(string:)), url.scheme == "https" { page = CheckPage(url: url) }
        } catch {
            if !Task.isCancelled { self.error = idCheckMessage(error) }
        }
    }
}

private struct CheckPage: Identifiable {
    let url: URL
    var id: URL { url }
}

/// A page on top of the app, run by Safari: it gets the camera without the app asking for it, and
/// the app sees nothing of what's in it.
private struct SafariPage: UIViewControllerRepresentable {
    let url: URL
    let onClose: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onClose: onClose) }

    func makeUIViewController(context: Context) -> SFSafariViewController {
        let page = SFSafariViewController(url: url)
        page.dismissButtonStyle = .close
        page.delegate = context.coordinator
        return page
    }

    func updateUIViewController(_ page: SFSafariViewController, context: Context) {}

    final class Coordinator: NSObject, SFSafariViewControllerDelegate {
        private let onClose: () -> Void

        init(onClose: @escaping () -> Void) { self.onClose = onClose }

        func safariViewControllerDidFinish(_ controller: SFSafariViewController) { onClose() }
    }
}

/// What to say about how the last check stands; nil when there's nothing to say.
private func idCheckNews(_ check: IdCheck) -> (title: String, text: String)? {
    switch check.state {
    case "open":
        ("Your check is open", "Finish it on the page that opens, then close it. The result shows here and can take a few minutes.")
    case "failed":
        ("The check didn't work", "Try again in good light, with the whole card in the picture and nothing covering your face. It has to be your own card, and one card can only be used for one account.")
    case "mismatch":
        ("Your card doesn't match", idCheckMismatch(check.wrong ?? []))
    case "unfinished":
        ("The check wasn't finished", "There's no result, and nothing on your profile has changed. You can start again.")
    default: nil
    }
}

/// Which details differ and what to do about each. A server that doesn't say which gets the general text.
private func idCheckMismatch(_ wrong: [String]) -> String {
    let named = wrong.compactMap { ["name": "full name", "birth_date": "birth date", "sex": "sex"][$0] }
    let which = switch named.count {
    case 0: "The full name, birth date or sex on your card isn't the one you gave."
    case 1: "The \(named[0]) on your card isn't the one you gave."
    default: "The \(named.dropLast().joined(separator: ", ")) and \(named[named.count - 1]) on your card aren't the ones you gave."
    }
    var text = [which]
    if named.isEmpty || named.contains("full name") { text.append("Write your full name below exactly as it is on the card.") }
    if named.isEmpty || named.contains("birth date") { text.append("Correct your birth date under Me, Edit profile.") }
    if named.isEmpty || named.contains("sex") { text.append("If the sex on your profile is wrong, write to feedback@vindhu.date.") }
    return text.joined(separator: " ")
}

/// The server says why a check can't start; the general texts for these codes are about sign-in codes.
private func idCheckMessage(_ error: Error) -> String {
    switch (error as? APIError)?.code {
    case "too_many_tries": "You've had all your checks for now. You can try again in about a month."
    case "none_left": "All ID checks for this month are used up. Try again next month."
    case "try_later": "ID checks aren't working right now. Try again later."
    case "not_offered": "ID checks aren't offered right now."
    case "full_name_invalid": "Write your full name in English letters, as it is on your card. No numbers or emoji."
    case "name_not_in_full_name": "The name others see has to be part of your full name. Check your full name, or change the other one first under Me, Edit profile."
    default: friendlyMessage(error, fallback: "Couldn't start the check. Try again.")
    }
}

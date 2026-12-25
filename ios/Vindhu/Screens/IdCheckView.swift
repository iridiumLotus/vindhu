import SwiftUI

/// The optional "Verified" badge: what it means, what happens with someone's ID, and starting a check.
/// The check itself is a page of the company that does it, opened in the browser. The result only ever
/// comes from Vindhu's server.
struct IdCheckView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL
    @Environment(\.dismiss) private var dismiss
    @Binding var me: Profile

    @State private var check: IdCheck?
    @State private var loadError: String?
    @State private var retries = 0
    @State private var starting = false
    @State private var going: Task<Void, Never>?
    @State private var error: String?

    private var open: Bool { check?.state == "open" }

    var body: some View {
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
        }
        .appBackground()
        .navigationTitle("ID check")
        .task(id: "\(scenePhase == .active)-\(open)-\(retries)") { await watch() }
        // Left, or signed out: the page doesn't open any more.
        .onDisappear { going?.cancel() }
    }

    @ViewBuilder
    private func offered(_ offer: IdCheckOffer, _ check: IdCheck) -> some View {
        if let news = idCheckNews(check.state) {
            VStack(alignment: .leading, spacing: 6) {
                Text(news.title).font(.headline)
                Text(news.text).font(.subheadline).foregroundStyle(Palette.muted)
            }
            .padding(20)
            .frame(maxWidth: .infinity, alignment: .leading)
            .surface(20)
            .accessibilityElement(children: .combine)
        }
        points("The \"Verified\" badge", [
            "It shows that your ID card belongs to you, and that the name, birth date and sex on it are the ones on your profile.",
            "It doesn't show that someone is single or honest. Nothing else on your profile is checked.",
            "It's your choice. Without it, only people who chose to see verified people can't find you.",
            "Others only see the badge. If you hide your name, it stays hidden.",
        ])
        points("What happens with your ID", [
            offer.about,
            "We keep that you were checked and when, and a scrambled code made from your ID number, so one card can't be used for several accounts. If someone blocked or reported you, the code stays with that when you delete your account.",
            "Your name, birth date and sex can't be changed afterwards. If the card says you're under 18, your account is closed.",
        ])
        Link("Privacy policy", destination: URL(string: "https://vindhu.date/privacy")!)
            .font(.subheadline)
            .padding(.horizontal, 6)
        Text("Your name on Vindhu is \"\(me.displayName)\". Every part of it has to be on your card. A first name alone is fine. A nickname, a number or an emoji isn't. You can change it first under Edit profile.")
            .font(.subheadline)
            .padding(.horizontal, 6)
        if let error { Text(error).font(.subheadline).foregroundStyle(.red).padding(.horizontal, 6) }
        Button { going = Task { await start() } } label: {
            Text(starting ? "Opening…" : open ? "Continue the check" : "I agree, start the check")
                .font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
        }
        .buttonStyle(.primary)
        .disabled(starting)
        Text("Opens a page of \(offer.by) in your browser. Have your card ready.")
            .font(.footnote)
            .foregroundStyle(Palette.muted)
            .padding(.horizontal, 6)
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
                if now.state == "checked" { try await reload() }
                check = now
                loadError = nil
                if now.state != "open" { return }
            } catch {
                if Task.isCancelled { return }
                // With something on screen already, it's just asked again.
                if check == nil {
                    loadError = friendlyMessage(error, fallback: "Couldn't load this. Try again.")
                    return
                }
            }
            asked += 1
            try? await Task.sleep(for: .seconds(asked <= 12 ? 5 : 60))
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
            let now = try await model.repository.startIdCheck()
            try Task.checkCancellation()
            if now.state == "checked" { try await reload() }
            check = now
            if let page = now.url.flatMap(URL.init(string:)), page.scheme == "https" { openURL(page) }
        } catch {
            if !Task.isCancelled { self.error = idCheckMessage(error) }
        }
    }
}

/// What to say about how the last check stands; nil when there's nothing to say.
private func idCheckNews(_ state: String) -> (title: String, text: String)? {
    switch state {
    case "open":
        ("Your check is open", "Finish it on the page in your browser, then come back here. The result can take a few minutes.")
    case "failed":
        ("The check didn't work", "Try again in good light, with the whole card in the picture and nothing covering your face. It has to be your own card, and one card can only be used for one account.")
    case "mismatch":
        ("Your card and your profile don't match", "The name, birth date or sex on the card isn't the one on your profile. Correct your name or birth date under Edit profile and try again. If the sex is wrong, write to feedback@vindhu.date.")
    default: nil
    }
}

/// The server says why a check can't start; the general texts for these codes are about sign-in codes.
private func idCheckMessage(_ error: Error) -> String {
    switch (error as? APIError)?.code {
    case "too_many_tries": "You've had all your checks for now. You can try again in about a month."
    case "none_left": "All ID checks for this month are used up. Try again next month."
    case "try_later": "ID checks aren't working right now. Try again later."
    case "not_offered": "ID checks aren't offered right now."
    default: friendlyMessage(error, fallback: "Couldn't start the check. Try again.")
    }
}

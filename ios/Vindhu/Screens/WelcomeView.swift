import SwiftUI

struct WelcomeView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var scheme
    var onEmail: () -> Void

    var body: some View {
        ScrollingPage {
            Spacer(minLength: 24)
            // The app icon's half heart with blossoms (template image, so it follows the text colour).
            Image("Logo")
                .renderingMode(.template)
                .resizable()
                .scaledToFit()
                .frame(width: 48, height: 48)
                .foregroundStyle(Palette.of(scheme).accent)
            // The Thaana name beside the wordmark, as on the website.
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text("Vindhu").font(.system(size: 40, weight: .semibold))
                Text(Dv.app).font(.title2).foregroundStyle(Palette.muted)
            }
            .padding(.top, 24)
            Text("Find a life partner, privately")
                .font(.title3)
                .foregroundStyle(Palette.muted)
                .padding(.top, 8)

            VStack(alignment: .leading, spacing: 20) {
                promise("lock", "Chats are end-to-end encrypted", "Only you and your match can read them. Not even us.")
                promise("hand.raised", "Free, with nothing to buy", "No ads. Made by an independent developer.")
                promise("chevron.left.forwardslash.chevron.right", "Open source", "Anyone can check how it works.")
            }
            .padding(.top, 40)

            Spacer(minLength: 24)

            Button(action: onEmail) {
                Label("Continue with email", systemImage: "envelope")
                    .font(.headline)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 4)
            }
            .buttonStyle(.primary)
            // Before anyone types an email address: who is asking for it, and what happens to it.
            HStack(spacing: 24) {
                Link(destination: URL(string: "https://vindhu.date/#about")!) { linkText("Who makes Vindhu") }
                Link(destination: URL(string: "https://vindhu.date/privacy")!) { linkText("Privacy policy") }
            }
            .font(.footnote.weight(.medium))
            .frame(maxWidth: .infinity)
            .padding(.top, 8)
            Text("For adults 18+ looking for marriage")
                .font(.footnote)
                .foregroundStyle(Palette.muted)
                .frame(maxWidth: .infinity)
                .padding(.bottom, 16)
        }
        .appBackground()
    }

    /// Tall enough to tap easily.
    private func linkText(_ title: String) -> some View {
        Text(title).multilineTextAlignment(.center).frame(minHeight: 44).contentShape(.rect)
    }

    private func promise(_ icon: String, _ title: String, _ body: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: icon)
                .font(.body)
                .foregroundStyle(Palette.muted)
                .frame(width: 24)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.subheadline.weight(.medium))
                Text(body).font(.footnote).foregroundStyle(Palette.muted)
            }
        }
    }
}

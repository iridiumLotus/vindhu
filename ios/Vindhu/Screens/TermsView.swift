import SwiftUI

/// Shown after signing in until someone agrees to the current terms of use: before making a profile,
/// and again when the terms change. There's no way past it except agreeing, signing out or deleting
/// the account.
struct TermsView: View {
    @Environment(AppModel.self) private var model
    @State private var agreed = false
    @State private var busy = false
    @State private var error: String?
    @State private var deleting = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text("Please read and agree to our terms of use. In short:").foregroundStyle(Palette.muted)

                VStack(alignment: .leading, spacing: 18) {
                    rule("birthday.cake", "Adults only", "You're 18 or older, and here to find a life partner or friends.")
                    rule("hands.clap", "Be kind and honest", "No insults, hate, sexual content, scams or fake profiles.")
                    rule("pencil", "Keep your profile clean", "Offensive words are swapped for something silly before anyone sees them.")
                    rule("flag", "Report and block", "Do it from any profile or chat. We remove people who break the rules.")
                }
                .padding(20)
                .frame(maxWidth: .infinity, alignment: .leading)
                .surface(20)

                HStack(spacing: 24) {
                    Link("Terms of use", destination: URL(string: "https://vindhu.date/terms")!)
                    Link("Privacy policy", destination: URL(string: "https://vindhu.date/privacy")!)
                }
                .font(.subheadline.weight(.medium))
                .padding(.horizontal, 6)

                Toggle("I've read and agree to the terms of use", isOn: $agreed)
                    .padding(.horizontal, 6)
                    .disabled(busy)

                if let error { Text(error).font(.subheadline).foregroundStyle(.red).padding(.horizontal, 6) }

                Button(action: agree) {
                    Text(busy ? "One moment…" : "I agree").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 4)
                }
                .buttonStyle(.primary)
                .disabled(!agreed || busy)

                HStack(spacing: 32) {
                    Button("Sign out") { model.signOut() }
                    Button("Delete account") { deleting = true }
                }
                .buttonStyle(.plain)
                .font(.subheadline)
                .foregroundStyle(Palette.muted)
                .frame(maxWidth: .infinity)
                .padding(.bottom, 16)
            }
            .padding(.horizontal, 20)
        }
        .appBackground()
        .pageTitle("Before you start")
        .navigationDestination(isPresented: $deleting) {
            DeleteAccountView { model.deleteAccount() }
        }
    }

    private func agree() {
        busy = true
        error = nil
        Task {
            do { try await model.acceptTerms() } catch { self.error = friendlyMessage(error, fallback: "Couldn't save that. Try again.") }
            busy = false
        }
    }

}

/// One point of a short list: an icon, what it's about, and a line on it.
func rule(_ icon: String, _ title: String, _ body: String, color: Color = Palette.muted) -> some View {
    HStack(alignment: .top, spacing: 14) {
        Image(systemName: icon).iconWidth(24).foregroundStyle(.tint)
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.subheadline.weight(.semibold))
            Text(body).font(.subheadline).foregroundStyle(color)
        }
    }
}

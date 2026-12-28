import SwiftUI

extension EnvironmentValues {
    /// The person using the app, for screens about someone else. Nil outside the tabs.
    @Entry var viewer: Binding<Profile>?
}

/// Shown once, right after someone made their profile. Skipping is as easy as going on.
struct GetVerifiedView: View {
    @Environment(AppModel.self) private var model
    @State private var me: Profile
    @State private var checking = false

    init(me: Profile) { _me = State(initialValue: me) }

    private var card: String {
        let card = model.idCheck?.card ?? ""
        return card.isEmpty ? "national ID card" : card
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                // Not the bar's title, which would be cut off with large text.
                Text("Get verified (optional)").font(.largeTitle.bold()).accessibilityAddTraits(.isHeader).padding(.bottom, -12)
                Text("Your profile is ready. If you like, you can add the \"Verified\" badge to it.").foregroundStyle(Palette.muted)

                VStack(alignment: .leading, spacing: 18) {
                    rule("checkmark.seal", "Why it helps", "People see \"Verified\" on your profile, so they know the name, age and sex on it are the ones on your ID card.")
                    rule("person.text.rectangle", "What you need", "Your \(card) and a selfie. Other IDs don't work.")
                    rule("eye.slash", "What others see", "Only the badge. Not your full name, and nothing else from your card.")
                    rule("clock", "Now, later or never", "It's your choice. You can also do it later, under Me.")
                }
                .padding(20)
                .frame(maxWidth: .infinity, alignment: .leading)
                .surface(20)

                VStack(spacing: 12) {
                    Button { checking = true } label: {
                        Text("Get verified").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 4)
                    }
                    .buttonStyle(.primary)
                    Button { model.idCheckOfferDone(me) } label: {
                        Text("Skip").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
                    }
                    .buttonStyle(.glass)
                }
                .padding(.bottom, 16)
            }
            .padding(.horizontal, 20)
        }
        .appBackground()
        // An empty bar, so what's scrolled under the clock is blurred. The title is for the way back.
        .navigationTitle("Get verified (optional)")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .principal) { Color.clear.frame(width: 1, height: 1).accessibilityHidden(true) } }
        .navigationDestination(isPresented: $checking) { IdCheckView(me: $me) }
        // Back from a check that worked: nothing left to offer.
        .onChange(of: checking) { if !checking, me.idChecked == true { model.idCheckOfferDone(me) } }
    }
}

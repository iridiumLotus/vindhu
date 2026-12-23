import SwiftUI

struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        ZStack {
            AppBackground()
            switch model.state {
            case .loading:
                // The launch screen's circle (LaunchCircle) continues here: the icon assembles itself and beats.
                AnimatedLogo()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .ignoresSafeArea()
                    .transition(.opacity.combined(with: .scale(scale: 1.12)))
            case .cantConnect(let message):
                // Signed in but offline: never the welcome screen, so nobody signs up twice by mistake.
                ErrorRetryView(message: message, onRetry: { model.retry() })
            case .signedOut:
                SignedOutFlow()
            case .needsTerms:
                NavigationStack { TermsView() }
            case .needsProfile:
                NavigationStack { ProfileEditView(existing: nil) }
            case .ready(let me):
                MainTabs(me: me)
            }
        }
        .tint(Palette.tint)
        .alert("Vindhu", isPresented: Binding(get: { model.error != nil }, set: { if !$0 { model.error = nil } })) {
            Button("OK") { model.error = nil }
        } message: {
            Text(model.error ?? "")
        }
        .alert("Sign out?", isPresented: $model.confirmingSignOut) {
            Button("Sign out", role: .destructive) { model.signOutNow() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Your chats stay on this phone if you sign in again with the same email. If someone else signs in here, they're removed.")
        }
    }
}

private struct SignedOutFlow: View {
    @Environment(AppModel.self) private var model
    @State private var path: [String] = []

    var body: some View {
        NavigationStack(path: $path) {
            WelcomeView(onEmail: { path.append("signin") })
                .navigationDestination(for: String.self) { _ in SignInView() }
        }
        .onAppear {
            // "Sign in again" (e.g. to move chats) opens straight on the email step.
            if model.openSignIn {
                model.openSignIn = false
                path = ["signin"]
            }
        }
    }
}

enum MainTab: Hashable { case discover, interests, chats, me }

/// iOS 26 TabView: the tab bar is Liquid Glass and shrinks while you scroll.
struct MainTabs: View {
    @Environment(AppModel.self) private var model
    @State private var tab: MainTab = .discover
    @State private var me: Profile
    /// People answered or blocked outside Discover, and how often someone was unblocked: Discover keeps up with both.
    @State private var answered: [String] = []
    @State private var unblocks = 0

    init(me: Profile) { _me = State(initialValue: me) }

    var body: some View {
        TabView(selection: $tab) {
            Tab("Discover", systemImage: "sparkles", value: MainTab.discover) {
                NavigationStack { DiscoverView(myGender: me.gender, openFirst: model.demoStart == .detail, answered: answered, reload: unblocks) }
            }
            Tab("Interests", systemImage: "heart.fill", value: MainTab.interests) {
                NavigationStack { InterestsView(onMatched: { tab = .chats }, onAnswered: { answered.append($0) }) }
            }
            Tab("Chats", systemImage: "bubble.left.and.bubble.right.fill", value: MainTab.chats) {
                NavigationStack { ChatsView(autoOpenFirst: model.demoStart == .chat || model.demoStart == .verify) }
            }
            Tab("Me", systemImage: "person.crop.circle", value: MainTab.me) {
                NavigationStack { MeView(me: $me, onUnblocked: { unblocks += 1 }) }
            }
        }
        .tabBarMinimizeBehavior(.onScrollDown)
        // Over every tab, so a match's verification request shows wherever you are.
        .overlay { VerificationOverlay() }
        // Offer to save a new recovery key, or ask for it on a new phone.
        .overlay { BackupPrompts() }
        .tint(Palette.tint)
        .onAppear {
            switch model.demoStart {
            case .interests: tab = .interests
            case .chats, .chat, .verify: tab = .chats
            case .me: tab = .me
            default: break
            }
        }
    }
}

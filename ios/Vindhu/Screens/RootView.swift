import SwiftUI

struct RootView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var isLoading: Bool {
        if case .loading = model.state { return true }
        return false
    }

    var body: some View {
        @Bindable var model = model
        ZStack {
            AppBackground()
            switch model.state {
            case .loading:
                EmptyView()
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
                if model.offeringIdCheck {
                    NavigationStack { GetVerifiedView(me: me) }
                } else {
                    MainTabs(me: me)
                }
            }
            // The launch screen's circle (LaunchCircle) continues here: the flower opens and beats. It fades out
            // over the next screen; only this layer is animated, so that screen is there at once.
            ZStack {
                if isLoading {
                    AnimatedLogo()
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .ignoresSafeArea()
                        .transition(.asymmetric(
                            insertion: .identity,
                            removal: reduceMotion ? .opacity : .opacity.combined(with: .scale(scale: 1.12))))
                }
            }
            .animation(.easeOut(duration: 0.3), value: isLoading)
            .allowsHitTesting(false)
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

/// For those who chose friendship when it still meant the opposite gender. Until they answer, nothing changes for them.
private struct FriendshipNotice: ViewModifier {
    @Environment(AppModel.self) private var model
    @Binding var me: Profile
    @Environment(\.scenePhase) private var phase
    /// Answered. Asked again the next time the app is opened, until the server has an answer.
    @State private var asked = false
    @State private var asking = false
    @State private var keeping = false
    @State private var editing = false

    func body(content: Content) -> some View {
        content
            // After everything about notifications: iOS can lose one of two that open together.
            .task(id: phase == .active && !model.notifications.unsettled) {
                guard phase == .active, !model.notifications.unsettled, me.friendshipUnanswered else { return }
                try? await Task.sleep(for: .milliseconds(600))
                guard !Task.isCancelled, !asked, !editing, !keeping, me.friendshipUnanswered else { return }
                asking = true
            }
            .onChange(of: phase) {
                guard phase == .background else { return }
                asked = false
                asking = false
            }
            .alert("Friendship has changed", isPresented: $asking) {
                Button("Keep Friendship") { asked = true; Task { await keep() } }
                Button("Change it") { asked = true; editing = true }
            } message: {
                Text("You chose Friendship. It's now with your own gender: you'll see other \(me.gender == "female" ? "women" : "men") looking for friends, "
                    + "and they'll see you. People state their own gender, so look for the Verified badge. Your matches and chats stay. Interests nobody has answered yet are hidden.\n\nLooking for someone to marry? Change your answer instead.")
            }
            .sheet(isPresented: $editing) {
                NavigationStack { ProfileEditView(existing: me, inSheet: true) { me = $0 } }
            }
    }

    private func keep() async {
        keeping = true
        defer { keeping = false }
        do {
            // As it is on the server now: it may have been edited, or answered, on another phone.
            guard let now = try await model.repository.me().profile, now.id == me.id else { return }
            guard now.friendshipUnanswered else { me = now; return }
            var input = now.asInput
            input.friendsOwnGender = true
            me = try await model.repository.saveProfile(input)
        } catch {
            // Not while the question is still closing: iOS can lose one that opens then.
            try? await Task.sleep(for: .milliseconds(600))
            model.error = "Couldn't save that. Vindhu asks again the next time you open it."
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
    /// What happened outside Discover, which keeps up with it: people answered or blocked, stars taken away,
    /// and how often someone may have come back (unblocked, withdrawn, unmatched).
    @State private var answered: [String] = []
    @State private var unstarred: [String] = []
    @State private var comebacks = 0
    /// Goes up on a new match, so chat is made ready for it at once.
    @State private var matchedNow = 0
    /// Interests waiting for an answer, shown on the tab.
    @State private var waiting = 0
    /// Shown on every tab, so Undo is still there after changing tab.
    @State private var notices = Notices()
    @Environment(\.scenePhase) private var scenePhase

    init(me: Profile) { _me = State(initialValue: me) }

    /// Which chat a demo launch opens, if any.
    private var demoChat: Int? {
        switch model.demoStart {
        case .chat, .verify: 0
        case .photo: 1
        default: nil
        }
    }

    private var words: ContactWords { ContactWords(friends: me.friends == true) }

    /// To Chats after accepting, but not away from a tab opened meanwhile.
    private func matched() {
        matchedNow += 1
        if tab == .interests { tab = .chats } else { notices.show(words.matched) }
    }

    var body: some View {
        TabView(selection: $tab) {
            Tab("Discover", systemImage: "sparkles", value: MainTab.discover) {
                NavigationStack { DiscoverView(myGender: me.gender, openFirst: model.demoStart == .detail || model.demoStart == .badge, onBreak: me.paused == true, checkedOnly: me.checkedOnly == true,
                                               friends: me.friends == true, answered: answered,
                                               unstarred: unstarred, reload: comebacks,
                                               onMatch: { matchedNow += 1 }, notices: notices) }
            }
            Tab(words.tab, systemImage: words.friends ? "hand.wave.fill" : "heart.fill", value: MainTab.interests) {
                NavigationStack { InterestsView(friends: words.friends, onMatched: matched, onAnswered: { answered.append($0) }, onMatch: { matchedNow += 1 },
                                                onUnstarred: { unstarred.append($0) }, onWithdrawn: { comebacks += 1 },
                                                onWaiting: { waiting = $0 }, notices: notices) }
            }
            .badge(waiting)
            Tab("Chats", systemImage: "bubble.left.and.bubble.right.fill", value: MainTab.chats) {
                NavigationStack { ChatsView(friends: words.friends, autoOpen: demoChat, onLeftMatch: { comebacks += 1 }).noticeHost(notices) }
            }
            .badge(model.chat.activity.unread.count)
            Tab("Me", systemImage: "person.crop.circle", value: MainTab.me) {
                NavigationStack { MeView(me: $me, onUnblocked: { comebacks += 1 }).noticeHost(notices) }
            }
        }
        .tabBarMinimizeBehavior(.onScrollDown)
        .environment(\.viewer, $me)
        // Over every tab, so a match's verification request shows wherever you are.
        .overlay { VerificationOverlay() }
        // Offer to save a new recovery key, or ask for it on a new phone.
        .overlay { BackupPrompts() }
        .modifier(NotificationDialogs())
        .modifier(FriendshipNotice(me: $me))
        .modifier(WhatsNewNotice(waiting: me.friendshipUnanswered))
        .tint(Palette.tint)
        // Chat gets ready on its own while the app is open, so the other person can write before a chat is opened here.
        .task(id: "\(scenePhase == .active)-\(matchedNow)-\(me.friends == true)") {
            while scenePhase == .active, !Task.isCancelled {
                if let received = try? await model.repository.interests(.received) { waiting = received.count }
                if let matches = try? await model.repository.matches() { await model.chat.prepare(matches) }
                try? await Task.sleep(for: .seconds(60))
            }
        }
        .onAppear {
            switch model.demoStart {
            case .interests: tab = .interests
            case .chats, .chat, .photo, .verify: tab = .chats
            case .me, .idcheck, .feedback: tab = .me
            default: break
            }
        }
    }
}

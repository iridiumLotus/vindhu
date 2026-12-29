import SwiftUI

@main
struct VindhuApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @Environment(\.scenePhase) private var scenePhase
    @State private var model = AppModel()
    /// The Me → Appearance choice.
    @AppStorage(ThemeMode.storageKey) private var themeMode = ThemeMode.system.rawValue

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .task { await model.start() }
                .onChange(of: scenePhase, initial: true) { if scenePhase == .active { model.notifications.shown() } }
                // A `-theme` launch argument wins over the saved choice; System is nil (follow the phone).
                .preferredColorScheme(model.forcedScheme ?? ThemeMode(rawValue: themeMode)?.scheme)
        }
    }
}

/// Screens a demo launch can open on (debug builds only), for screenshots:
/// `xcrun simctl launch booted org.vindhu.app -demo chats -theme dark`
/// (`-theme dark|light` overrides the Me → Appearance choice.)
enum DemoStart: String {
    case discover, detail, interests, chats, chat, photo, verify, me, idcheck, getverified, badge, feedback, friends, friendsnotice, whatsnew, welcome, terms, profile
}

@MainActor
@Observable
final class AppModel {
    enum State {
        case loading
        case signedOut
        /// Signed in but hasn't agreed to the current terms: nothing else opens first. No profile when signing up.
        case needsTerms(Profile?)
        case needsProfile
        case ready(Profile)
        /// Signed in, but the account couldn't be loaded (no connection, or the server is down). Never
        /// shown as signed out, so nobody is sent to sign-up and makes a second account by mistake.
        case cantConnect(String)
    }

    var state: State = .loading
    var error: String?
    /// Set when signed-out screens should open straight on the email step (see `signInAgain`).
    var openSignIn = false
    /// The account is being deleted: the answer can take a few seconds.
    private(set) var deleting = false
    /// Asks "Sign out?" before signing out (see `signOut`).
    var confirmingSignOut = false
    private(set) var demoStart: DemoStart?
    private(set) var isDemo = false
    /// Nil when the server doesn't offer ID checks.
    private(set) var idCheck: IdCheckOffer?
    /// Someone just made their profile: the "Verified" badge is offered once, before anything else opens.
    /// Not kept, so it never comes back.
    private(set) var offeringIdCheck = false
    /// An update brought something this phone hasn't been told yet.
    private(set) var whatsNew = false

    let api: APIClient
    let notifications: Notifications
    private let remote: RemoteRepository
    private let matrixChat: MatrixChatService
    private var demoRepo = DemoRepository()
    private var demoChat = DemoChatService()

    var repository: VindhuRepository { isDemo ? demoRepo : remote }
    var chat: ChatService { isDemo ? demoChat : matrixChat }

    var forcedScheme: ColorScheme? {
        switch UserDefaults.standard.string(forKey: "theme") {
        case "dark": .dark
        case "light": .light
        default: nil
        }
    }

    init() {
        let urlString = Bundle.main.object(forInfoDictionaryKey: "VindhuAPIURL") as? String ?? "http://localhost:8080"
        api = APIClient(baseURL: URL(string: urlString)!) { Keychain.get("api_token") }
        remote = RemoteRepository(api: api)
        notifications = Notifications(api: api) { Keychain.get("api_token") }
        matrixChat = MatrixChatService(api: api)
        // Any request whose token is rejected (expired or revoked) leads back to sign-in.
        api.onUnauthorized = { [weak self] in
            Task { @MainActor in self?.tokenRejected() }
        }
        // Try again by itself when the connection comes back.
        NetworkMonitor.shared.onChange { [weak self] online in
            guard online else { return }
            Task { @MainActor in self?.retry() }
        }
    }

    /// Loads the account again after `.cantConnect`.
    func retry() {
        guard case .cantConnect = state else { return }
        state = .loading
        Task { state = await loadMe() }
    }

    func start() async {
        #if DEBUG
        // Demo mode (sample profiles, no server) is for screenshots and UI work only.
        if let demo = UserDefaults.standard.string(forKey: "demo") {
            startDemo(DemoStart(rawValue: demo) ?? .discover)
            return
        }
        #endif
        MatrixChatService.clearAfterReinstall()
        DiscoverFilter.dropOldAgeLimit()
        if Keychain.get("api_token") == nil {
            notifications.signedOut()
            // Most likely new here: nothing is news to them.
            whatsNewRead()
            state = .signedOut
        } else {
            whatsNew = WhatsNew.unread
            state = await loadMe()
        }
    }

    /// From when it's on screen: leaving the app from there doesn't bring it back.
    func whatsNewShown() {
        if !isDemo { WhatsNew.read() }
    }

    func whatsNewRead() {
        whatsNew = false
        whatsNewShown()
    }

    private func loadMe() async -> State {
        offeringIdCheck = false
        do {
            let me = try await repository.me()
            // Chats kept on this phone from a different account must not show up for this one.
            PhotoMemory.clear()
            idCheck = me.idCheck
            if !isDemo {
                await matrixChat.forgetOtherAccount(matrixUserId: me.matrixUserId)
                notifications.signedIn(userId: me.userId, platforms: me.notifications ?? [])
            }
            return me.termsAccepted == false ? .needsTerms(me.profile) : signedInState(me.profile)
        } catch let e as APIError where e.status == 401 {
            await sessionExpired()
            return .signedOut
        } catch {
            // Only a rejected token signs out. Anything else (offline, server down) keeps the session.
            return .cantConnect(friendlyMessage(error, fallback: "Couldn't reach Vindhu. Check your connection."))
        }
    }

    private func signedInState(_ profile: Profile?) -> State {
        if let profile { .ready(profile) } else { .needsProfile }
    }

    /// "I agree" on the terms screen. Throws when the server couldn't be told, and stays there.
    func acceptTerms() async throws {
        guard case .needsTerms(let profile) = state else { return }
        try await repository.acceptTerms()
        if case .needsTerms = state { state = signedInState(profile) }
    }

    func startDemo(_ start: DemoStart = .discover) {
        demoRepo = DemoRepository(friends: start == .friends ? true : start == .friendsnotice ? false : nil)
        demoChat = DemoChatService()
        isDemo = true
        demoStart = start
        Task {
            switch start {
            case .welcome: state = .signedOut
            case .terms: state = .needsTerms(nil)
            case .profile: state = .needsProfile
            default:
                let next = await loadMe()
                offeringIdCheck = start == .getverified
                whatsNew = start == .whatsnew
                state = next
            }
        }
    }

    func signedIn(token: String) async {
        Keychain.set("api_token", token)
        state = await loadMe()
    }

    /// A first profile was made.
    func profileSaved(_ p: Profile) {
        offeringIdCheck = idCheck.map { $0.left != false } == true && p.idChecked != true
        whatsNewRead()
        state = .ready(p)
    }

    /// Whether a check can be started now, and the profile if the badge came meanwhile: a result can take minutes, and nobody has to wait for it.
    func refreshIdCheck() async -> Profile? {
        guard idCheck != nil, let now = try? await repository.me(), !Task.isCancelled else { return nil }
        idCheck = now.idCheck
        return now.profile?.idChecked == true ? now.profile : nil
    }

    /// Skipped, or done: on to the app.
    func idCheckOfferDone(_ me: Profile) {
        state = .ready(me)
        offeringIdCheck = false
    }

    /// The API rejected the token (expired or revoked). Only the token is forgotten: chats, their
    /// keys and the recovery key stay, so signing in again restores everything.
    private func sessionExpired() async {
        PhotoMemory.clear()
        if !isDemo {
            // The token first: without one nothing can start chat again (see `getClient`).
            Keychain.set("api_token", nil)
            notifications.signedOut()
            await matrixChat.pause()
        }
        isDemo = false
        demoStart = nil
    }

    /// Only while signed in: `loadMe` handles its own 401, and signed-out screens have no token to lose.
    private func tokenRejected() {
        switch state {
        case .ready, .needsProfile, .needsTerms: signInAgain()
        default: break
        }
    }

    /// Account deletion: everything on this phone goes, chats included.
    private func signOutQuietly() async {
        PhotoMemory.clear()
        if !isDemo {
            RecoveryKeyVault.delete(userId: matrixChat.signedInMatrixUser ?? MatrixChatService.savedSession()?.userId)
            // The keys go first: without them the chat files can't be opened, even if the app is
            // closed while the rest waits for a connection. Again at the end for anything a chat
            // setup under way saved in between.
            Keychain.clearAll()
            notifications.wipe()
            await matrixChat.signOut()
            Keychain.clearAll()
            DiscoverFilter.forget()
        }
        isDemo = false
        demoStart = nil
    }

    /// A fresh sign-in is needed (e.g. to move chats to this phone). Only the API token is
    /// forgotten: chats and their keys stay on this phone.
    func signInAgain() {
        Task {
            await sessionExpired()
            openSignIn = true
            state = .signedOut
        }
    }

    /// The Sign out button. Leaving the demo is immediate; a real sign-out asks first
    /// (RootView shows the question and calls `signOutNow`).
    func signOut() {
        if isDemo { signOutNow() } else { confirmingSignOut = true }
    }

    /// Like an expired session: chats, their keys and the recovery key stay on this phone for the
    /// same account. A different account signing in here wipes them (`forgetOtherAccount`).
    func signOutNow() {
        confirmingSignOut = false
        Task {
            await sessionExpired()
            state = .signedOut
        }
    }

    func deleteAccount() {
        guard !deleting else { return }
        deleting = true
        Task {
            defer { deleting = false }
            do {
                try await repository.deleteAccount()
                await signOutQuietly()
                state = .signedOut
            } catch {
                self.error = friendlyMessage(error, fallback: "Couldn't delete your account. Try again.")
            }
        }
    }
}

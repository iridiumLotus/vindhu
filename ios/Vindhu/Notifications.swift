import SwiftUI
import UIKit
import UserNotifications

/// "You have something new in Vindhu": a new interest, match or message, without saying which, or
/// from whom. Off until the person turns it on. Apple passes them on, and is told no more than that.
@MainActor
@Observable
final class Notifications {
    /// The app delegate hears from iOS and passes it on to this one.
    @ObservationIgnored static weak var current: Notifications?

    /// Whether this server can notify iOS at all.
    private(set) var offered = false
    private(set) var on = false
    /// The one time the app itself asks whether to turn them on.
    var asking = false

    private let api: APIClient
    private let currentToken: () -> String?
    /// Who is signed in, once that's known.
    private var account: String?
    private var waiting: [CheckedContinuation<String, Error>] = []
    /// One change at a time, or signing out and in again could leave the server with the wrong answer.
    private var last: Task<Void, Never>?

    init(api: APIClient, currentToken: @escaping () -> String?) {
        self.api = api
        self.currentToken = currentToken
        Self.current = self
    }

    private struct NotAvailable: Error {}

    // MARK: Kept on this phone

    private enum Key {
        static let wantedBy = "notifications.wantedBy"
        static let asked = "notifications.asked"
        static let told = "notifications.told"
        static let all = [wantedBy, asked, told]
    }

    /// The account that turned them on here. Kept when signing out: signing in again brings them back.
    private var wantedBy: String? {
        get { UserDefaults.standard.string(forKey: Key.wantedBy) }
        set { UserDefaults.standard.set(newValue, forKey: Key.wantedBy) }
    }

    /// The address the server may still have for this phone.
    private var told: String? {
        get { UserDefaults.standard.string(forKey: Key.told) }
        set { UserDefaults.standard.set(newValue, forKey: Key.told) }
    }

    // MARK: Signing in and out

    /// Signed in as `userId`, on a server that can notify `platforms`.
    func signedIn(userId: String, platforms: [String]) {
        account = userId
        // Someone else's choice doesn't count for this account.
        if wantedBy != userId { wantedBy = nil }
        offered = platforms.contains("ios")
        asking = offered && wantedBy == nil && UserDefaults.standard.string(forKey: Key.asked) != userId
        inTurn { await self.update() }
    }

    /// Signed out of this phone; `token` is the sign-in that ended.
    func signedOut(token: String?) {
        account = nil
        on = false
        asking = false
        clearShown()
        if told != nil { inTurn { await self.untell(token: token) } }
    }

    /// The account is deleted: nothing about it stays here.
    func wipe() {
        account = nil
        on = false
        asking = false
        clearShown()
        for key in Key.all { UserDefaults.standard.removeObject(forKey: key) }
        UIApplication.shared.unregisterForRemoteNotifications()
    }

    // MARK: Turning on and off

    func answered() {
        UserDefaults.standard.set(account, forKey: Key.asked)
        asking = false
    }

    enum Answer { case on, notAllowed, failed(String) }

    /// Asks for the phone's permission when it's needed, then turns them on.
    func turnOn() async -> Answer {
        answered()
        let center = UNUserNotificationCenter.current()
        if await center.notificationSettings().authorizationStatus == .notDetermined {
            _ = try? await center.requestAuthorization(options: [.alert, .sound])
        }
        guard await allowed() else { return .notAllowed }
        guard let mine = account else { return .failed("You've been signed out. Sign in again.") }
        var problem: Error?
        await inTurn {
            // Signed out, or in as someone else, while this waited.
            guard self.account == mine else { problem = NotAvailable(); return }
            do {
                try await self.tell()
                guard self.account == mine else { problem = NotAvailable(); return }
                self.wantedBy = mine
                self.on = true
            } catch {
                problem = error
            }
        }.value
        if let problem { return .failed(friendlyMessage(problem, fallback: "Couldn't turn on notifications. Check your connection and try again.")) }
        return .on
    }

    func turnOff() {
        answered()
        wantedBy = nil
        on = false
        clearShown()
        inTurn { await self.update() }
    }

    /// Off to the phone's settings to allow them: they're on as soon as that's done.
    func wantOnceAllowed() {
        answered()
        wantedBy = account
    }

    /// The app came on screen. They may be back from the phone's settings.
    func shown() {
        clearShown()
        guard account != nil else { return }
        inTurn {
            let should = self.offered && self.account != nil && self.wantedBy == self.account
            if self.on != (should ? await self.allowed() : false) { await self.update() }
        }
    }

    /// Makes the server's side fit what's wanted and allowed here. Tried again at the next start when it fails.
    private func update() async {
        let permitted = await allowed()
        let wanted = offered && account != nil && wantedBy == account && permitted
        on = wanted
        if wanted {
            try? await tell()
        } else if told != nil {
            await untell(token: currentToken())
        }
    }

    private func tell() async throws {
        let address = try await address()
        told = address
        try await api.notificationsOn(address: address)
    }

    private func untell(token: String?) async {
        // Apple stops passing them on to this phone, also when the server can't be told.
        UIApplication.shared.unregisterForRemoteNotifications()
        if let token { try? await api.notificationsOff(token: token) }
        told = nil
    }

    private func allowed() async -> Bool {
        switch await UNUserNotificationCenter.current().notificationSettings().authorizationStatus {
        case .authorized, .provisional, .ephemeral: true
        default: false
        }
    }

    private func clearShown() {
        UNUserNotificationCenter.current().removeAllDeliveredNotifications()
    }

    @discardableResult
    private func inTurn(_ work: @escaping @MainActor () async -> Void) -> Task<Void, Never> {
        let before = last
        let mine = Task { @MainActor in
            await before?.value
            await work()
        }
        last = mine
        return mine
    }

    // MARK: This phone's address

    private func address() async throws -> String {
        // iOS doesn't promise an answer: without a connection it may never come.
        let limit = Task { @MainActor in
            try await Task.sleep(for: .seconds(30))
            self.answer(.failure(NotAvailable()))
        }
        defer { limit.cancel() }
        return try await withCheckedThrowingContinuation { continuation in
            waiting.append(continuation)
            UIApplication.shared.registerForRemoteNotifications()
        }
    }

    private func answer(_ result: Result<String, Error>) {
        let asked = waiting
        waiting = []
        for continuation in asked { continuation.resume(with: result) }
    }

    fileprivate func registered(_ address: String) {
        if !waiting.isEmpty { return answer(.success(address)) }
        // Not asked for: Apple gave this phone another address.
        if address != told, account != nil, wantedBy == account { inTurn { await self.update() } }
    }

    fileprivate func registrationFailed(_ error: Error) { answer(.failure(error)) }
}

/// What only an app delegate is told.
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
        Notifications.current?.registered(token.map { String(format: "%02x", $0) }.joined())
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        Notifications.current?.registrationFailed(error)
    }

    /// With the app on screen nothing pops up: what's new shows there.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                            withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        done([])
    }
}

// MARK: - Screens

/// The switch on the Me screen. Nothing at all when the server can't notify iOS.
struct NotificationSwitch: View {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var scheme
    @Environment(\.openURL) private var openURL
    @State private var busy = false
    @State private var notAllowed = false
    @State private var problem: String?

    var body: some View {
        if model.notifications.offered && !model.isDemo {
            Toggle(isOn: Binding(get: { model.notifications.on || busy }, set: { $0 ? turnOn() : model.notifications.turnOff() })) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Notifications")
                    Text("For new interests, matches and messages. They only say there's something new in Vindhu, never who or what.")
                        .font(.caption)
                        .foregroundStyle(Palette.muted)
                }
            }
            .tint(Palette.of(scheme).accent)
            .disabled(busy)
            .padding(.horizontal, 20)
            .padding(.vertical, 14)
            .surface(20)
            .alert("Notifications are blocked", isPresented: $notAllowed) {
                Button("Open Settings") {
                    model.notifications.wantOnceAllowed()
                    if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("Your phone doesn't let Vindhu show notifications. You can allow them in Settings.")
            }
            .alert("Vindhu", isPresented: Binding(get: { problem != nil }, set: { if !$0 { problem = nil } })) {
                Button("OK") {}
            } message: {
                Text(problem ?? "")
            }
        }
    }

    private func turnOn() {
        busy = true
        Task {
            switch await model.notifications.turnOn() {
            case .on: break
            case .notAllowed: notAllowed = true
            case .failed(let message): problem = message
            }
            busy = false
        }
    }
}

/// Asked once, after signing in. "Not now" is final: from then on there's only the switch.
struct AskAboutNotifications: ViewModifier {
    @Environment(AppModel.self) private var model

    func body(content: Content) -> some View {
        @Bindable var notifications = model.notifications
        content.alert("Turn on notifications?", isPresented: $notifications.asking) {
            Button("Turn on") {
                Task {
                    // Someone who says no to the phone's own question has just answered: don't ask again.
                    if case .failed(let message) = await model.notifications.turnOn() { model.error = message }
                }
            }
            Button("Not now", role: .cancel) { model.notifications.answered() }
        } message: {
            Text("Vindhu can tell you about new interests, matches and messages.\n\nA notification shows the name Vindhu and that there's something new, never who or what. You can turn them off any time under Me.")
        }
    }
}

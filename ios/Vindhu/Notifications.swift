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
    /// Being turned on right now.
    private(set) var busy = false
    /// The one time the app itself asks whether to turn them on.
    var asking = false
    /// The phone's settings don't allow them.
    var blocked = false
    /// Why turning them on didn't work.
    var problem: String?
    /// A question or message about them is open or may still come, iOS's own question included.
    var unsettled: Bool { asking || busy || blocked || problem != nil }

    private let api: APIClient
    private let currentToken: () -> String?
    /// Who is signed in. Nil while that isn't known yet, and when it's nobody (`signedOut`).
    private var account: String?
    private var nobody = false
    /// The server knows what's wanted here. If not, it's tried again when the app is next opened.
    private var settled = false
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

    private let kept = UserDefaults.standard

    /// Each account's own choice stays when it signs out: signing in again brings notifications back.
    private func wants(_ id: String) -> Bool { kept.bool(forKey: "notifications.wanted.\(id)") }
    private func setWants(_ id: String, _ value: Bool) { kept.set(value, forKey: "notifications.wanted.\(id)") }

    /// The address the server may still have for this phone. In the Keychain, so that a backup put on
    /// another phone doesn't bring it along.
    private var told: String? {
        get { Keychain.get("push_told") }
        set { Keychain.set("push_told", newValue) }
    }

    /// Whose notifications the server has said come here.
    private var toldFor: String? {
        get { Keychain.get("push_told_for") }
        set { Keychain.set("push_told_for", newValue) }
    }

    // MARK: Signing in and out

    /// Signed in as `userId`, on a server that can notify `platforms`.
    func signedIn(userId: String, platforms: [String]) {
        account = userId
        nobody = false
        offered = platforms.contains("ios")
        asking = offered && !wants(userId) && !kept.bool(forKey: "notifications.asked.\(userId)")
        inTurn { await self.update() }
    }

    /// Signed out of this phone, or found so when the app starts.
    func signedOut() {
        account = nil
        nobody = true
        on = false
        asking = false
        blocked = false
        problem = nil
        clearShown()
        // At once, and without needing a connection: Apple stops passing them on to this phone.
        UIApplication.shared.unregisterForRemoteNotifications()
        answer(.failure(NotAvailable())) // Nothing waits for an address any more.
        inTurn { await self.update() }
    }

    /// The account is deleted: nothing about it stays here. The server has forgotten the phone with it.
    func wipe() {
        if let account {
            kept.removeObject(forKey: "notifications.wanted.\(account)")
            kept.removeObject(forKey: "notifications.asked.\(account)")
        }
        signedOut()
    }

    // MARK: Turning on and off

    func answered() {
        if let account { kept.set(true, forKey: "notifications.asked.\(account)") }
        asking = false
    }

    /// Asks for the phone's permission when it's needed, then turns them on. Goes on when the screen is left.
    /// `after`: time for a question that's still closing. iOS can lose one that opens during that.
    func turnOn(after: Duration = .zero) {
        answered()
        guard let who = account, !busy else { return }
        busy = true
        Task {
            defer { busy = false }
            try? await Task.sleep(for: after)
            let center = UNUserNotificationCenter.current()
            let asks = await center.notificationSettings().authorizationStatus == .notDetermined
            if asks { _ = try? await center.requestAuthorization(options: [.alert, .sound]) }
            guard await allowed() else {
                // Someone who says no to the phone's own question has just answered: say no more.
                if !asks, account == who { blocked = true }
                return
            }
            guard account == who else { return }
            setWants(who, true)
            await inTurn { await self.update() }.value
        }
    }

    func turnOff() {
        answered()
        if let account { setWants(account, false) }
        on = false
        clearShown()
        // At once, and without needing a connection, as when signing out.
        UIApplication.shared.unregisterForRemoteNotifications()
        answer(.failure(NotAvailable())) // Nothing waits for an address any more.
        inTurn { await self.update() }
    }

    /// Off to the phone's settings to allow them: they're on as soon as that's done.
    func wantOnceAllowed() {
        answered()
        if let account { setWants(account, true) }
    }

    /// The app came on screen. They may be back from the phone's settings, or have a connection again.
    func shown() {
        clearShown()
        guard account != nil || nobody else { return }
        inTurn {
            let should = await self.shouldBeOn()
            if !self.settled || self.on != should { await self.update() }
        }
    }

    /// Makes the server's side fit what's wanted and allowed here.
    private func update() async {
        let should = await shouldBeOn()
        guard let who = account else {
            if nobody { settled = await stop() }
            return
        }
        guard should else {
            on = false
            settled = await stop()
            return
        }
        // It's on once the server has said so. After that, no connection for a moment changes nothing.
        on = toldFor == who
        do {
            settled = try await tell(who)
            if settled, account == who, wants(who) { on = true }
        } catch {
            settled = false
            guard account == who, wants(who), toldFor != who else { return }
            setWants(who, false)
            on = false
            problem = friendlyMessage(error, fallback: "Couldn't turn on notifications. Check your connection and try again.")
            // The server may have heard it even so, or still have this phone for someone else.
            settled = await stop()
        }
    }

    private func shouldBeOn() async -> Bool {
        let permitted = await allowed()
        guard let account else { return false }
        return offered && wants(account) && permitted
    }

    /// False when `who` signed out or turned them off meanwhile, so the server wasn't told.
    private func tell(_ who: String) async throws -> Bool {
        guard let token = currentToken(), account == who else { return false }
        let mine = try await address()
        guard account == who, wants(who) else { return false }
        if let told, told != mine { try await api.notificationsOff(address: told) }
        told = mine
        try await api.notificationsOn(address: mine, token: token)
        toldFor = who
        return true
    }

    /// Whether the server has forgotten this phone.
    private func stop() async -> Bool {
        UIApplication.shared.unregisterForRemoteNotifications()
        toldFor = nil
        guard let old = told else { return true }
        do {
            try await api.notificationsOff(address: old)
            told = nil
            return true
        } catch {
            return false
        }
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
        if address != told, on { inTurn { await self.update() } }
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

    var body: some View {
        let notifications = model.notifications
        if notifications.offered && !model.isDemo {
            SettingSwitch(title: "Notifications",
                          about: "For new interests, matches and messages. They only say there's something new in Vindhu, never who or what.",
                          busy: notifications.busy,
                          on: Binding(get: { notifications.on || notifications.busy }, set: { $0 ? notifications.turnOn() : notifications.turnOff() }))
        }
    }
}

/// A setting on the Me screen that's on or off.
struct SettingSwitch: View {
    @Environment(\.colorScheme) private var scheme
    var title: String
    var about: String
    var busy: Bool
    @Binding var on: Bool

    var body: some View {
        Toggle(isOn: $on) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                Text(about)
                    .font(.caption)
                    .foregroundStyle(Palette.muted)
            }
        }
        .tint(Palette.of(scheme).accent)
        .disabled(busy)
        .padding(.horizontal, 20)
        .padding(.vertical, 14)
        .surface(20)
    }
}

/// The one question after signing in ("Not now" is final: from then on there's only the switch), and
/// what went wrong when turning them on. Over every tab, as people may have moved on.
struct NotificationDialogs: ViewModifier {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL

    func body(content: Content) -> some View {
        @Bindable var notifications = model.notifications
        content
            .alert("Turn on notifications?", isPresented: $notifications.asking) {
                Button("Turn on") { notifications.turnOn(after: .milliseconds(600)) }
                Button("Not now", role: .cancel) { notifications.answered() }
            } message: {
                Text("Vindhu can tell you about new interests, matches and messages.\n\nA notification shows the name Vindhu and that there's something new, never who or what. You can turn them off any time under Me.")
            }
            .alert("Notifications are blocked", isPresented: $notifications.blocked) {
                Button("Open Settings") {
                    notifications.wantOnceAllowed()
                    if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("Your phone doesn't let Vindhu show notifications. You can allow them in Settings.")
            }
            .alert("Vindhu", isPresented: Binding(get: { notifications.problem != nil }, set: { if !$0 { notifications.problem = nil } })) {
                Button("OK") {}
            } message: {
                Text(notifications.problem ?? "")
            }
    }
}

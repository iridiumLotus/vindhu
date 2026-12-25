import Foundation
import Network
import Observation

/// An error whose description is already a plain sentence for people, so it can be shown as is.
protocol FriendlyError: LocalizedError {}

/// "45 seconds", "1 minute", "12 minutes".
func waitText(_ seconds: Int) -> String {
    if seconds < 60 { return "\(seconds) seconds" }
    let minutes = (seconds + 59) / 60
    return minutes == 1 ? "1 minute" : "\(minutes) minutes"
}

/// A plain sentence for an API error, or nil when there's nothing more useful to say than the caller's fallback.
/// `retryAfter` comes with sign-in limits; when the server leaves it out (someone keeps retrying), we don't guess a time.
func apiErrorMessage(status: Int, code: String, retryAfter: Int? = nil) -> String? {
    switch (status, code) {
    case (_, "too_many_requests") where retryAfter != nil:
        return "Too many codes for this email. Try again in \(waitText(retryAfter!))."
    case (_, "too_many_attempts") where retryAfter != nil:
        return "Too many wrong codes. Try again in \(waitText(retryAfter!))."
    case (_, "code_used_up"): return "Too many wrong tries for this code. Tap Resend code to get a new one."
    case (_, "code_expired"): return "This code has expired. Tap Resend code to get a new one."
    case (_, "try_later"), (_, "too_many_requests"), (_, "too_many_attempts"): return "Too many tries. Please try again later."
    case (429, _): return "Too many tries. Please wait a few minutes and try again."
    case (_, "fresh_sign_in_required"): return "For your safety, sign in again before you move your chats."
    case (_, "chat_already_set_up"): return "Your chats are set up on another phone."
    case (_, "email_provider_not_accepted"): return "New accounts need a Gmail, iCloud, Outlook, Yahoo or Proton email address. Go back and use one of those."
    case (_, "banned"): return "This account can't use Vindhu. If you think that's wrong, write to feedback@vindhu.date."
    case (401, _): return "You've been signed out. Sign in again."
    case (500..., _): return "Vindhu isn't responding right now. Try again in a minute."
    default: return nil
    }
}

/// Its description is always a plain sentence, so it's safe to show if it slips through.
extension APIError: LocalizedError {
    var errorDescription: String? { apiErrorMessage(status: status, code: code, retryAfter: retryAfter) ?? "Something went wrong. Try again." }
}

extension WrongRecoveryKeyError: FriendlyError {}

/// What to show people for this error. Raw technical text (HTTP codes, SDK errors) is never shown:
/// anything without a known plain sentence becomes `fallback`.
func friendlyMessage(_ error: Error, fallback: String = "Something went wrong. Try again.") -> String {
    if let e = error as? APIError { return apiErrorMessage(status: e.status, code: e.code, retryAfter: e.retryAfter) ?? fallback }
    if let e = error as? FriendlyError { return e.errorDescription ?? fallback }
    if error is URLError { return "Couldn't reach Vindhu. Check your connection." }
    return fallback
}

/// The other person changed something meanwhile (withdrew, was matched, left), so there's nothing left to act on.
func isGone(_ error: Error) -> Bool { (error as? APIError)?.status == 404 }

/// Why an interest couldn't be sent: the daily limit isn't a connection problem.
func interestMessage(_ error: Error) -> String {
    if let e = error as? APIError, e.status == 429 { return "You've sent a lot of interests today. You can send more tomorrow." }
    if isGone(error) { return "This person isn't available any more." }
    return friendlyMessage(error, fallback: "Couldn't send. Check your connection and try again.")
}

/// True when the request never reached Vindhu (no connection, timeout) or the server is down.
func isConnectionProblem(_ error: Error) -> Bool {
    if error is URLError { return true }
    if let e = error as? APIError { return e.status >= 500 || e.status == 429 }
    return false
}

/// Whether the phone has a usable network, updated as it comes and goes (NWPathMonitor).
@Observable
final class NetworkMonitor: @unchecked Sendable {
    static let shared = NetworkMonitor()

    /// Read on the main thread for views; it's updated there.
    private(set) var isOnline = true

    @ObservationIgnored private let monitor = NWPathMonitor()
    @ObservationIgnored private var handlers: [(Bool) -> Void] = []

    private init() {
        monitor.pathUpdateHandler = { [weak self] path in
            let online = path.status == .satisfied
            DispatchQueue.main.async { self?.update(online) }
        }
        monitor.start(queue: DispatchQueue(label: "org.vindhu.network"))
    }

    private func update(_ online: Bool) {
        guard online != isOnline else { return }
        isOnline = online
        for handler in handlers { handler(online) }
    }

    /// Calls `handler` on the main thread each time the phone goes online or offline.
    func onChange(_ handler: @escaping (Bool) -> Void) {
        DispatchQueue.main.async { self.handlers.append(handler) }
    }

    /// Returns once the phone is online.
    func waitUntilOnline() async {
        while !isOnline && !Task.isCancelled {
            try? await Task.sleep(for: .seconds(1))
        }
    }
}

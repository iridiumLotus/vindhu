import Foundation
import Observation

/// Emoji verification between two matches (Matrix SAS, the same idea as Telegram's key emoji).
///
/// Both phones turn the encryption keys they see into 7 emoji. If the two people compare them on a
/// call or in person and they match, nobody (not even Vindhu's server) is in the middle of the chat.
enum VerificationState: Equatable {
    case idle
    /// We asked; waiting for them to accept on their phone.
    case requesting(name: String)
    /// They asked us. `ownDevice`: the request comes from a new sign-in to my own chat account.
    case incoming(userId: String, name: String, flowId: String, ownDevice: Bool)
    /// Accepted; the phones are exchanging keys.
    case starting(name: String)
    /// Show these and ask whether the other phone shows exactly the same.
    case compare(name: String, emoji: [VerificationEmoji])
    /// We said they match; waiting for the other person to say the same.
    case waitingForThem(name: String)
    case verified(name: String)
    /// Cancelled by either side. `mismatch` means someone said the emoji didn't match.
    case cancelled(name: String, mismatch: Bool)
    case failed(name: String)

    var isFinished: Bool {
        switch self {
        case .verified, .cancelled, .failed: true
        default: false
        }
    }
}

struct VerificationEmoji: Equatable, Hashable {
    var symbol: String
    var description: String
}

/// Keeps one person from covering the app with verification requests (or making it look them up over
/// and over): after "Not now", or three requests in ten minutes, their next ones are ignored for a
/// while. They can still be asked first.
struct VerificationRequestLimit {
    private var takenAt: [String: [Date]] = [:]
    private var mutedUntil: [String: Date] = [:]

    /// Counts a request from `userId`. False if it should be ignored.
    mutating func take(_ userId: String, now: Date = Date()) -> Bool {
        let recent = (takenAt[userId] ?? []).filter { now.timeIntervalSince($0) < 10 * 60 }
        guard now >= (mutedUntil[userId] ?? .distantPast), recent.count < 3 else { return false }
        takenAt[userId] = recent + [now]
        return true
    }

    mutating func declined(_ userId: String, now: Date = Date()) {
        mutedUntil[userId] = now.addingTimeInterval(5 * 60)
    }
}

/// Observable holder so SwiftUI can follow the verification from anywhere in the app.
@Observable
final class VerificationCenter {
    var state: VerificationState = .idle

    /// Updates from any thread (SDK callbacks arrive off the main thread).
    func set(_ new: VerificationState) {
        if Thread.isMainThread { state = new } else { DispatchQueue.main.async { self.state = new } }
    }
}

/// Used by demo mode and screenshots; the real emoji come from the SDK.
let demoVerificationEmoji: [VerificationEmoji] = [
    .init(symbol: "🐶", description: "Dog"), .init(symbol: "🔑", description: "Key"),
    .init(symbol: "🌴", description: "Palm tree"), .init(symbol: "🎸", description: "Guitar"),
    .init(symbol: "🐟", description: "Fish"), .init(symbol: "⚓", description: "Anchor"),
    .init(symbol: "🌙", description: "Moon"),
]

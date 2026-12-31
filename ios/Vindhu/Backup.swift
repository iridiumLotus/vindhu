import Foundation
import Observation

/// Encrypted chat backup: message keys and this account's security keys are kept on the server,
/// encrypted with a recovery key that only the user has (on the phone and, if they choose,
/// in iCloud Keychain). A new phone uses the key to read old chats and to prove it's
/// the same person, so matches don't see a "security key changed" warning.
enum BackupStatus: Equatable {
    /// Chat isn't set up on this phone yet.
    case off
    case settingUp
    case on
    /// This phone joined an account that has a backup; it needs the recovery key to read old chats.
    case needsKey
    /// Nobody has this account's security keys any more: the phone that made them was gone before its first
    /// backup. Matches' phones give message keys only to phones signed with them, so this one can't read
    /// anything new, and no recovery key can change that. Only starting over does.
    case needsNewStart
    case failed(String)
}

/// The recovery key didn't unlock the backup.
struct WrongRecoveryKeyError: LocalizedError {
    var errorDescription: String? { "That recovery key didn't work. Check it and try again." }
}

/// Observable holder so SwiftUI can follow the backup from anywhere in the app.
@Observable
final class BackupCenter {
    var status: BackupStatus
    /// A new recovery key the user should be offered to save; cleared with `recoveryKeySaveHandled()`.
    var keyToSave: String?
    /// The user closed the "Restore your chats" prompt; Privacy & security can open it again.
    var restoreDismissed = false
    /// The same for "Set up chat again".
    var newStartDismissed = false
    /// A chat is on screen. The prompts only show over a chat: chat may have been set up in the
    /// background, and over other screens the question would come from nowhere.
    var chatOpen = false
    /// "Restore chats" or "Start over" was tapped on Privacy & security, or "Fix it" in a chat.
    var askRestore = false
    /// This phone is signed by its own account, so it can read what's sent to it, whatever the backup's state.
    private(set) var phoneSigned = false

    init(status: BackupStatus = .off) { self.status = status }

    /// Updates from any thread (SDK work runs off the main thread).
    func set(_ new: BackupStatus) {
        onMain {
            // Asked for in the last state: it mustn't open the card of the next one by itself.
            if self.status != new { self.askRestore = false }
            self.status = new
        }
    }

    func setPhoneSigned() { onMain { self.phoneSigned = true } }

    func offerToSave(_ key: String?) { onMain { self.keyToSave = key } }

    func reset() {
        onMain {
            self.status = .off
            self.keyToSave = nil
            self.restoreDismissed = false
            self.newStartDismissed = false
            self.askRestore = false
            self.phoneSigned = false
        }
    }

    private func onMain(_ work: @escaping () -> Void) {
        if Thread.isMainThread { work() } else { DispatchQueue.main.async(execute: work) }
    }
}

/// Used by demo mode and screenshots.
let demoRecoveryKey = "EsTb Qa7s 3kVp Xm2N 8rHd Lw4G yT6c Jz9F Bn5K Pq1V Rf3M Ud8S"

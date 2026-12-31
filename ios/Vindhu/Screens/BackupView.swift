import SwiftUI
import Security
import UIKit
import UniformTypeIdentifiers

/// Keeps the recovery key in iCloud Keychain, which syncs it to the user's new phone.
enum RecoveryKeyVault {
    private static let service = "org.vindhu.app.recovery"
    /// Used before keys were saved per chat account; still read so those saved keys keep working.
    private static let legacyAccount = "Vindhu chat recovery key"

    /// One item per chat account, so two Vindhu accounts on one Apple ID don't overwrite each other.
    private static var account: String {
        // The key's owner while chat is being moved here: the session is gone then.
        guard let userId = MatrixChatService.savedSession()?.userId ?? Keychain.get(MatrixChatService.recoveryKeyOwnerName) else { return legacyAccount }
        return "\(legacyAccount) (\(userId))"
    }

    private static func base(_ account: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            // Synced through iCloud Keychain; such items can't use the ThisDeviceOnly classes.
            kSecAttrSynchronizable as String: true,
        ]
    }

    static func save(_ key: String) -> Bool {
        let data = Data(key.utf8)
        let item = base(account)
        var status = SecItemUpdate(item as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if status == errSecItemNotFound {
            var add = item
            add[kSecValueData as String] = data
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
            status = SecItemAdd(add as CFDictionary, nil)
        }
        return status == errSecSuccess
    }

    /// Account deletion: the copy in iCloud Keychain goes too. Call while the chat session is still saved.
    /// `userId` is the account's chat ID; without it only the older item below can be looked at.
    static func delete(userId: String?) {
        let mine = Keychain.get(MatrixChatService.recoveryKeyName)
        if let userId { SecItemDelete(base("\(legacyAccount) (\(userId))") as CFDictionary) }
        // The older, shared item is only this account's if it holds the same key.
        if let mine, load(legacyAccount) == mine { SecItemDelete(base(legacyAccount) as CFDictionary) }
    }

    /// The saved key, synced from the user's other devices. Nil if there's none.
    static func load() -> String? {
        load(account) ?? load(legacyAccount)
    }

    private static func load(_ account: String) -> String? {
        var query = base(account)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }
}

/// Copies the key for this phone only, and clears it from the clipboard after a minute.
private func copyKey(_ key: String) {
    UIPasteboard.general.setItems(
        [[UTType.plainText.identifier: key]],
        options: [.localOnly: true, .expirationDate: Date.now.addingTimeInterval(60)]
    )
}

/// Blurs the recovery key whenever the app isn't in front, so the app switcher snapshot
/// doesn't show it. Text selection is off on purpose: the system Copy would put the key on
/// the clipboard (and Universal Clipboard) without the local-only, one-minute copy above.
private struct RecoveryKeyText: View {
    var key: String
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        Text(key)
            .font(.footnote.monospaced())
            .blur(radius: scenePhase == .active ? 0 : 8)
            .privacySensitive()
    }
}

/// Shown over a chat: offer to save a new recovery key, or ask for it on a new phone.
struct BackupPrompts: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let chat = model.chat
        let backup = chat.backup
        if let key = backup.keyToSave, backup.chatOpen {
            PromptCard { SaveKeyCard(key: key, onDone: { chat.recoveryKeySaveHandled() }, onLater: { chat.recoveryKeyLater() }) }
        } else if backup.status == .needsKey, backup.askRestore || (backup.chatOpen && !backup.restoreDismissed) {
            PromptCard {
                RestoreCard(chat: chat, onDismiss: {
                    backup.askRestore = false
                    backup.restoreDismissed = true
                })
            }
        } else if backup.status == .needsNewStart, backup.askRestore || (backup.chatOpen && !backup.newStartDismissed) {
            PromptCard {
                NewStartCard(chat: chat, onDismiss: {
                    backup.askRestore = false
                    backup.newStartDismissed = true
                })
            }
        }
    }
}

/// A glass card over a dimmed screen, like the verification overlay.
private struct PromptCard<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        ZStack {
            Color.black.opacity(0.45).ignoresSafeArea()
                .onTapGesture {} // swallow taps behind the card
            // Scrolls when large text makes it taller than the screen.
            ScrollView {
                content
                    .padding(22)
                    .frame(maxWidth: .infinity)
                    .surface(28)
                    .padding(20)
            }
            .defaultScrollAnchor(.center, for: .alignment)
            .scrollBounceBehavior(.basedOnSize)
                .transition(.scale(scale: 0.92).combined(with: .opacity))
        }
        // VoiceOver stays in the card too: the chat behind it can't be used.
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
    }
}

private struct PromptButton: View {
    var title: String
    var prominent = false
    var action: () -> Void
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        if prominent {
            Button(action: action) { label }
                .buttonStyle(.primary)
        } else {
            Button(action: action) { label }
                .buttonStyle(.bordered)
                .buttonBorderShape(.capsule)
        }
    }

    private var label: some View {
        Text(title).font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
    }
}

private let copiedNote = "Copied. Paste it somewhere safe within a minute, then it's cleared."

private struct SaveKeyCard: View {
    var key: String
    var onDone: () -> Void
    var onLater: () -> Void
    @State private var note: String?
    // Copying alone doesn't save it: the question stays until they say they've put it somewhere.
    @State private var copied = false
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: "icloud.and.arrow.up")
                .font(.system(size: 42, weight: .semibold))
                .foregroundStyle(Palette.of(scheme).accent)
                .accessibilityHidden(true)
            Text("Save your recovery key").font(.title2.weight(.semibold))
            Text("Without this key you can't read your old chats on a new phone. We can't recover it for you.")
                .font(.subheadline).foregroundStyle(Palette.muted)
            RecoveryKeyText(key: key)
            if let note { Text(note).font(.footnote.weight(.medium)) }
            if copied {
                PromptButton(title: "I've saved it", prominent: true, action: onDone).padding(.top, 8)
            } else {
                PromptButton(title: "Save to iCloud Keychain", prominent: true) {
                    if RecoveryKeyVault.save(key) {
                        onDone()
                    } else {
                        note = "Couldn't save it to iCloud Keychain. Tap Copy key and keep it somewhere safe."
                    }
                }
                .padding(.top, 8)
            }
            PromptButton(title: copied ? "Copy again" : "Copy key") {
                copyKey(key)
                copied = true
                note = copiedNote
            }
            PromptButton(title: "Later", action: onLater)
            Text("You can find it any time in Me > Privacy & security.").font(.footnote).foregroundStyle(Palette.muted)
        }
        .multilineTextAlignment(.center)
    }
}

/// Above the message box while this phone can't read what's sent to it (see `BackupStatus`).
struct LockedNotice: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let backup = model.chat.backup
        if !backup.phoneSigned, backup.status == .needsKey || backup.status == .needsNewStart {
            VStack(alignment: .leading, spacing: 6) {
                Label("New messages stay locked", systemImage: "lock.fill")
                    .labelStyle(.titleAndIcon)
                    .font(.subheadline.weight(.semibold))
                Text("This phone can't open messages sent to you until chat is fully set up.")
                    .font(.footnote)
                    .foregroundStyle(Palette.muted)
                Button { backup.askRestore = true } label: {
                    Text("Fix it").font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered)
                .buttonBorderShape(.capsule)
                .padding(.top, 4)
            }
            .padding(16)
            .background(.red.opacity(0.08), in: .rect(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(.red.opacity(0.3)))
        }
    }
}

/// For `BackupStatus.needsNewStart`: no recovery key can help, so it isn't asked for.
private struct NewStartCard: View {
    var chat: ChatService
    var onDismiss: () -> Void
    @State private var busy = false
    @State private var error: String?
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: "lock.trianglebadge.exclamationmark")
                .font(.system(size: 42, weight: .semibold))
                .foregroundStyle(Palette.of(scheme).accent)
                .accessibilityHidden(true)
            Text("Set up chat again").font(.title2.weight(.semibold))
            Text("Chat wasn't fully set up before, so this phone can't open messages sent to you. Starting over fixes that.")
                .font(.subheadline).foregroundStyle(Palette.muted)
            Text("Messages that are locked now stay locked, so ask for them again. Your matches will see that your security key changed. Tell them it's you, by call or in person.")
                .font(.subheadline).foregroundStyle(Palette.muted)
            if let error { Text(error).font(.footnote).foregroundStyle(.red) }
            if busy { ProgressView("Setting up…") }
            PromptButton(title: "Start over", prominent: true) { startFresh() }
                .disabled(busy)
                .padding(.top, 8)
            PromptButton(title: "Not now") { onDismiss() }.disabled(busy)
        }
        .multilineTextAlignment(.center)
    }

    private func startFresh() {
        busy = true
        error = nil
        Task {
            do {
                try await chat.startFresh()
                onDismiss()
            } catch {
                self.error = friendlyMessage(error, fallback: "Couldn't start over.")
            }
            busy = false
        }
    }
}

struct RestoreCard: View {
    var chat: ChatService
    var onDismiss: () -> Void
    @State private var typing = false
    @State private var typed = ""
    @State private var confirmFresh = false
    @State private var busy = false
    @State private var error: String?
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: "key.icloud")
                .font(.system(size: 42, weight: .semibold))
                .foregroundStyle(Palette.of(scheme).accent)
                .accessibilityHidden(true)
            Text("Restore your chats").font(.title2.weight(.semibold))
            Text("This phone needs your recovery key to read your chats and to show your matches it's still you. Until then, new messages stay locked too.")
                .font(.subheadline).foregroundStyle(Palette.muted)
            if typing {
                TextField("Recovery key", text: $typed, axis: .vertical)
                    .accessibilityLabel("Recovery key")
                    .lineLimit(2...4)
                    .font(.body.monospaced())
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .padding(12)
                    .surface(12)
            }
            if let error { Text(error).font(.footnote).foregroundStyle(.red) }
            if busy { ProgressView("Restoring…") }
            if typing {
                PromptButton(title: "Restore", prominent: true) { restore(typed) }
                    .disabled(busy || typed.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    .padding(.top, 8)
            } else {
                PromptButton(title: "Use saved key", prominent: true) {
                    // iCloud Keychain syncs on its own, so the key is just there if it was saved.
                    if let saved = RecoveryKeyVault.load() { restore(saved) } else { typing = true }
                }
                .disabled(busy)
                .padding(.top, 8)
                PromptButton(title: "Type key") { typing = true }.disabled(busy)
            }
            PromptButton(title: "Start over") { confirmFresh = true }.disabled(busy)
            PromptButton(title: "Not now") { onDismiss() }.disabled(busy)
        }
        .multilineTextAlignment(.center)
        // The typed key isn't left in the app switcher's snapshot.
        .hiddenWhenInactive()
        .alert("Start over without old chats?", isPresented: $confirmFresh) {
            Button("Start over", role: .destructive) { startFresh() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Your earlier messages stay unreadable on this phone. Your matches will see that your security key changed and should check with you by call or in person.")
        }
    }

    private func restore(_ key: String) {
        busy = true
        error = nil
        Task {
            do {
                try await chat.restoreBackup(key)
                onDismiss()
            } catch {
                self.error = friendlyMessage(error, fallback: "Couldn't restore your chats.")
            }
            busy = false
        }
    }

    private func startFresh() {
        busy = true
        error = nil
        Task {
            do {
                try await chat.startFresh()
                onDismiss()
            } catch {
                self.error = friendlyMessage(error, fallback: "Couldn't start over.")
            }
            busy = false
        }
    }
}

/// The "Chat backup" card on the Privacy & security screen.
struct BackupSection: View {
    @Environment(AppModel.self) private var model
    @State private var shown: String?
    @State private var note: String?
    /// The key is on this phone, also while chats aren't connected (offline, or no match right now).
    @State private var hasKey = false
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let chat = model.chat
        let status = chat.backup.status
        let showsKey = status == .on || hasKey && status != .needsKey && status != .needsNewStart
        VStack(alignment: .leading, spacing: 10) {
            Label("Chat backup", systemImage: "checkmark.icloud").font(.headline)
            Text(statusText(status)).font(.subheadline).foregroundStyle(Palette.muted)
            if let shown { RecoveryKeyText(key: shown) }
            if let note { Text(note).font(.footnote.weight(.medium)).foregroundStyle(Palette.muted) }
            if showsKey {
                Button {
                    Task {
                        let key = await chat.recoveryKey()
                        if key == nil {
                            note = "This phone doesn't have the key. Use the copy you saved."
                        } else if shown == nil {
                            shown = key
                        } else if let key {
                            copyKey(key)
                            note = copiedNote
                        }
                    }
                } label: {
                    sectionLabel(shown == nil ? "Show recovery key" : "Copy recovery key")
                }
                .buttonStyle(.bordered)
                .buttonBorderShape(.capsule)
                Button {
                    Task {
                        let key = await chat.recoveryKey()
                        if model.isDemo {
                            // Never put the sample key in the user's real iCloud Keychain.
                            note = "Saved to iCloud Keychain."
                        } else if let key {
                            note = RecoveryKeyVault.save(key)
                                ? "Saved to iCloud Keychain."
                                : "Couldn't save it. Copy the key and keep it somewhere safe."
                        } else {
                            note = "This phone doesn't have the key. Use the copy you saved."
                        }
                    }
                } label: {
                    sectionLabel("Save to iCloud Keychain")
                }
                .buttonStyle(.bordered)
                .buttonBorderShape(.capsule)
            } else if status == .needsKey {
                // Opens the same restore card that's shown over a chat.
                Button { chat.backup.askRestore = true } label: { sectionLabel("Restore chats") }
                    .buttonStyle(.primary)
            } else if status == .needsNewStart {
                Button { chat.backup.askRestore = true } label: { sectionLabel("Start over") }
                    .buttonStyle(.primary)
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .surface(20)
        .task(id: status) { hasKey = await chat.recoveryKey() != nil }
    }

    private func statusText(_ status: BackupStatus) -> String {
        switch status {
        case .on: "On. Your chats are backed up, encrypted with a recovery key only you have, so a new phone can read them."
        case .settingUp: "Setting up…"
        case .needsKey: "This phone needs your recovery key to read your chats. Until then, new messages stay locked too."
        case .needsNewStart: "Chat isn't fully set up on this phone, so new messages stay locked. Start over to fix it."
        case .off where hasKey: "Your recovery key is saved on this phone."
        case .off: "Turns on once you have a match."
        case .failed(let message): message
        }
    }

    private func sectionLabel(_ title: String) -> some View {
        Text(title).font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6)
    }
}

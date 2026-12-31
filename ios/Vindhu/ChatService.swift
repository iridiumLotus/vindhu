import Foundation
import Observation
import Security
import UIKit
import os
import MatrixRustSDK

/// One chat per match. Messages are end-to-end encrypted by the Matrix SDK on this device.
protocol ChatService: AnyObject {
    func messages(for match: Match) -> AsyncThrowingStream<[ChatMessage], Error>
    /// Adds earlier messages to an open chat's `messages`, when there are more (see `ChatActivity.earlier`).
    func loadEarlier(_ match: Match) async throws
    /// `replyTo`: the `mark` of the message it answers.
    func send(_ text: String, to match: Match, replyTo: String?) async throws
    /// Sends a photo, encrypted like a message. Returns once it's uploaded (it shows as "Sending…" until then).
    func sendPhoto(_ photo: PreparedPhoto, to match: Match) async throws
    /// A chat photo, or its thumbnail, decrypted on this phone.
    func photoData(_ photo: ChatPhoto, thumbnail: Bool) async throws -> Data
    /// Try a message that failed to send (see `ChatMessage.failed`) again.
    func retrySend(_ messageId: String, in match: Match) async throws
    /// Takes one of my messages back, for both of us. One that wasn't sent yet just goes away.
    func unsend(_ messageId: String, in match: Match) async throws
    /// Accept the match's new security key (after checking with them) and resend held messages.
    func trustNewIdentity(of match: Match) async throws
    /// Matches whose security key changed since this phone last accepted it (verified or not).
    /// Their chat holds sending until the user checks with them (`trustNewIdentity`).
    var keyChanges: KeyChangeCenter { get }
    /// Take over the chat account from a previous phone. Needs a fresh sign-in.
    func moveChatsToThisPhone() async throws
    func signOut() async

    /// Whether the match has opened chat at least once. Before that their phone has no keys, so a
    /// message sent now could never be decrypted by them; the chat screen holds the composer.
    /// Nil while it can't be told yet (chat is still being set up on this phone, or no connection).
    func matchHasChat(_ match: Match) async -> Bool?

    // MARK: Between opening chats
    /// Gets this phone ready for the user's matches without opening a chat: sets chat up the first
    /// time (never moving it from another phone), so the other person can already write, and keeps
    /// `activity` current. Fails quietly; opening a chat shows what's wrong.
    func prepare(_ matches: [Match]) async
    /// Who hasn't opened their chats yet, and which chats have something new.
    var activity: ChatActivity { get }
    /// The open chat's newest message from the match was on screen. Only this phone keeps track.
    func markSeen(_ match: Match, at date: Date) async

    // MARK: Emoji verification (see Verification.swift)
    var verification: VerificationCenter { get }
    func isVerified(_ match: Match) async -> Bool
    func startVerification(with match: Match) async
    func acceptVerification() async
    /// The user's answer to "do these emoji match?".
    func answerEmoji(match: Bool) async
    func cancelVerification() async

    // MARK: Chat backup (see Backup.swift)
    var backup: BackupCenter { get }
    func recoveryKey() async -> String?
    /// The offer to save a new recovery key was answered.
    func recoveryKeySaveHandled()
    /// Not now: asks again the next time the app is opened.
    func recoveryKeyLater()
    /// Unlocks the backup on this phone: old chats become readable and this phone is trusted again.
    func restoreBackup(_ recoveryKey: String) async throws
    /// No recovery key: start over with a new security key and a new backup. Old chats stay unreadable.
    func startFresh() async throws
}

extension ChatService {
    /// Close a finished, cancelled or failed verification card.
    func dismissVerification() { verification.set(.idle) }

    func recoveryKeySaveHandled() { backup.offerToSave(nil) }
    func recoveryKeyLater() { backup.offerToSave(nil) }
    func prepare(_ matches: [Match]) async {}
    func markSeen(_ match: Match, at date: Date) async {}
}

/// Observable holder for what's going on in chats that aren't open. All by match id.
@Observable
final class ChatActivity {
    /// Their phone has no chat yet: nothing can be sent to them (see `ChatService.matchHasChat`).
    private(set) var waiting: Set<String> = []
    /// A message that hasn't been seen on this phone.
    private(set) var unread: Set<String> = []
    /// Open chats that have earlier messages than the ones shown so far.
    private(set) var earlier: Set<String> = []
    /// Text typed but not sent. Only in memory, until signing out. Only use it on the main thread.
    @ObservationIgnored var drafts: [String: String] = [:]
    /// The `mark` of the message being answered in each chat, by match id. Kept and forgotten like `drafts`.
    @ObservationIgnored var replies: [String: String] = [:]
    /// Messages that couldn't be sent, by match id, until their chat takes them back into its text box. Forgotten like `drafts`.
    var unsent: [String: UnsentMessage] = [:]

    /// From any thread, in the order they were called.
    func set(waiting: Set<String>, unread: Set<String>) {
        DispatchQueue.main.async {
            if self.waiting != waiting { self.waiting = waiting }
            if self.unread != unread { self.unread = unread }
        }
    }

    func set(earlier: Bool, for matchId: String) {
        DispatchQueue.main.async {
            if self.earlier.contains(matchId) == earlier { return }
            if earlier { self.earlier.insert(matchId) } else { self.earlier.remove(matchId) }
        }
    }

    func forgetDrafts() { DispatchQueue.main.async { self.drafts = [:]; self.replies = [:]; self.unsent = [:] } }
}

/// A message that couldn't be sent: its text, the mark of what it answered, and what to tell the person.
struct UnsentMessage: Equatable {
    var text: String
    var answered: String?
    var why: String
}

enum ChatSetupError: FriendlyError {
    /// Chats are set up on another phone; the user must choose to move them here.
    case onAnotherPhone
    /// Moving chats needs a recent sign-in.
    case freshSignInRequired
    /// The API asked us to slow down.
    case rateLimited
    case couldNotSecureAccount(Int)
    /// The chat server the API pointed at isn't Vindhu's own.
    case wrongServer
    /// Chat isn't set up on this phone yet, and the caller doesn't set it up (opening a chat does, and `prepare`).
    case notSetUp

    var errorDescription: String? {
        switch self {
        case .onAnotherPhone: "Your chats are set up on another phone."
        case .freshSignInRequired: "Sign in again with your email, then try again."
        case .rateLimited: "Too many tries. Please wait a few minutes and try again."
        case .couldNotSecureAccount: "Couldn't set up chat on this phone. Try again."
        case .wrongServer: "Couldn't connect to Vindhu's chat server safely."
        case .notSetUp: "Chat isn't set up on this phone yet."
        }
    }
}

/// Observable holder so the chat screen can follow security key changes.
@Observable
final class KeyChangeCenter {
    private(set) var matchIds: Set<String> = []

    /// Updates from any thread (SDK callbacks run off the main thread).
    func set(_ ids: Set<String>) {
        if Thread.isMainThread { matchIds = ids } else { DispatchQueue.main.async { self.matchIds = ids } }
    }
}

enum ChatRoomError: FriendlyError {
    /// They unmatched or blocked, and the server removed the room.
    case ended
    /// Their security key changed and the user hasn't checked with them yet.
    case keyChanged
    /// The room isn't a private, encrypted chat between just the two of you, so it isn't used.
    case untrusted
    /// The room didn't show up in time.
    case notReady

    var errorDescription: String? {
        switch self {
        case .ended: "This chat has ended."
        case .untrusted: "Something is wrong with this chat, so Vindhu won't use it. Please report it."
        case .notReady: "This chat isn't ready yet. Try again in a moment."
        case .keyChanged: "Their security key changed. Check with them, then tap \"I checked\"."
        }
    }
}

final class DemoChatService: ChatService {
    let activity = ChatActivity()
    private var conversations = DemoData.conversations.mapValues { list in
        list.map { m in
            var m = m
            m.eventId = m.id
            return m
        }
    }
    private var continuations: [String: AsyncThrowingStream<[ChatMessage], Error>.Continuation] = [:]

    func messages(for match: Match) -> AsyncThrowingStream<[ChatMessage], Error> {
        AsyncThrowingStream { c in
            continuations[match.id] = c
            c.yield(conversations[match.id] ?? [])
        }
    }

    func loadEarlier(_ match: Match) async throws {}

    func send(_ text: String, to match: Match, replyTo: String?) async throws {
        let id = UUID().uuidString
        let msg = ChatMessage(id: id, body: text, isOwn: true, timestamp: .now, eventId: id, replyTo: replyTo)
        conversations[match.id, default: []].append(msg)
        continuations[match.id]?.yield(conversations[match.id] ?? [])
    }

    private var demoPhotos: [String: Data] = [:]

    /// The sample chats' photos: a plain sunset, drawn here so the app needs no picture for it.
    private func samplePhoto(_ photo: ChatPhoto) -> Data? {
        let size = CGSize(width: photo.width, height: photo.height)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(size: size, format: format).image { ctx in
            let horizon = size.height * 0.6
            UIColor(red: 0.95, green: 0.65, blue: 0.35, alpha: 1).setFill()
            ctx.fill(CGRect(x: 0, y: 0, width: size.width, height: horizon))
            UIColor(red: 0.12, green: 0.44, blue: 0.55, alpha: 1).setFill()
            ctx.fill(CGRect(x: 0, y: horizon, width: size.width, height: size.height - horizon))
        }
        return image.jpegData(compressionQuality: 0.85)
    }

    func sendPhoto(_ photo: PreparedPhoto, to match: Match) async throws {
        let key = "demo-\(UUID().uuidString)"
        demoPhotos[key] = photo.jpeg
        demoPhotos["\(key)-thumb"] = photo.thumb
        let msg = ChatMessage(
            id: key, body: "Photo", isOwn: true, timestamp: .now, pending: true,
            photo: ChatPhoto(source: key, thumbnail: "\(key)-thumb", width: photo.width, height: photo.height)
        )
        conversations[match.id, default: []].append(msg)
        continuations[match.id]?.yield(conversations[match.id] ?? [])
        try? await Task.sleep(for: .milliseconds(700))
        if let i = conversations[match.id]?.firstIndex(where: { $0.id == key }) {
            conversations[match.id]?[i].pending = false
            conversations[match.id]?[i].eventId = key
            continuations[match.id]?.yield(conversations[match.id] ?? [])
        }
    }

    func photoData(_ photo: ChatPhoto, thumbnail: Bool) async throws -> Data {
        if let data = demoPhotos[thumbnail ? photo.thumbnail ?? photo.source : photo.source] { return data }
        guard photo.source.hasPrefix("demo-"), let data = samplePhoto(photo) else { throw PhotoError.unreadable }
        return data
    }

    func retrySend(_ messageId: String, in match: Match) async throws {
        guard let i = conversations[match.id]?.firstIndex(where: { $0.id == messageId }) else { return }
        conversations[match.id]?[i].failed = false
        continuations[match.id]?.yield(conversations[match.id] ?? [])
    }

    func unsend(_ messageId: String, in match: Match) async throws {
        guard let i = conversations[match.id]?.firstIndex(where: { $0.id == messageId }), let m = conversations[match.id]?[i] else { return }
        conversations[match.id]?[i] = .removed(id: m.id, isOwn: m.isOwn, timestamp: m.timestamp, eventId: m.eventId)
        continuations[match.id]?.yield(conversations[match.id] ?? [])
    }

    func trustNewIdentity(of match: Match) async throws {}
    let keyChanges = KeyChangeCenter()
    func moveChatsToThisPhone() async throws {}
    func signOut() async {}
    func matchHasChat(_ match: Match) async -> Bool? { true }

    // Demo verification plays the whole flow locally so it can be shown and screenshotted.
    let verification = VerificationCenter()
    private var verifiedIds: Set<String> = []
    private var current: Match?

    func isVerified(_ match: Match) async -> Bool { verifiedIds.contains(match.id) }

    func startVerification(with match: Match) async {
        current = match
        let name = match.profile.displayName
        verification.set(.requesting(name: name))
        try? await Task.sleep(for: .milliseconds(1200))
        verification.set(.starting(name: name))
        try? await Task.sleep(for: .milliseconds(600))
        verification.set(.compare(name: name, emoji: demoVerificationEmoji))
    }

    func acceptVerification() async {}

    func answerEmoji(match: Bool) async {
        guard let m = current else { return }
        let name = m.profile.displayName
        guard match else {
            verification.set(.cancelled(name: name, mismatch: true))
            return
        }
        verification.set(.waitingForThem(name: name))
        try? await Task.sleep(for: .milliseconds(900))
        verifiedIds.insert(m.id)
        verification.set(.verified(name: name))
    }

    func cancelVerification() async { verification.set(.idle) }

    let backup = BackupCenter(status: .on)
    func recoveryKey() async -> String? { demoRecoveryKey }
    func restoreBackup(_ recoveryKey: String) async throws {}
    func startFresh() async throws {}
}

final class MatrixChatService: ChatService, @unchecked Sendable {
    private let api: APIClient
    private var client: Client?
    private var syncService: SyncService?
    // Per-match state below is written from several tasks: only touch it inside `clientLock`.
    private var timelines: [String: Timeline] = [:]
    /// The page of an old chat that's being loaded.
    private var paging: Task<Void, Never>?
    private var listenerHandles: [String: TaskHandle] = [:]
    private var roomInfoHandles: [String: TaskHandle] = [:]
    /// See `keyChanges`; mirrored there for the UI.
    private var keyChangedIds: Set<String> = []
    let keyChanges = KeyChangeCenter()
    /// Open chats whose match's security key has been checked. Nothing is sent before that.
    private var identityChecked: Set<String> = []
    /// Matches whose key isn't the one this phone remembers (see `ChatPins`): the SDK doesn't know that, so it
    /// can't take the warning back.
    private var otherKeys: Set<String> = []
    /// Chats opened since the app started, by match id. They stay watched after they're closed, since
    /// messages may still be waiting to go out. Sending is off in every room until its members and the
    /// match's security key were checked, and goes off again when someone else turns up, the key changes
    /// or the connection drops (see `caughtUp`).
    private var watched: [String: (match: Match, room: Room)] = [:]
    private var watchHandles: [TaskHandle] = []
    private var keyTasks: [Task<Void, Never>] = []
    /// Per open chat: knows which failed or held messages can be retried.
    private var collectors: [String: TimelineCollector] = [:]
    /// "Start over" while it runs. Only touch it inside `clientLock`.
    private var freshTask: Task<Void, Error>?
    /// This phone is known to be signed by its own account (see `signThisPhone`).
    private var phoneSigned = false
    /// Rooms created and recorded this session, by match id: the caller's `Match` may still say nil.
    private var roomIds: [String: String] = [:]
    /// Set when the API session expired: sync stops, but the chat account stays on this phone.
    private var paused = false

    // MARK: Asking the API for chat credentials
    // Every request counts against a small hourly limit, so a phone whose chats live on another
    // phone remembers that and asks nothing more until the user taps "Move here".
    private var chatsElsewhere = false
    /// The server ended the chat session saved here: the chats were moved to another phone. Nothing comes in or
    /// goes out with it, so opening a chat asks to move them back. Only touch it inside `clientLock`.
    private var sessionEnded = false
    /// Open chats, to ask that there too. Only touch it inside `clientLock`.
    private var openChats: [UUID: AsyncThrowingStream<[ChatMessage], Error>.Continuation] = [:]
    /// Keeps `SessionEndWatcher` listening.
    private var sessionEndHandle: TaskHandle?
    private var rateLimitedUntil = Date.distantPast
    /// The signed-in account's chat ID, known even if chat was never opened on this phone.
    private(set) var signedInMatrixUser: String?
    /// A client being set up; other callers wait for it instead of asking the API again.
    private var clientTask: Task<Client, Error>?
    /// Serialises `getClient`. A cold chat screen calls several chat methods at once (its `.task`
    /// blocks: messages, isVerified, matchHasChat, startVerification…), and those run off the main
    /// actor, so without this each could pass the `client`/`clientTask` nil checks together and build
    /// its own `Client` + `SyncService`. The extra clients share this phone's one device and each keep
    /// their own sync running, so they split the to-device inbox between them: room keys and
    /// verification events get consumed by a client that isn't the one on screen, and chats sit on
    /// "Waiting for this message's key…". It also multiplies every request (tripping rate limits).
    /// Scoped locking only, never held across an `await`.
    private let clientLock = OSAllocatedUnfairLock()

    // MARK: Keeping sync alive
    private var syncStateHandle: TaskHandle?
    private var roomListHandle: TaskHandle?
    /// Sync has answered since the connection was last lost, so the member lists on this phone are
    /// current. Until then someone could have been added without this phone knowing, and a waiting
    /// message could go out just as it finds out. Only touch it inside `clientLock`.
    private var caughtUp = false
    /// Goes up each time the connection is lost or sync catches up: a check from before that no longer
    /// counts. Only touch it inside `clientLock`.
    private var syncEpoch = 0
    /// How often someone else was seen in a match's chat. A check from before the last time no longer
    /// counts. Only touch it inside `clientLock`.
    private var strangersSeen: [String: Int] = [:]
    /// See `ChatPins`. Loaded when first needed. Only touch it inside `clientLock`.
    private var pins: ChatPins?
    private var sendQueueHandle: TaskHandle?
    private var restartTask: Task<Void, Never>?
    /// Only touch it inside `clientLock`.
    private var resumeTask: Task<Void, Never>?
    /// Only touch it inside `clientLock`.
    private var backupTask: Task<Void, Never>?
    private var restartPending = false
    private var restartDelay: Double = 2

    // MARK: Between opening chats (see `prepare`). Only touch these inside `clientLock`.
    let activity = ChatActivity()
    private var preparing = false
    private var waitingIds: Set<String> = []
    private var unreadIds: Set<String> = []
    /// Matches known to have chat: that doesn't change back, so it's asked once.
    private var haveChat: Set<String> = []
    private var messageWatches: [String: TaskHandle] = [:]
    /// When the newest message seen in each chat was sent. Loaded when first needed.
    private var seen: [String: Double]?
    private static let seenName = "chat_seen"
    /// Set until the API has confirmed that this phone finished setting up chat.
    private static let claimPendingName = "matrix_claim_pending"
    /// In the seen times: everything sent before this counts as seen, in every chat.
    private static let allChats = "*"
    /// No new setup in the background before this: the user's own tap must still get through the hourly limit.
    private var nextSetupAt = Date.distantPast

    // MARK: Emoji verification state
    let verification = VerificationCenter()
    private var verifier: SessionVerificationController?
    private lazy var verificationDelegate = VerificationDelegate(owner: self)
    fileprivate var verifyingName = ""
    fileprivate var weStarted = false
    fileprivate var saidMismatch = false
    /// Only used on the main actor.
    private var requestLimit = VerificationRequestLimit()

    // MARK: Chat backup state
    let backup = BackupCenter()
    static let recoveryKeyName = "matrix_recovery_key"
    /// The chat account the recovery key belongs to (missing for keys saved before this was recorded).
    static let recoveryKeyOwnerName = "matrix_recovery_key_owner"

    /// Set while the user still has to be asked to save the key, also after the app was closed in between.
    private static let recoveryKeyUnsavedName = "matrix_recovery_key_unsaved"
    /// The chat account whose recovery key opens nothing of use: the security keys aren't in its backup, or
    /// it's about to be replaced. Stays until a good key is saved, also when the app is closed half way.
    private static let recoveryKeyUselessName = "matrix_recovery_key_useless"

    private static func keyIsUseless(for owner: String?) -> Bool {
        guard let useless = Keychain.get(recoveryKeyUselessName) else { return false }
        return useless == owner
    }

    /// `useless`: see `recoveryKeyUselessName`. Written first and removed last, so a key that's no good is
    /// never here without it.
    private static func saveRecoveryKey(_ key: String?, owner: String?, unsaved: Bool = false, useless: Bool = false) {
        if key != nil, useless { Keychain.set(recoveryKeyUselessName, owner) }
        defer { if key != nil, !useless { Keychain.set(recoveryKeyUselessName, nil) } }
        Keychain.set(recoveryKeyName, key)
        Keychain.set(recoveryKeyOwnerName, key == nil ? nil : owner)
        Keychain.set(recoveryKeyUnsavedName, key != nil && unsaved ? "yes" : nil)
    }

    /// "Later" holds until the app is started again, or for a day when it stays open. Only touch it inside `clientLock`.
    private var keyLaterUntil: Date?

    func recoveryKeySaveHandled() {
        Keychain.set(Self.recoveryKeyUnsavedName, nil)
        backup.offerToSave(nil)
    }

    func recoveryKeyLater() {
        clientLock.withLockUnchecked { keyLaterUntil = Date().addingTimeInterval(24 * 60 * 60) }
        backup.offerToSave(nil)
    }

    func recoveryKey() async -> String? {
        // Without a running backup, only a key known to be this account's (see `forgetOtherAccount`).
        guard backup.status == .on || Keychain.get(Self.recoveryKeyOwnerName) != nil else { return nil }
        guard !Self.keyIsUseless(for: Self.savedSession()?.userId ?? Keychain.get(Self.recoveryKeyOwnerName)) else { return nil }
        return Keychain.get(Self.recoveryKeyName)
    }

    /// iOS keeps an app's Keychain items when the app is deleted. Whoever installs it again must sign
    /// in with a code first, so the old sign-in goes, and so does the chat session, whose store is
    /// gone. The recovery key stays for its own account (`forgetOtherAccount` removes it for others).
    static func clearAfterReinstall() {
        guard !UserDefaults.standard.bool(forKey: "installed") else { return }
        UserDefaults.standard.set(true, forKey: "installed")
        // Updated from a version that didn't leave this mark: its chat store or settings are still here.
        let settings = ["theme", "discover.minAge", "discover.maxAge", "discover.atoll"]
        guard !FileManager.default.fileExists(atPath: dataDir.path),
              !settings.contains(where: { UserDefaults.standard.object(forKey: $0) != nil }) else { return }
        if let key = Keychain.get(recoveryKeyName), Keychain.get(recoveryKeyOwnerName) == nil, let user = savedSession()?.userId {
            saveRecoveryKey(key, owner: user, useless: keyIsUseless(for: user))
        }
        for item in ["api_token", "matrix_session", "matrix_device_password", "matrix_store_passphrase",
                     claimPendingName, seenName] { Keychain.set(item, nil) }
    }

    init(api: APIClient) {
        self.api = api
        // When the connection comes back, restart sync (it may have given up) and resend queued messages.
        NetworkMonitor.shared.onChange { [weak self] online in
            guard let self else { return }
            self.lostTouch()
            guard online else { return }
            self.restartDelay = 1
            self.scheduleSyncRestart()
        }
    }

    private func watchSync(client c: Client, sync: SyncService) {
        syncStateHandle?.cancel()
        syncStateHandle = sync.state(listener: SyncStateWatcher { [weak self] state in
            DispatchQueue.main.async {
                guard let self else { return }
                switch state {
                case .running: self.restartDelay = 2
                case .error, .offline: self.scheduleSyncRestart()
                default: break
                }
            }
        })
        roomListHandle?.cancel()
        roomListHandle = sync.roomListService().state(listener: RoomListStateWatcher { [weak self] state in
            guard let self else { return }
            switch state {
            // Each of these is set once an answer from the server has been taken in.
            case .settingUp, .recovering, .running:
                self.clientLock.withLockUnchecked {
                    // While signed out, a last answer still coming in changes nothing.
                    guard !self.caughtUp, !self.paused else { return }
                    self.caughtUp = true
                    self.syncEpoch += 1
                    self.resumeTask?.cancel()
                    self.resumeTask = Task { [weak self] in await self?.resumeSending() }
                }
            default:
                self.lostTouch()
            }
        })
        // A send that fails (e.g. offline) pauses that room's queue; it's switched back on with the sync restart.
        sendQueueHandle?.cancel()
        sendQueueHandle = c.subscribeToSendQueueStatus(listener: SendQueueWatcher { [weak self] in
            DispatchQueue.main.async { self?.scheduleSyncRestart() }
        })
    }

    /// Nothing more goes out until sync has answered again. New messages wait on this phone.
    private func lostTouch() {
        let rooms = clientLock.withLockUnchecked { () -> [Room] in
            caughtUp = false
            syncEpoch += 1
            resumeTask?.cancel()
            resumeTask = nil
            return watched.values.map(\.room)
        }
        rooms.forEach { stopSending(in: $0) }
    }

    /// Restarts sync once the phone is online, backing off while it keeps failing. Call on the main thread.
    private func scheduleSyncRestart() {
        guard !restartPending else { return }
        restartPending = true
        restartTask = Task { @MainActor [weak self] in
            await NetworkMonitor.shared.waitUntilOnline()
            guard let self else { return }
            try? await Task.sleep(for: .seconds(self.restartDelay))
            self.restartDelay = min(self.restartDelay * 2, 60)
            self.restartPending = false
            guard !Task.isCancelled, let sync = self.clientLock.withLockUnchecked({ self.paused ? nil : self.syncService }) else { return }
            self.lostTouch()
            await sync.stop()
            // Cancelled: this chat account was just removed from the phone.
            guard !Task.isCancelled else { return }
            await self.startSync(sync)
        }
    }

    /// Starts sync, unless the user signs out meanwhile (see `pause`): then it's stopped again.
    private func startSync(_ sync: SyncService) async {
        func signedOut() -> Bool { clientLock.withLockUnchecked { paused } }
        while !signedOut() {
            await sync.start()
            guard signedOut() else { return }
            lostTouch()
            await sync.stop()
        }
    }

    /// Switches sending back on in the chats opened since the app started, each after the usual checks.
    private func resumeSending() async {
        for _ in 0..<3 {
            var again = false
            for chat in clientLock.withLockUnchecked({ Array(watched.values) }) {
                do {
                    let since = checkMark(chat.match)
                    try await checkRoom(chat.room, match: chat.match)
                    guard !Task.isCancelled else { return }
                    allowSending(in: chat.room, match: chat.match, since: since)
                } catch ChatRoomError.untrusted, ChatRoomError.ended {
                    // Stays off.
                } catch {
                    // May just be the connection.
                    again = true
                }
            }
            guard again else { return }
            do { try await Task.sleep(for: .seconds(5)) } catch { return }
        }
    }

    private struct CheckMark: Equatable {
        let sync: Int
        let strangers: Int
    }

    /// Taken before a `checkRoom`, so `allowSending` can tell whether anything happened since.
    private func checkMark(_ match: Match) -> CheckMark {
        clientLock.withLockUnchecked { CheckMark(sync: syncEpoch, strangers: strangersSeen[match.id] ?? 0) }
    }

    /// Someone else is in the chat: sending goes off, and checks still under way can't switch it back on.
    private func strangerSeen(in room: Room, match: Match) {
        clientLock.withLockUnchecked { strangersSeen[match.id, default: 0] += 1 }
        stopSending(in: room)
    }

    /// Call only after `checkRoom`, with the `checkMark` from before it. Does nothing until sync has
    /// caught up (`resumeSending` follows then) and the match's key was checked, or while a new key
    /// isn't accepted.
    private func allowSending(in room: Room, match: Match, since: CheckMark) {
        func fine() -> Bool {
            guard checkMark(match) == since else { return false }
            return clientLock.withLockUnchecked {
                caughtUp && identityChecked.contains(match.id) && !keyChangedIds.contains(match.id)
            }
        }
        guard fine() else { return }
        room.enableSendQueue(enable: true)
        // Something changed just now, after it was already switched off for that: off again.
        if !fine() { stopSending(in: room) }
    }

    /// Messages still waiting to go out stay on this phone.
    private func stopSending(in room: Room) {
        room.enableSendQueue(enable: false)
    }

    private func chatPins(of me: String) -> ChatPins {
        clientLock.withLockUnchecked {
            if let pins, pins.owner == me { return pins }
            var loaded = ChatPins(owner: me)
            if let saved = ChatPins.saved(), saved.owner == me { loaded = saved }
            pins = loaded
            return loaded
        }
    }

    private func rememberChat(_ match: Match, roomId: String, me: String) {
        guard chatPins(of: me).chats[match.id] == nil else { return }
        clientLock.withLockUnchecked {
            guard var all = pins, all.owner == me else { return }
            all.remember(match, roomId: roomId)
            pins = all
            ChatPins.save(all)
        }
    }

    private func rememberKey(_ match: Match, key: String, me: String) {
        guard chatPins(of: me).chats[match.id]?.key != key else { return }
        clientLock.withLockUnchecked {
            guard var all = pins, all.owner == me else { return }
            all.rememberKey(match, key: key)
            pins = all
            ChatPins.save(all)
        }
    }

    /// Compares the match's security key with the one this phone remembers. The SDK does that too, but it
    /// starts anew when chats are moved here: a key swapped at that moment would pass as the first one.
    /// False when there's no answer yet; nothing is sent then.
    private func compareKey(_ match: Match) async -> Bool {
        guard let c = clientLock.withLockUnchecked({ client }), let me = try? c.userId() else { return false }
        let known = chatPins(of: me).chats[match.id]?.key
        guard let identity = try? await c.encryption().userIdentity(userId: match.matrixUserId, fallbackToServer: known != nil),
              let key = identity.masterKey() else { return known == nil }
        // Signing out meanwhile: what's noted here must not outlive it.
        guard !Task.isCancelled else { return false }
        if key == known { return true }
        if identity.isVerified() {
            // Checked with the emoji: that's better than any memory.
            clientLock.withLockUnchecked { _ = otherKeys.remove(match.id) }
            rememberKey(match, key: key, me: me)
        } else if known != nil {
            let room = clientLock.withLockUnchecked { () -> Room? in
                otherKeys.insert(match.id)
                return watched[match.id]?.room
            }
            markKeyChanged(match.id, true)
            if let room { stopSending(in: room) }
        } else if !clientLock.withLockUnchecked({ keyChangedIds.contains(match.id) }) {
            // The first one. Not while the SDK says it changed: that one isn't accepted yet.
            rememberKey(match, key: key, me: me)
        }
        return true
    }

    /// Their key changed and isn't accepted yet. With none remembered, it would pass as the first one after a move.
    private func noteKeyChange(_ match: Match) {
        guard let me = try? clientLock.withLockUnchecked({ client })?.userId(), chatPins(of: me).chats[match.id]?.key == nil else { return }
        rememberKey(match, key: ChatPins.unacceptedKey, me: me)
    }

    /// For a chat from before keys were remembered that hasn't been opened since: remembers its key now, not only
    /// when it's opened.
    private func learnKey(_ c: Client, match: Match) async throws {
        guard clientLock.withLockUnchecked({ haveChat.contains(match.id) && watched[match.id] == nil }) else { return }
        let all = chatPins(of: try c.userId())
        guard let pin = all.chats[match.id], pin.key == nil, all.allow(match, roomId: pin.roomId),
              let room = try c.getRoom(roomId: pin.roomId) else { return }
        let userId = match.matrixUserId
        let changed = OSAllocatedUnfairLock(initialState: false)
        // As in `watchKey`: a key that isn't accepted is reported right after subscribing.
        let handle = try await room.subscribeToIdentityStatusChanges(listener: IdentityWatcher { changes in
            guard let change = changes.last(where: { $0.userId == userId }) else { return }
            let bad = change.changedTo == .pinViolation || change.changedTo == .verificationViolation
            changed.withLock { $0 = bad }
        })
        defer { handle.cancel() }
        try await Task.sleep(for: .milliseconds(500))
        guard clientLock.withLockUnchecked({ client === c }) else { return }
        if changed.withLock({ $0 }) { noteKeyChange(match) } else { _ = await compareKey(match) }
    }

    /// Starts watching an open chat's members and security key, once (see `watched`).
    private func watch(_ room: Room, match: Match) {
        let isNew = clientLock.withLockUnchecked { () -> Bool in
            guard watched[match.id] == nil else { return false }
            watched[match.id] = (match, room)
            return true
        }
        guard isNew else { return }
        let info = room.subscribeToRoomInfoUpdates(listener: RoomInfoWatcher { [weak self] info in
            // The counts are the server's word; the member list is what messages are encrypted for.
            if info.joinedMembersCount + info.invitedMembersCount > 2 {
                self?.strangerSeen(in: room, match: match)
            } else {
                Task { [weak self] in
                    guard let self, await self.hasStranger(room, match: match) else { return }
                    self.strangerSeen(in: room, match: match)
                }
            }
        })
        let key = Task { [weak self] in
            guard let self else { return }
            await self.watchKey(room, match: match)
        }
        clientLock.withLockUnchecked {
            watchHandles.append(info)
            keyTasks.append(key)
        }
    }

    /// The SDK pins the match's first security key. A different one later (a new phone without the
    /// recovery key, or someone else's) is a pin violation: the composer holds until the user checks
    /// with them. If the key is already a different one, the first update says so right after
    /// subscribing (there's no update when all is well), and only then may anything be sent. Tried
    /// again if it can't start (it may need the member list, so a connection).
    private func watchKey(_ room: Room, match: Match) async {
        let userId = match.matrixUserId
        let listener = IdentityWatcher { [weak self] changes in
            guard let self, let change = changes.last(where: { $0.userId == userId }) else { return }
            let changed = change.changedTo == .pinViolation || change.changedTo == .verificationViolation
            // Checked with the emoji just now: this key is the one to remember.
            if change.changedTo == .verified {
                self.clientLock.withLockUnchecked { _ = self.otherKeys.remove(match.id) }
                Task { _ = await self.compareKey(match) }
            }
            // Noted first, so sending can't be switched back on in between.
            let other = self.clientLock.withLockUnchecked { self.otherKeys.contains(match.id) }
            self.markKeyChanged(match.id, changed || other)
            if changed { self.noteKeyChange(match) }
            if changed { self.stopSending(in: room) }
        }
        do {
            while true {
                if let handle = try? await room.subscribeToIdentityStatusChanges(listener: listener) {
                    guard !Task.isCancelled else {
                        handle.cancel()
                        return
                    }
                    clientLock.withLockUnchecked { watchHandles.append(handle) }
                    break
                }
                try await Task.sleep(for: .seconds(5))
            }
            try await Task.sleep(for: .milliseconds(500))
            while !(await compareKey(match)) { try await Task.sleep(for: .seconds(5)) }
            clientLock.withLockUnchecked { _ = identityChecked.insert(match.id) }
            // Messages left from before the app was last closed go out now, if the chat is still fine.
            let since = checkMark(match)
            try await checkRoom(room, match: match, fromServer: false)
            allowSending(in: room, match: match, since: since)
        } catch {
            // Cancelled, or the chat isn't fine: sending stays off.
        }
    }

    private func getVerifier(provision: Bool = true) async throws -> SessionVerificationController {
        if let verifier { return verifier }
        let v = try await getClient(provision: provision).getSessionVerificationController()
        v.setDelegate(delegate: verificationDelegate)
        verifier = v
        return v
    }

    fileprivate func startSasIfWeAsked() {
        guard weStarted else { return }
        Task {
            do { try await getVerifier().startSasVerification() } catch { verification.set(.failed(name: verifyingName)) }
        }
    }

    // Neither check sets chat up: without a chat account on this phone they answer from what's known.
    func isVerified(_ match: Match) async -> Bool {
        guard let c = try? await getClient(provision: false),
              let me = try? c.userId(), chatPins(of: me).allow(match, roomId: nil),
              let identity = try? await c.encryption().userIdentity(userId: match.matrixUserId, fallbackToServer: true)
        else { return false }
        return identity.isVerified()
    }

    /// A cross-signing identity is created the first time someone opens chat.
    func matchHasChat(_ match: Match) async -> Bool? {
        guard let c = try? await getClient(provision: false) else { return nil }
        guard let identity = try? await c.encryption().userIdentity(userId: match.matrixUserId, fallbackToServer: true) != nil else { return nil }
        updateActivity {
            // Not if this chat account was removed from the phone meanwhile.
            if client === c { theyHaveChat(match, identity) }
        }
        return identity
    }

    /// Call inside `updateActivity`.
    private func theyHaveChat(_ match: Match, _ has: Bool) {
        if has {
            haveChat.insert(match.id)
            waitingIds.remove(match.id)
        } else {
            waitingIds.insert(match.id)
        }
    }

    // MARK: Between opening chats

    /// Changes what's known about the chats, and shows it.
    private func updateActivity(_ change: () -> Void) {
        clientLock.withLockUnchecked {
            change()
            activity.set(waiting: waitingIds, unread: unreadIds)
        }
    }

    func prepare(_ matches: [Match]) async {
        func mayStart() -> Bool {
            clientLock.withLockUnchecked {
                guard !preparing else { return false }
                preparing = true
                return true
            }
        }
        // One at a time: the run before may still be finishing.
        while !mayStart() {
            do { try await Task.sleep(for: .milliseconds(500)) } catch { return }
        }
        defer { clientLock.withLockUnchecked { preparing = false } }

        let ids = Set(matches.map(\.id))
        var ended: [TaskHandle] = []
        updateActivity {
            waitingIds.formIntersection(ids)
            unreadIds.formIntersection(ids)
            for id in messageWatches.keys where !ids.contains(id) {
                if let handle = messageWatches[id] { ended.append(handle) }
            }
            messageWatches = messageWatches.filter { ids.contains($0.key) }
        }
        ended.forEach { $0.cancel() }
        guard !matches.isEmpty, let c = await clientInBackground() else { return }
        await finishClaim()
        if clientLock.withLockUnchecked({ keyLaterUntil.map { $0 <= Date() } ?? false }),
           backup.status == .on, backup.keyToSave == nil, Keychain.get(Self.recoveryKeyUnsavedName) != nil {
            backup.offerToSave(Keychain.get(Self.recoveryKeyName))
        }
        for match in matches {
            guard !Task.isCancelled else { return }
            if !clientLock.withLockUnchecked({ haveChat.contains(match.id) }) { _ = await matchHasChat(match) }
            // A failure is tried again in a minute; opening the chat shows what's wrong.
            try? await watchForMessages(c, match: match)
            try? await learnKey(c, match: match)
        }
    }

    /// The chat client, set up first if this account has never used chat. Nil if that's not possible now.
    private func clientInBackground() async -> Client? {
        if let c = try? await getClient(provision: false) { return c }
        let mayTry = clientLock.withLockUnchecked {
            // With a saved session chat is set up already, it just couldn't be opened now.
            Self.savedSession() == nil && !chatsElsewhere && Date() >= nextSetupAt
        }
        guard mayTry, NetworkMonitor.shared.isOnline else { return nil }
        do {
            return try await getClient()
        } catch {
            clientLock.withLockUnchecked { nextSetupAt = Date().addingTimeInterval(5 * 60) }
            return nil
        }
    }

    /// Joins the match's chat if they started one (after the same checks as opening it) and looks out for new messages.
    private func watchForMessages(_ c: Client, match: Match) async throws {
        let (known, isWatched) = clientLock.withLockUnchecked { (roomIds[match.id], messageWatches[match.id] != nil) }
        guard !isWatched else { return }
        // Never creates a chat: only one that's known already.
        let pinned = chatPins(of: try c.userId()).chats[match.id]?.roomId
        guard let roomId = match.roomId ?? known ?? pinned, chatPins(of: try c.userId()).allow(match, roomId: roomId),
              var room = try c.getRoom(roomId: roomId) else { return }
        if room.membership() == .invited {
            var invited = match
            invited.roomId = roomId
            room = try await self.room(for: invited)
        }
        guard room.membership() == .joined else { return }
        let chat = room
        let handle = chat.subscribeToRoomInfoUpdates(listener: RoomInfoWatcher { [weak self] _ in
            Task { [weak self] in await self?.checkUnread(chat, match: match) }
        })
        let kept = clientLock.withLockUnchecked { () -> Bool in
            // Not if this chat account was removed from the phone just now.
            guard client === c, messageWatches[match.id] == nil else { return false }
            messageWatches[match.id] = handle
            return true
        }
        guard kept else { return handle.cancel() }
        await checkUnread(chat, match: match)
        // A chat joined just now starts with my own joining, after what they already wrote: look further back.
        switch await chat.latestEvent() {
        case .local:
            return
        case .remote(_, _, _, _, let content) where Self.isShownMessage(content):
            return
        default:
            Task { [weak self] in
                guard let self else { return }
                do {
                    guard let sent = try await self.theirNewestMessage(chat, match: match) else { return }
                    self.updateActivity {
                        if self.client === c { self.noteTheirMessage(match, sent: sent) }
                    }
                } catch {
                    // No connection, for example: the next round starts over with this chat.
                    self.clientLock.withLockUnchecked { self.client === c ? self.messageWatches.removeValue(forKey: match.id) : nil }?.cancel()
                }
            }
        }
    }

    /// When their newest message in the chat's recent history was sent (in milliseconds); nil if there is none.
    private func theirNewestMessage(_ room: Room, match: Match) async throws -> Double? {
        let (updates, feed) = AsyncStream.makeStream(of: [ChatMessage].self)
        let timeline = try await room.timeline()
        let handle = await timeline.addListener(listener: TimelineCollector(allowedSenders: [room.ownUserId(), match.matrixUserId], onStartedOver: {}) { feed.yield($0) })
        defer { handle.cancel() }
        _ = try await timeline.paginateBackwards(numEvents: 20)
        // What was loaded arrives in a moment, or there is nothing from them.
        let timeout = Task {
            try? await Task.sleep(for: .seconds(5))
            feed.finish()
        }
        defer { timeout.cancel() }
        for await messages in updates {
            if let last = messages.last(where: { !$0.isOwn }) { return last.timestamp.timeIntervalSince1970 * 1000 }
        }
        return nil
    }

    private func checkUnread(_ room: Room, match: Match) async {
        switch await room.latestEvent() {
        case .local:
            updateActivity { unreadIds.remove(match.id) }
        case .remote(let timestamp, let sender, let isOwn, _, let content):
            guard Self.isShownMessage(content) else { return }
            if isOwn {
                // My own newest message means I've read what came before it. My joining the chat doesn't.
                updateActivity { unreadIds.remove(match.id) }
            } else if sender == match.matrixUserId {
                updateActivity { noteTheirMessage(match, sent: Double(timestamp)) }
            }
        default:
            return
        }
    }

    /// A message the chat shows: not someone joining, or a request to check the chat's security.
    private static func isShownMessage(_ content: TimelineItemContent) -> Bool {
        guard case .msgLike(let message) = content else { return false }
        switch message.kind {
        case .message(let text):
            // The chat leaves some out (see `message(from:)`), so it couldn't take away the dot for one.
            return text.isEdited || !isLeftOut(text.msgType)
        case .unableToDecrypt:
            return true
        // Shown as removed; it can still be the news they hadn't seen.
        case .redacted:
            return true
        default:
            return false
        }
    }

    /// Their newest message: new unless it has been seen. Call inside `updateActivity`.
    private func noteTheirMessage(_ match: Match, sent: Double) {
        // They wrote, so they have chat, whatever the last check said.
        theyHaveChat(match, true)
        let times = seenTimes()
        if sent > max(times[match.id] ?? 0, times[Self.allChats] ?? 0) {
            unreadIds.insert(match.id)
        } else {
            unreadIds.remove(match.id)
        }
    }

    func markSeen(_ match: Match, at date: Date) async {
        // Also what the chat doesn't show (a message the server could have written), so the dot can't get stuck.
        var newest = date.timeIntervalSince1970 * 1000
        let roomId = clientLock.withLockUnchecked { roomIds[match.id] } ?? match.roomId
        if let roomId, let c = try? await getClient(provision: false), let room = try? c.getRoom(roomId: roomId),
           case .remote(let timestamp, _, _, _, _) = await room.latestEvent() {
            newest = max(newest, Double(timestamp))
        }
        updateActivity {
            var times = seenTimes()
            if newest > times[match.id] ?? 0 {
                times[match.id] = newest
                saveSeenTimes(times)
            }
            unreadIds.remove(match.id)
        }
    }

    /// Call inside `clientLock`.
    private func saveSeenTimes(_ times: [String: Double]) {
        seen = times
        Keychain.set(Self.seenName, (try? JSONEncoder().encode(times)).flatMap { String(data: $0, encoding: .utf8) })
    }

    /// The first time seen messages are noted on this phone. Chats from before that (an older version
    /// of the app, or moved from another phone) count as read up to now. Call inside `clientLock`.
    private func startSeenTimes(existingChats: Bool) {
        guard Keychain.get(Self.seenName) == nil else { return }
        var times = seenTimes()
        if existingChats { times[Self.allChats] = Date().timeIntervalSince1970 * 1000 }
        saveSeenTimes(times)
    }

    /// Call inside `clientLock`.
    private func seenTimes() -> [String: Double] {
        if let seen { return seen }
        let saved = Keychain.get(Self.seenName).flatMap { try? JSONDecoder().decode([String: Double].self, from: Data($0.utf8)) } ?? [:]
        seen = saved
        return saved
    }

    /// Chat accounts are all called "Vindhu member"; the match list has the real (or "Anonymous") name.
    /// Nil when the user isn't one of my matches (or the list couldn't be loaded).
    fileprivate func matchName(forMatrixUser userId: String) async -> String? {
        guard let me = ownUserId, let matches = try? await api.matches() else { return nil }
        let mine = chatPins(of: me)
        return matches.first { $0.matrixUserId == userId && mine.allow($0, roomId: nil) }?.profile.displayName
    }

    /// My own chat account, if chat is running.
    fileprivate var ownUserId: String? { try? client?.userId() }

    fileprivate func verificationRequested(by userId: String, flowId: String) async {
        // Counted before the lookup, so strangers can't make this phone ask the API over and over.
        guard await takeRequest(from: userId) else { return }
        // A request from my own account means a new sign-in wants this phone to vouch for it.
        // That's how someone who got into the email account would get the chat keys, so it
        // gets its own warning instead of looking like a match.
        let ownDevice = userId == ownUserId
        var name = "your other phone"
        if !ownDevice {
            // Only matches may ask. Anyone else (or a failed lookup) is ignored: the request isn't
            // acknowledged, so it never becomes the current verification.
            guard let theirs = await matchName(forMatrixUser: userId) else { return }
            name = theirs
        }
        await showRequest(from: userId, name: name, flowId: flowId, ownDevice: ownDevice)
    }

    /// A request never replaces one that's already on screen (the emoji would then show under the
    /// wrong name), and nobody can keep reopening the card over the whole app.
    @MainActor private func takeRequest(from userId: String) -> Bool {
        verification.state == .idle && requestLimit.take(userId)
    }

    @MainActor private func showRequest(from userId: String, name: String, flowId: String, ownDevice: Bool) {
        // Checked again: another one may have started during the lookup.
        guard verification.state == .idle else { return }
        weStarted = false
        saidMismatch = false
        verifyingName = name
        verification.set(.incoming(userId: userId, name: name, flowId: flowId, ownDevice: ownDevice))
    }

    @MainActor private func beginRequest(to name: String) {
        weStarted = true
        saidMismatch = false
        verifyingName = name
        verification.set(.requesting(name: name))
    }

    @MainActor private func closeVerification() {
        if case .incoming(let userId, _, _, _) = verification.state { requestLimit.declined(userId) }
        verification.set(.idle)
    }

    func startVerification(with match: Match) async {
        await beginRequest(to: match.profile.displayName)
        do {
            let me = try await getClient().userId()
            guard chatPins(of: me).allow(match, roomId: nil) else { throw ChatRoomError.untrusted }
            try await getVerifier().requestUserVerification(userId: match.matrixUserId)
        } catch {
            verification.set(.failed(name: verifyingName))
        }
    }

    func acceptVerification() async {
        guard case .incoming(let userId, let name, let flowId, false) = verification.state else { return }
        verification.set(.starting(name: name))
        do {
            let v = try await getVerifier()
            try await v.acknowledgeVerificationRequest(senderId: userId, flowId: flowId)
            try await v.acceptVerificationRequest()
        } catch {
            verification.set(.failed(name: name))
        }
    }

    func answerEmoji(match: Bool) async {
        do {
            if match {
                verification.set(.waitingForThem(name: verifyingName))
                try await getVerifier().approveVerification()
            } else {
                saidMismatch = true
                verification.set(.cancelled(name: verifyingName, mismatch: true))
                try await getVerifier().declineVerification()
            }
        } catch {
            if match { verification.set(.failed(name: verifyingName)) }
        }
    }

    func cancelVerification() async {
        await closeVerification()
        try? await getVerifier().cancelVerification()
    }

    private static var dataDir: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("matrix", isDirectory: true)
    }

    private var cacheDir: URL {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("matrix", isDirectory: true)
    }

    private func makeBuilder(homeserver: String) throws -> ClientBuilder {
        var data = Self.dataDir
        try FileManager.default.createDirectory(at: data, withIntermediateDirectories: true)
        // The store's passphrase is a this-device-only Keychain item, so a copy of the store in an
        // iCloud or computer backup could never be opened again anyway: keep it out of backups.
        var noBackup = URLResourceValues()
        noBackup.isExcludedFromBackup = true
        try data.setResourceValues(noBackup)
        try FileManager.default.createDirectory(at: cacheDir, withIntermediateDirectories: true)
        let store = SqliteStoreBuilder(dataPath: Self.dataDir.path, cachePath: cacheDir.path)
            .passphrase(passphrase: Keychain.matrixStorePassphrase())
        return ClientBuilder()
            .homeserverUrl(url: homeserver)
            .sqliteStore(config: store)
            .slidingSyncVersionBuilder(versionBuilder: .native)
            .autoEnableCrossSigning(autoEnableCrossSigning: true)
            // Message keys only go to devices their owner has cross-signed, so a device added
            // behind someone's back (e.g. through a server-side password reset) gets nothing,
            // and a changed identity stops sending until the user accepts it.
            .roomKeyRecipientStrategy(strategy: .identityBasedStrategy)
    }

    /// The chat server must be Vindhu's own (same host as the API, over HTTPS). Otherwise a tampered
    /// API response or stored session could send the chat password and keys somewhere else.
    private func checkHomeserver(_ url: String) throws {
        guard let hs = URLComponents(string: url), let host = hs.host,
              let apiURL = URLComponents(url: api.baseURL, resolvingAgainstBaseURL: false),
              host == apiURL.host
        else { throw ChatSetupError.wrongServer }
        // Same port as the API too (no port means 443).
        var ok = hs.scheme == "https" && (hs.port ?? 443) == (apiURL.port ?? 443)
        #if DEBUG
        if hs.scheme == "http" && (host == "localhost" || host == "10.0.2.2") { ok = true }
        #endif
        guard ok else { throw ChatSetupError.wrongServer }
    }

    static func savedSession() -> StoredMatrixSession? {
        guard let json = Keychain.get("matrix_session") else { return nil }
        return try? JSONDecoder().decode(StoredMatrixSession.self, from: Data(json.utf8))
    }

    /// The chat client, restored from this phone's saved session or, with `provision`, set up with
    /// one-time credentials from the API. `reset` moves the chat account here from another phone.
    /// What `getClient` decides to do while holding the lock; the actual awaiting happens after,
    /// so the lock is never held across a suspension.
    private enum ClientStep {
        case reuse(Client)
        case wait(Task<Client, Error>)
        case build(Task<Client, Error>)
        case fail(ChatSetupError)
    }

    /// Credentials that move the chat account here (see `moveChatsToThisPhone`), and the sign-in they were given to.
    private struct MovedChats {
        let credentials: MatrixCredentials
        let token: String
    }

    private func getClient(provision: Bool = true, moved: MovedChats? = nil) async throws -> Client {
        let step: ClientStep = clientLock.withLockUnchecked {
            if sessionEnded { return .fail(.onAnotherPhone) }
            if let client { return .reuse(client) }
            if let clientTask { return .wait(clientTask) }
            if Self.savedSession() == nil {
                // Known already: don't spend another request on the same answer.
                if !provision { return .fail(.notSetUp) }
                if chatsElsewhere && moved == nil { return .fail(.onAnotherPhone) }
                if moved == nil, Date() < rateLimitedUntil { return .fail(.rateLimited) }
            }
            // Only while signed in: a check still running at sign-out must not start chat again.
            guard Keychain.get("api_token") != nil else { return .fail(.notSetUp) }
            paused = false
            let task = Task { try await self.makeClient(moved: moved) }
            clientTask = task
            return .build(task)
        }
        switch step {
        case .reuse(let client):
            let resumed = clientLock.withLockUnchecked { () -> SyncService? in
                guard paused, let syncService, Keychain.get("api_token") != nil else { return nil }
                paused = false
                return syncService
            }
            if let resumed {
                await startSync(resumed)
                startHelpers(client)
            }
            return client
        case .wait(let task):
            return try await task.value
        case .fail(let error):
            throw error
        case .build(let task):
            do {
                let c = try await task.value
                clearClientTask(task)
                return c
            } catch {
                clearClientTask(task)
                throw error
            }
        }
    }

    /// Drops the finished setup task so the next `getClient` reuses `client` (set by `makeClient`)
    /// or, after a failure, starts a fresh attempt.
    private func clearClientTask(_ task: Task<Client, Error>) {
        clientLock.withLockUnchecked {
            if clientTask == task { clientTask = nil }
        }
    }

    /// One-time credentials for the chat account. `reset` signs every other phone out of it.
    private func credentials(reset: Bool, token: String?) async throws -> MatrixCredentials {
        do {
            return try await api.matrixCredentials(reset: reset, token: token)
        } catch let e as APIError where e.code == "chat_already_set_up" {
            chatsElsewhere = true
            throw ChatSetupError.onAnotherPhone
        } catch let e as APIError where e.code == "fresh_sign_in_required" {
            throw ChatSetupError.freshSignInRequired
        } catch let e as APIError where e.status == 429 {
            rateLimitedUntil = Date().addingTimeInterval(5 * 60)
            throw ChatSetupError.rateLimited
        }
    }

    private func makeClient(moved: MovedChats?) async throws -> Client {
        // One sign-in from start to end: if someone else signs in meanwhile, this setup must not speak for them.
        let token = Keychain.get("api_token")
        // They did already: these aren't their chats. From here on, `forgetOtherAccount` waits for this setup.
        if let moved, moved.token != token { throw ChatSetupError.notSetUp }
        let c: Client
        if let saved = Self.savedSession() {
            try checkHomeserver(saved.homeserverUrl)
            c = try await makeBuilder(homeserver: saved.homeserverUrl).build()
            try await c.restoreSession(session: Session(
                accessToken: saved.accessToken,
                refreshToken: saved.refreshToken,
                userId: saved.userId,
                deviceId: saved.deviceId,
                homeserverUrl: saved.homeserverUrl,
                oauthData: nil,
                slidingSyncVersion: .native
            ))
            // The first time seen messages are noted: what's in these chats already isn't new.
            clientLock.withLockUnchecked { startSeenTimes(existingChats: true) }
        } else {
            let creds: MatrixCredentials
            if let moved { creds = moved.credentials } else { creds = try await credentials(reset: false, token: token) }
            try checkHomeserver(creds.homeserverUrl)
            // Start from an empty store. Files left by a setup that failed half way, or a store
            // restored from a backup without its this-device-only Keychain passphrase, can't be
            // opened and would make this new device's setup fail.
            try? FileManager.default.removeItem(at: Self.dataDir)
            try? FileManager.default.removeItem(at: cacheDir)
            c = try await makeBuilder(homeserver: creds.homeserverUrl).build()
            try await c.login(username: creds.username, password: creds.password, initialDeviceName: "Vindhu", deviceId: nil)
            let s = try c.session()
            // Replace the API's one-time password with one only this phone knows, before keeping
            // the session. If that fails, sign out so the next attempt starts clean.
            let devicePassword = Self.randomPassword()
            do {
                try checkHomeserver(s.homeserverUrl)
                try await changePassword(homeserver: s.homeserverUrl, accessToken: s.accessToken, userId: s.userId,
                                         current: creds.password, new: devicePassword)
                Keychain.set("matrix_device_password", devicePassword)
                // Kept before telling the API: if its answer gets lost, chat still works here and the API is told again.
                let stored = StoredMatrixSession(accessToken: s.accessToken, refreshToken: s.refreshToken, userId: s.userId,
                                                 deviceId: s.deviceId, homeserverUrl: s.homeserverUrl)
                let session = String(data: try JSONEncoder().encode(stored), encoding: .utf8)
                Keychain.set(Self.claimPendingName, "1")
                // Without a key there's nothing left that this could be about.
                if Keychain.get(Self.recoveryKeyName) == nil { Keychain.set(Self.recoveryKeyUselessName, nil) }
                Keychain.set("matrix_session", session)
                do {
                    try await api.matrixClaimed(token: token)
                    Keychain.set(Self.claimPendingName, nil)
                } catch where isConnectionProblem(error) {}
            } catch {
                Keychain.set("matrix_session", nil)
                Keychain.set(Self.claimPendingName, nil)
                try? await c.logout()
                try? FileManager.default.removeItem(at: Self.dataDir)
                try? FileManager.default.removeItem(at: cacheDir)
                throw error
            }
            chatsElsewhere = false
            clientLock.withLockUnchecked { startSeenTimes(existingChats: false) }
        }
        if let device = Self.savedSession()?.deviceId {
            sessionEndHandle = try? c.setDelegate(delegate: SessionEndWatcher { [weak self] in self?.sessionDidEnd(device) })
        }
        // Offline mode: when requests fail for lack of a connection, sync waits for the server to come
        // back instead of stopping. watchSync restarts it as well if it still ends up stuck.
        let sync = try await c.syncService().withOfflineMode().finish()
        // Before anything can go out: sending is only switched on per room, once it's checked (see `watched`).
        await c.enableAllSendQueues(enable: false)
        watchSync(client: c, sync: sync)
        await sync.start()
        let signedOut = clientLock.withLockUnchecked { () -> Bool in
            client = c
            syncService = sync
            return paused
        }
        if signedOut {
            // Signed out while chat was still starting: see `pause`.
            lostTouch()
            await sync.stop()
        } else {
            startHelpers(c)
        }
        return c
    }

    /// The server doesn't know this phone's chat session anymore (see `sessionEnded`). Nothing is removed here:
    /// that's only done when the user moves the chats back.
    private func sessionDidEnd(_ device: String) {
        let open = clientLock.withLockUnchecked { () -> [AsyncThrowingStream<[ChatMessage], Error>.Continuation] in
            // An answer to the session before this one says nothing about the one saved now.
            guard !sessionEnded, Self.savedSession()?.deviceId == device else { return [] }
            sessionEnded = true
            defer { openChats = [:] }
            return Array(openChats.values)
        }
        open.forEach { $0.finish(throwing: ChatSetupError.onAnotherPhone) }
    }

    /// Tells the API again that chat is set up here, if its answer was lost the first time.
    private func finishClaim() async {
        guard Keychain.get(Self.claimPendingName) != nil, let token = Keychain.get("api_token") else { return }
        do {
            try await api.matrixClaimed(token: token)
        } catch {
            // Any other answer is final: another sign-in has set up chat since, or it was recorded already.
            if isConnectionProblem(error) || error is CancellationError { return }
        }
        Keychain.set(Self.claimPendingName, nil)
    }

    /// Once chat is running: listens for verification requests from matches, and sees to the backup.
    private func startHelpers(_ c: Client) {
        guard let owner = try? c.userId() else { return }
        Task { _ = try? await getVerifier(provision: false) }
        clientLock.withLockUnchecked {
            guard backupTask == nil, !paused else { return }
            backupTask = Task { [weak self] in await self?.ensureBackup(c.encryption(), owner: owner) }
        }
    }

    /// Turns the backup on for a new account, or unlocks it on a phone that joined an existing one.
    private func ensureBackup(_ enc: Encryption, owner: String, attempt: Int = 0) async {
        try? await enc.waitForE2eeInitializationTasks()
        switch enc.recoveryState() {
        case .enabled where Self.keyIsUseless(for: owner):
            // Starting over was cut off: the security keys are here, but no key opens their backup.
            await makeNewKey(enc, owner: owner)
        case .enabled:
            // The app was closed before the user saved the key: ask again.
            if showBackup(.on, owner: owner), clientLock.withLockUnchecked({ keyLaterUntil == nil }),
               Keychain.get(Self.recoveryKeyUnsavedName) != nil {
                backup.offerToSave(Keychain.get(Self.recoveryKeyName))
            }
            await signThisPhone(enc, owner: owner)
        case .disabled:
            await createBackup(enc, owner: owner)
            // Also when that failed: messages don't need the backup.
            await signThisPhone(enc, owner: owner)
        case .incomplete:
            // After moving chats, this phone still has the key it saved before.
            let key = Keychain.get(Self.recoveryKeyName)
            guard let saved = key, await unlock(enc, with: saved) else {
                let signed = enc.verificationState() == .verified
                if signed, Self.keyIsUseless(for: owner) {
                    // Starting over was cut off: no key opens what's on the server. The new security keys are
                    // here, so only the backup is made again.
                    await createBackup(enc, owner: owner)
                } else if signed, key != nil {
                    // The key was right: only the last step didn't get through.
                    showBackup(.failed(Self.backupFailed), owner: owner)
                } else {
                    showBackup(.needsKey, owner: owner)
                }
                // Messages can be read and sent, also without the backup.
                if signed { await signThisPhone(enc, owner: owner) }
                return
            }
            if enc.verificationState() == .verified, enc.recoveryState() == .incomplete {
                // The key was fine, but there's no backup behind it any more.
                await createBackup(enc, owner: owner)
                await signThisPhone(enc, owner: owner)
                return
            }
            let lost = await keysAreLost(enc)
            let mine = clientLock.withLockUnchecked { () -> Bool in
                guard !Task.isCancelled, Self.savedSession()?.userId == owner else { return false }
                // A key that opened everything is a good one, whatever was noted before.
                if lost || (enc.recoveryState() == .enabled && Self.keyIsUseless(for: owner)) {
                    Self.saveRecoveryKey(saved, owner: owner, unsaved: !lost && Keychain.get(Self.recoveryKeyUnsavedName) != nil,
                                         useless: lost)
                }
                backup.set(lost ? .needsNewStart : .on)
                return true
            }
            if mine, !lost { await signThisPhone(enc, owner: owner) }
        case .unknown:
            guard attempt < 10 else { return }
            do { try await Task.sleep(for: .seconds(2)) } catch { return }
            await ensureBackup(enc, owner: owner, attempt: attempt + 1)
        }
    }

    /// This phone isn't signed by its own account. Right after setting up, that can take a moment to be known.
    private func unsigned(_ enc: Encryption) async -> Bool {
        for _ in 0..<10 {
            if enc.verificationState() == .verified { return false }
            do { try await Task.sleep(for: .milliseconds(500)) } catch { return false }
        }
        // `.unknown` isn't an answer: looked at again the next time chat starts.
        return enc.verificationState() == .unverified
    }

    /// To ask once the backup is made or restored: the account's security keys weren't in it, and this phone
    /// doesn't have them either (see `BackupStatus.needsNewStart`).
    private func keysAreLost(_ enc: Encryption) async -> Bool {
        guard enc.recoveryState() != .enabled else { return false }
        return await unsigned(enc)
    }

    /// Opens the backup with the key saved on this phone. Tried again: a bad connection can look like a wrong key.
    private func unlock(_ enc: Encryption, with key: String) async -> Bool {
        for wait in [0, 2, 5] {
            do { try await Task.sleep(for: .seconds(wait)) } catch { return false }
            if (try? await enc.recover(recoveryKey: key)) != nil { return true }
        }
        return false
    }

    /// Before the account's keys or its backup change: closed half way, the next start makes a new recovery
    /// key (see `ensureBackup`). False once `owner` has signed out.
    private func expectNewKey(owner: String) -> Bool {
        clientLock.withLockUnchecked {
            guard !Task.isCancelled, Self.savedSession()?.userId == owner else { return false }
            Keychain.set(Self.recoveryKeyUselessName, owner)
            return true
        }
    }

    /// The security keys are on this phone, but the key saved for them is useless: makes a new one.
    private func makeNewKey(_ enc: Encryption, owner: String) async {
        guard showBackup(.settingUp, owner: owner) else { return }
        do {
            let key = try await enc.resetRecoveryKey()
            let mine = clientLock.withLockUnchecked { () -> Bool in
                guard !Task.isCancelled, Self.savedSession()?.userId == owner else { return false }
                Self.saveRecoveryKey(key, owner: owner, unsaved: true)
                backup.offerToSave(key)
                backup.set(.on)
                return true
            }
            if mine { await signThisPhone(enc, owner: owner) }
        } catch {
            if showBackup(.failed(Self.backupFailed), owner: owner) { await signThisPhone(enc, owner: owner) }
        }
    }

    private static let backupFailed = "Couldn't turn on chat backup. It'll try again next time."

    /// With the security keys here: waits until this phone is signed, and makes the signature again if it
    /// never reached the server. Then what was written before goes out.
    private func signThisPhone(_ enc: Encryption, owner: String) async {
        for wait in [0, 10, 30, 60] {
            do { try await Task.sleep(for: .seconds(wait)) } catch { return }
            if await unsigned(enc), !Self.keyIsUseless(for: owner), let saved = Keychain.get(Self.recoveryKeyName),
               (Keychain.get(Self.recoveryKeyOwnerName) ?? owner) == owner, Self.savedSession()?.userId == owner {
                // Restoring signs this phone too.
                try? await enc.recover(recoveryKey: saved)
            }
            guard enc.verificationState() == .verified else { continue }
            let chats = clientLock.withLockUnchecked { () -> [String] in
                guard !Task.isCancelled, Self.savedSession()?.userId == owner else { return [] }
                phoneSigned = true
                backup.setPhoneSigned()
                return Array(collectors.keys)
            }
            chats.forEach(sendParked)
            return
        }
    }

    /// The same after restoring or starting over, without anyone waiting for it. Signing out ends it.
    private func signInBackground(_ enc: Encryption, owner: String) {
        clientLock.withLockUnchecked {
            guard Self.savedSession()?.userId == owner, !paused else { return }
            backupTask?.cancel()
            backupTask = Task { [weak self] in await self?.signThisPhone(enc, owner: owner) }
        }
    }

    /// Sends what was written in this chat before the phone was signed. Like every message, not before the usual checks.
    private func sendParked(_ matchId: String) {
        let (collector, timeline, signed) = clientLock.withLockUnchecked { (collectors[matchId], timelines[matchId], phoneSigned) }
        guard signed, let collector, let timeline else { return }
        let again = collector.takeParked()
        guard !again.isEmpty else { return }
        Task { for id in again { _ = try? await timeline.retrySend(itemId: id, target: .event) } }
    }

    /// False, and nothing shown, once `owner` has signed out (the backup may still be busy then).
    @discardableResult
    private func showBackup(_ status: BackupStatus, owner: String) -> Bool {
        clientLock.withLockUnchecked {
            guard !Task.isCancelled, Self.savedSession()?.userId == owner else { return false }
            backup.set(status)
            return true
        }
    }

    /// `owner` is the chat account being backed up: its key must never end up with another one.
    private func createBackup(_ enc: Encryption, owner: String) async {
        let wasUseless = Self.keyIsUseless(for: owner)
        let hadKey = Keychain.get(Self.recoveryKeyName) != nil
        guard showBackup(.settingUp, owner: owner), expectNewKey(owner: owner) else { return }
        do {
            let key: String
            do {
                key = try await newBackup(enc)
            } catch RecoveryError.BackupExistsOnServer {
                // Said before anything is changed.
                clientLock.withLockUnchecked {
                    if !wasUseless, Self.savedSession()?.userId == owner { Keychain.set(Self.recoveryKeyUselessName, nil) }
                }
                // From an earlier phone that never got its recovery key: nobody can open it, and this phone
                // hasn't got the security keys.
                if await unsigned(enc) {
                    showBackup(.needsNewStart, owner: owner)
                    return
                }
                if hadKey, !wasUseless {
                    showBackup(.failed(Self.backupFailed), owner: owner)
                    return
                }
                // With a recovery key set up for the account, or an old one still here, the backup may be a good
                // one, made on another phone: its key has to be typed.
                if hadKey || enc.recoveryState() != .disabled {
                    showBackup(.needsKey, owner: owner)
                    return
                }
                // No recovery key exists, so nobody can open this backup. With the security keys here, starting over
                // would only alarm the matches: just the backup is replaced.
                guard enc.verificationState() == .verified, expectNewKey(owner: owner) else {
                    showBackup(.failed(Self.backupFailed), owner: owner)
                    return
                }
                try await deleteServerBackup(owner: owner)
                key = try await newBackup(enc)
            }
            // Kept at once: finding out whether the security keys are in the backup can take a few seconds.
            clientLock.withLockUnchecked {
                guard !Task.isCancelled, Self.savedSession()?.userId == owner else { return }
                Self.saveRecoveryKey(key, owner: owner, useless: true)
            }
            let lost = await keysAreLost(enc)
            // Not once signing out has removed the session: what's set here would outlive it.
            clientLock.withLockUnchecked {
                guard !Task.isCancelled, Self.savedSession()?.userId == owner else { return }
                // Without the security keys in it this backup is of no use: its key isn't offered for saving.
                Self.saveRecoveryKey(key, owner: owner, unsaved: !lost, useless: lost)
                if !lost { backup.offerToSave(key) }
                backup.set(lost ? .needsNewStart : .on)
            }
        } catch {
            showBackup(.failed(Self.backupFailed), owner: owner)
        }
    }

    private func newBackup(_ enc: Encryption) async throws -> String {
        try await enc.enableRecovery(waitForBackupsToUpload: false, key: nil, progressListener: IgnoreRecoveryProgress())
    }

    func restoreBackup(_ recoveryKey: String) async throws {
        let key = recoveryKey.trimmingCharacters(in: .whitespacesAndNewlines)
        let c = try await getClient()
        do {
            try await c.encryption().recover(recoveryKey: key)
        } catch {
            // Offline, the key can't be checked: show the real error, not "wrong key".
            if NetworkMonitor.shared.isOnline { throw WrongRecoveryKeyError() }
            throw error
        }
        let owner = try c.userId()
        let lost = await keysAreLost(c.encryption())
        clientLock.withLockUnchecked {
            // Someone else may have signed in while the server checked the key.
            guard Self.savedSession()?.userId == owner else { return }
            Self.saveRecoveryKey(key, owner: owner, useless: lost)
            backup.set(lost ? .needsNewStart : .on)
        }
        // The key was right, but there's no backup behind it any more.
        if !lost, c.encryption().recoveryState() == .incomplete { await createBackup(c.encryption(), owner: owner) }
        if !lost { signInBackground(c.encryption(), owner: owner) }
    }

    /// Never twice at once: the second would replace the security keys again, and the recovery key offered by the first.
    func startFresh() async throws {
        let task = clientLock.withLockUnchecked { () -> Task<Void, Error> in
            if let freshTask { return freshTask }
            let task = Task { try await self.startFreshNow() }
            freshTask = task
            return task
        }
        defer { clientLock.withLockUnchecked { if freshTask == task { freshTask = nil } } }
        try await task.value
    }

    private func startFreshNow() async throws {
        let c = try await getClient()
        let enc = c.encryption()
        guard let password = Keychain.get("matrix_device_password") else { throw ChatSetupError.freshSignInRequired }
        let owner = try c.userId()
        guard expectNewKey(owner: owner) else { throw CancellationError() }
        if let handle = try await enc.resetIdentity() {
            // The server asks for the account password before it lets the identity be replaced.
            var session = ""
            if case .uiaa(let info) = handle.authType() { session = info.session ?? "" }
            try await handle.reset(auth: .password(passwordDetails: AuthDataPasswordDetails(
                identifier: owner, password: password, session: session)))
        }
        // As above: the key of whoever signed in since then stays.
        let mine = clientLock.withLockUnchecked { () -> Bool in
            guard Self.savedSession()?.userId == owner else { return false }
            Self.saveRecoveryKey(nil, owner: nil)
            return true
        }
        guard mine else { return }
        await createBackup(enc, owner: owner)
        // Also when that failed: messages don't need the backup.
        signInBackground(enc, owner: owner)
    }

    /// Finds the match's room, creating it (and recording it with the API) the first time, and
    /// checks it's still a private, encrypted chat between just the two of us before it's used.
    private func room(for match: Match, membersFromServer: Bool = true) async throws -> Room {
        let c = try await getClient()
        let me = try c.userId()
        guard chatPins(of: me).allow(match, roomId: match.roomId) else { throw ChatRoomError.untrusted }
        // The match list on screen may be older than the other person opening the chat: ask the API
        // for the match's chat before creating one (the server refuses a second room once it has one).
        let api = self.api
        func recordedRoom() async -> String? {
            (try? await api.matches())?.first(where: { $0.id == match.id })?.roomId
        }
        var roomId = match.roomId ?? clientLock.withLockUnchecked { roomIds[match.id] }
        if roomId == nil { roomId = chatPins(of: me).chats[match.id]?.roomId }
        if roomId == nil { roomId = await recordedRoom() }
        if roomId == nil {
            var created: String?
            do {
                created = try await c.createRoom(request: CreateRoomParameters(
                    name: nil,
                    isEncrypted: true,
                    isDirect: true,
                    visibility: .private,
                    preset: .trustedPrivateChat,
                    invite: [match.matrixUserId]
                ))
            } catch {
                // They may have opened it in the meantime.
                guard let theirs = await recordedRoom() else { throw error }
                roomId = theirs
            }
            if let created {
                let recorded: String
                do {
                    recorded = try await api.setMatchRoom(match.id, roomId: created) ?? created
                } catch let e as APIError {
                    // The API refused the room (bad_room), so it must not be used for this match.
                    try? await c.getRoom(roomId: created)?.leave()
                    if e.code == "bad_room" { throw ChatRoomError.untrusted }
                    throw e
                }
                if recorded != created { try? await c.getRoom(roomId: created)?.leave() }
                roomId = recorded
            }
        }
        guard let roomId else { throw ChatRoomError.notReady }
        guard chatPins(of: me).allow(match, roomId: roomId) else { throw ChatRoomError.untrusted }
        clientLock.withLockUnchecked { roomIds[match.id] = roomId }
        // Only rooms the match invited us to are joined: never join a room by its ID alone.
        for _ in 0..<60 {
            if let room = try c.getRoom(roomId: roomId) {
                var joinedNow = false
                switch room.membership() {
                case .invited:
                    let inviter = try await room.inviter()
                    guard inviter?.userId == match.matrixUserId else { throw ChatRoomError.untrusted }
                    try await room.join()
                    joinedNow = true
                    // The join shows up with the next sync.
                    for _ in 0..<20 where room.membership() != .joined {
                        try await Task.sleep(for: .milliseconds(500))
                    }
                case .left, .banned:
                    throw ChatRoomError.ended
                default:
                    break
                }
                if chatPins(of: me).chats[match.id] == nil { try await waitForEncryption(room) }
                do {
                    try await checkRoom(room, match: match, fromServer: membersFromServer)
                } catch ChatRoomError.untrusted {
                    // Joined just now and it isn't a proper chat (not encrypted, or someone else in it):
                    // don't stay in it.
                    if joinedNow { try? await room.leave() }
                    throw ChatRoomError.untrusted
                }
                rememberChat(match, roomId: roomId, me: me)
                return room
            }
            try await Task.sleep(for: .milliseconds(500))
        }
        throw ChatRoomError.notReady
    }

    /// A room this phone just created reads as not encrypted until its settings have loaded, which
    /// would make `checkRoom` refuse a good chat. Only waits: the check afterwards decides, and
    /// nothing is sent before it.
    private func waitForEncryption(_ room: Room) async throws {
        for _ in 0..<50 {
            if try await room.latestEncryptionState() == .encrypted { return }
            try await Task.sleep(for: .milliseconds(100))
        }
    }

    /// The room must be joined, encrypted, and hold exactly me and the match (they may still be invited).
    /// `fromServer` fetches the member list first; without it the list kept by sync is used, which
    /// works offline (sending queues the message until the connection is back).
    private func checkRoom(_ room: Room, match: Match, fromServer: Bool = true) async throws {
        do {
            try await requireJustUs(in: room, match: match, fromServer: fromServer)
        } catch let error as ChatRoomError {
            stopSending(in: room)
            throw error
        }
    }

    private func requireJustUs(in room: Room, match: Match, fromServer: Bool) async throws {
        switch room.membership() {
        case .joined: break
        case .left, .banned: throw ChatRoomError.ended
        default: throw ChatRoomError.untrusted
        }
        guard try await room.latestEncryptionState() == .encrypted else { throw ChatRoomError.untrusted }
        let (present, gone) = try await membersOf(room, fromServer: fromServer)
        let us: Set<String> = [room.ownUserId(), match.matrixUserId]
        // Someone else first: a stranger in the match's place isn't an ended chat. One who left counts
        // too: nobody else can ever be invited, so the server put them there and could do it again.
        guard present.union(gone).isSubset(of: us) else { throw ChatRoomError.untrusted }
        if gone.contains(match.matrixUserId) { throw ChatRoomError.ended }
        guard present == us else { throw ChatRoomError.untrusted }
    }

    /// By the member list kept by sync. False if it can't be read (it's checked again before every send).
    private func hasStranger(_ room: Room, match: Match) async -> Bool {
        guard let (present, gone) = try? await membersOf(room, fromServer: false) else { return false }
        return !present.union(gone).isSubset(of: [room.ownUserId(), match.matrixUserId])
    }

    /// Who is in the room (or invited), and everyone else it lists: who left, was banned or only knocked.
    private func membersOf(_ room: Room, fromServer: Bool) async throws -> (present: Set<String>, gone: Set<String>) {
        var present: Set<String> = []
        var gone: Set<String> = []
        let members: RoomMembersIterator
        if fromServer {
            members = try await room.members()
        } else {
            members = try await room.membersNoSync()
        }
        while let chunk = members.nextChunk(chunkSize: 100), !chunk.isEmpty {
            for member in chunk {
                switch member.membership {
                case .join, .invite:
                    present.insert(member.userId)
                default:
                    gone.insert(member.userId)
                }
            }
        }
        return (present, gone)
    }

    /// Loads up to 50 more events of an open chat, one page at a time. False once its start is reached.
    private func earlierPage(_ timeline: Timeline, of match: Match) async throws -> Bool {
        let page = clientLock.withLockUnchecked { () -> Task<Bool, Error> in
            let before = paging
            let page = Task { () -> Bool in
                _ = await before?.value
                // Closed meanwhile: other chats don't wait for it.
                guard self.isOpen(timeline, of: match) else { throw CancellationError() }
                return try await !timeline.paginateBackwards(numEvents: 50)
            }
            paging = Task { _ = try? await page.value }
            return page
        }
        let more = try await page.value
        if isOpen(timeline, of: match) { activity.set(earlier: more, for: match.id) }
        return more
    }

    private func isOpen(_ timeline: Timeline, of match: Match) -> Bool {
        clientLock.withLockUnchecked { timelines[match.id] === timeline }
    }

    func loadEarlier(_ match: Match) async throws {
        let (timeline, collector) = clientLock.withLockUnchecked { (timelines[match.id], collectors[match.id]) }
        guard let timeline, let collector else { return }
        let before = collector.count
        // Goes on past what the chat doesn't show, up to a point: asked again, it continues from there.
        for _ in 0..<40 {
            guard try await earlierPage(timeline, of: match), collector.count < before + 20 else { return }
        }
    }

    func messages(for match: Match) -> AsyncThrowingStream<[ChatMessage], Error> {
        AsyncThrowingStream { continuation in
            let id = UUID()
            clientLock.withLockUnchecked { openChats[id] = continuation }
            let task = Task { [self] in
                do {
                    let chatRoom = try await self.room(for: match)
                    self.watch(chatRoom, match: match)
                    // Anything sent by someone other than the two of us is dropped, even if they got in.
                    let allowed: Set<String> = [chatRoom.ownUserId(), match.matrixUserId]
                    let timeline = try await chatRoom.timeline()
                    // When several messages came while the app was away, the SDK starts the list over with only
                    // the newest: what came before is loaded again.
                    let (refills, refill) = AsyncStream.makeStream(of: Void.self, bufferingPolicy: .bufferingNewest(1))
                    refill.yield()
                    let listener = TimelineCollector(allowedSenders: allowed, onStartedOver: { refill.yield() }) { [weak self] in
                        continuation.yield($0)
                        self?.sendParked(match.id)
                    }
                    // Closed while this was waiting: the chat may be open again, with its own timeline.
                    try self.clientLock.withLockUnchecked {
                        try Task.checkCancellation()
                        self.timelines[match.id] = timeline
                        self.collectors[match.id] = listener
                    }
                    let listenerHandle = await timeline.addListener(listener: listener)
                    try self.clientLock.withLockUnchecked {
                        if Task.isCancelled { listenerHandle.cancel() }
                        try Task.checkCancellation()
                        self.listenerHandles[match.id] = listenerHandle
                    }
                    // After an unmatch or block the server removes the room and kicks both of us out. If only
                    // the match is gone from the room, the API says whether the match itself has ended.
                    let checking = CheckFlag()
                    let api = self.api
                    let watcher = RoomInfoWatcher { [weak self] info in
                        // The counts are the server's word, so the member list is always looked at too.
                        let members = info.joinedMembersCount + info.invitedMembersCount
                        if info.membership == .left || info.membership == .banned {
                            continuation.finish(throwing: ChatRoomError.ended)
                        } else if members > 2 {
                            // Someone else is in the room (`watch` stops the sending).
                            continuation.finish(throwing: ChatRoomError.untrusted)
                        } else if info.membership == .joined {
                            Task { [weak self] in
                                guard let self else { return }
                                if await self.hasStranger(chatRoom, match: match) {
                                    continuation.finish(throwing: ChatRoomError.untrusted)
                                } else if members < 2, checking.begin() {
                                    if let list = try? await api.matches(), !list.contains(where: { $0.id == match.id }) {
                                        continuation.finish(throwing: ChatRoomError.ended)
                                    }
                                    checking.end()
                                }
                            }
                        }
                    }
                    let roomInfoHandle = chatRoom.subscribeToRoomInfoUpdates(listener: watcher)
                    self.clientLock.withLockUnchecked { self.roomInfoHandles[match.id] = roomInfoHandle }
                    for await _ in refills {
                        var rounds = 0
                        // Always one: it tells whether there are earlier messages, also when the phone already had 50.
                        while rounds < 40, rounds == 0 || listener.count < 50, !Task.isCancelled {
                            do {
                                if try await !self.earlierPage(timeline, of: match) { break }
                                rounds += 1
                            } catch is CancellationError {
                                // The chat was closed.
                                return
                            } catch {
                                // No connection: tried again while the chat is open.
                                try? await Task.sleep(for: .seconds(5))
                            }
                        }
                    }
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { [weak self] _ in
                task.cancel()
                guard let self else { return }
                let handles = self.clientLock.withLockUnchecked { () -> [TaskHandle?] in
                    self.openChats.removeValue(forKey: id)
                    self.timelines.removeValue(forKey: match.id)
                    self.collectors.removeValue(forKey: match.id)
                    return [self.listenerHandles.removeValue(forKey: match.id),
                            self.roomInfoHandles.removeValue(forKey: match.id)]
                }
                handles.forEach { $0?.cancel() }
                self.activity.set(earlier: false, for: match.id)
            }
        }
    }

    func retrySend(_ messageId: String, in match: Match) async throws {
        try await checkKey(match)
        // Checked like on every send: the room may have changed since the message failed.
        let since = checkMark(match)
        allowSending(in: try await room(for: match, membersFromServer: false), match: match, since: since)
        let (collector, timeline) = clientLock.withLockUnchecked { (collectors[match.id], timelines[match.id]) }
        guard let itemId = collector?.failedItem(messageId), let timeline else { return }
        _ = try await timeline.retrySend(itemId: itemId, target: .event)
    }

    // None of the checks for sending: this tells nobody anything, and must also work while sending is held.
    // So it doesn't wait in the send queue either (Timeline.redactEvent would): it's done once the server
    // has done it, or it fails.
    func unsend(_ messageId: String, in match: Match) async throws {
        let (collector, timeline, room) = clientLock.withLockUnchecked { (collectors[match.id], timelines[match.id], watched[match.id]?.room) }
        // Not there under this id any more, so it may still be there under another: that's never "done".
        guard let collector, let timeline, let room, let found = collector.ownItem(messageId) else { throw ChatRoomError.notReady }
        let giveUp = Date.now.addingTimeInterval(20)
        try await answer(within: 20) {
            // Followed here, since the chat's own list stops when the chat is left.
            let mine = TimelineCollector(allowedSenders: [room.ownUserId()], onStartedOver: {}) { _ in }
            let handle = await timeline.addListener(listener: mine)
            defer { handle.cancel() }
            var itemId = found
            while Date.now < giveUp {
                itemId = mine.ownItem(messageId) ?? itemId
                if case .eventId(let eventId) = itemId {
                    try await room.redact(eventId: eventId, reason: nil)
                    return
                }
                if try await timeline.abortSend(itemId: itemId, target: .event) { return }
                // Just being sent: it can be removed as soon as it has arrived.
                try await Task.sleep(for: .milliseconds(300))
            }
            throw URLError(.timedOut)
        }
    }

    /// Stops waiting after `seconds`: without a connection the SDK can keep trying, and its calls can't be cancelled.
    private func answer(within seconds: Double, _ work: @escaping @Sendable () async throws -> Void) async throws {
        let (results, out) = AsyncStream.makeStream(of: Result<Void, Error>.self)
        Task {
            do {
                try await work()
                out.yield(.success(()))
            } catch {
                out.yield(.failure(error))
            }
        }
        let timeout = Task {
            try? await Task.sleep(for: .seconds(seconds))
            out.yield(.failure(URLError(.timedOut)))
        }
        defer { timeout.cancel() }
        for await result in results { return try result.get() }
    }

    /// The match's timeline, opened once and shared with the chat screen.
    private func timeline(for match: Match, in chatRoom: Room) async throws -> Timeline {
        if let existing = clientLock.withLockUnchecked({ timelines[match.id] }) { return existing }
        let created = try await chatRoom.timeline()
        return clientLock.withLockUnchecked { () -> Timeline in
            // Another task may have opened one meanwhile; keep the first.
            if let existing = timelines[match.id] { return existing }
            timelines[match.id] = created
            return created
        }
    }

    private func markKeyChanged(_ matchId: String, _ changed: Bool) {
        let ids = clientLock.withLockUnchecked { () -> Set<String> in
            if changed { keyChangedIds.insert(matchId) } else { keyChangedIds.remove(matchId) }
            return keyChangedIds
        }
        keyChanges.set(ids)
    }

    /// Nothing is sent until the match's security key was checked, or while a new one isn't accepted.
    private func checkKey(_ match: Match) async throws {
        for _ in 0..<10 where !clientLock.withLockUnchecked({ identityChecked.contains(match.id) }) {
            try await Task.sleep(for: .milliseconds(500))
        }
        guard clientLock.withLockUnchecked({ identityChecked.contains(match.id) }) else { throw ChatRoomError.notReady }
        // Their key may only have come up after the chat was opened: they set up chat later.
        if let me = try? clientLock.withLockUnchecked({ client })?.userId(), chatPins(of: me).chats[match.id]?.key == nil {
            _ = await compareKey(match)
        }
        if clientLock.withLockUnchecked({ keyChangedIds.contains(match.id) }) { throw ChatRoomError.keyChanged }
    }

    func send(_ text: String, to match: Match, replyTo: String?) async throws {
        try await checkKey(match)
        // Checked again on every send: the room may have changed since the chat was opened.
        // The member list kept by sync is used, so a message written offline is queued, not lost.
        let since = checkMark(match)
        let chatRoom = try await self.room(for: match, membersFromServer: false)
        allowSending(in: chatRoom, match: match, since: since)
        let timeline = try await self.timeline(for: match, in: chatRoom)
        // Not Timeline.sendReply: that tells the server which message is answered (see ChatMessage.html).
        let message = replyTo.map { messageEventContentFromHtml(body: text, htmlBody: ChatMessage.html(mark: $0)) }
            ?? messageEventContentFromMarkdown(md: text)
        _ = try await timeline.send(msg: message)
    }

    func sendPhoto(_ photo: PreparedPhoto, to match: Match) async throws {
        // Same checks as a text message. In an encrypted room the SDK encrypts the file and its
        // thumbnail before uploading, so the server only ever stores ciphertext.
        try await checkKey(match)
        let since = checkMark(match)
        let chatRoom = try await self.room(for: match, membersFromServer: false)
        allowSending(in: chatRoom, match: match, since: since)
        let timeline = try await self.timeline(for: match, in: chatRoom)
        let info = ImageInfo(
            height: UInt64(photo.height), width: UInt64(photo.width), mimetype: "image/jpeg",
            size: UInt64(photo.jpeg.count),
            thumbnailInfo: ThumbnailInfo(
                height: UInt64(photo.thumbHeight), width: UInt64(photo.thumbWidth), mimetype: "image/jpeg",
                size: UInt64(photo.thumb.count)
            ),
            thumbnailSource: nil, blurhash: nil, isAnimated: false
        )
        let params = UploadParameters(
            source: .data(bytes: photo.jpeg, filename: "photo.jpg"),
            caption: nil, formattedCaption: nil, mentions: nil, inReplyTo: nil
        )
        let handle = try timeline.sendImage(
            params: params, thumbnailSource: .data(bytes: photo.thumb, filename: "thumbnail.jpg"), imageInfo: info
        )
        try await handle.join()
    }

    func photoData(_ photo: ChatPhoto, thumbnail: Bool) async throws -> Data {
        guard let client else { throw ChatSetupError.notSetUp }
        // The SDK fetches the file and decrypts it with the key from the (encrypted) message.
        let source = try MediaSource.fromJson(json: thumbnail ? photo.thumbnail ?? photo.source : photo.source)
        return try await client.getMediaContent(mediaSource: source)
    }

    func trustNewIdentity(of match: Match) async throws {
        let chatRoom = try await room(for: match, membersFromServer: false)
        let c = try await getClient()
        if let identity = try await c.encryption().userIdentity(userId: match.matrixUserId, fallbackToServer: true) {
            // For a match we had verified, the warning only clears once that verification is withdrawn.
            if identity.wasPreviouslyVerified() { try await identity.withdrawVerification() }
            try await identity.pin()
            if let key = identity.masterKey() { rememberKey(match, key: key, me: try c.userId()) }
        }
        clientLock.withLockUnchecked { _ = otherKeys.remove(match.id) }
        markKeyChanged(match.id, false)
        // The held messages go out below, so the room is checked like on every send.
        let since = checkMark(match)
        try await checkRoom(chatRoom, match: match, fromServer: false)
        allowSending(in: chatRoom, match: match, since: since)
        // Resend what the identity change held, including messages sent before this app launch.
        let (collector, timeline) = clientLock.withLockUnchecked { (collectors[match.id], timelines[match.id]) }
        guard let collector, let timeline else { return }
        for itemId in collector.heldItems() {
            _ = try? await timeline.retrySend(itemId: itemId, target: .event)
        }
    }

    /// One request with reset: the "Move here" tap is the only thing that asks for it.
    func moveChatsToThisPhone() async throws {
        guard let token = Keychain.get("api_token") else { throw ChatSetupError.freshSignInRequired }
        // Asked first: if the server says no, or can't be reached, everything on this phone stays.
        let moved = MovedChats(credentials: try await credentials(reset: true, token: token), token: token)
        // Signed out while asking: chats stay here for whoever they belong to.
        guard Keychain.get("api_token") == token else { throw ChatSetupError.notSetUp }
        await tearDown()
        // The chats come along with their old messages: those aren't new.
        clientLock.withLockUnchecked { startSeenTimes(existingChats: true) }
        _ = try await getClient(moved: moved)
    }

    func signOut() async {
        await tearDown()
        chatsElsewhere = false
        rateLimitedUntil = .distantPast
    }

    /// Ends the chat session and removes this phone's chat store.
    private func tearDown() async {
        // A chat setup still running would otherwise finish after this and bring the client back.
        if let pending = clientLock.withLockUnchecked({ clientTask }) {
            _ = try? await pending.value
        }
        let (c, sync) = clientLock.withLockUnchecked { (client, syncService) }
        restartTask?.cancel()
        restartTask = nil
        restartPending = false
        roomListHandle?.cancel()
        roomListHandle = nil
        lostTouch()
        clientLock.withLockUnchecked {
            backupTask?.cancel()
            backupTask = nil
        }
        let (handles, keys) = clientLock.withLockUnchecked { () -> ([TaskHandle], [Task<Void, Never>]) in
            let old = (watchHandles, keyTasks)
            watchHandles = []
            keyTasks = []
            watched.removeAll()
            return old
        }
        var chats: [TaskHandle] = []
        updateActivity {
            chats = Array(messageWatches.values)
            messageWatches = [:]
            haveChat = []
            waitingIds = []
            unreadIds = []
            seen = nil
            Keychain.set(Self.seenName, nil)
            nextSetupAt = .distantPast
            keyLaterUntil = nil
        }
        chats.forEach { $0.cancel() }
        activity.forgetDrafts()
        keys.forEach { $0.cancel() }
        handles.forEach { $0.cancel() }
        syncStateHandle?.cancel()
        syncStateHandle = nil
        sendQueueHandle?.cancel()
        sendQueueHandle = nil
        await sync?.stop()
        if let c {
            try? await c.logout()
        } else if let saved = Self.savedSession() {
            // Chat wasn't opened since the app started: still end the session on the server.
            try? await logoutSaved(saved)
        }
        clientLock.withLockUnchecked {
            client = nil
            clientTask = nil
            syncService = nil
            collectors.removeAll()
            timelines.removeAll()
            roomIds.removeAll()
            keyChangedIds.removeAll()
            identityChecked.removeAll()
            otherKeys.removeAll()
            freshTask = nil
            // A last answer from the old session may have come in after `lostTouch`.
            caughtUp = false
            syncEpoch += 1
            resumeTask?.cancel()
            resumeTask = nil
        }
        keyChanges.set([])
        clientLock.withLockUnchecked { paused = false }
        verifier = nil
        verification.set(.idle)
        // The session goes first, so a backup still being set up finds it gone (see `createBackup`).
        clientLock.withLockUnchecked {
            Keychain.set("matrix_session", nil)
            sessionEnded = false
            sessionEndHandle = nil
            // Started while this was signing out: nothing of it may reach the next account.
            backupTask?.cancel()
            backupTask = nil
            phoneSigned = false
        }
        Keychain.set(Self.claimPendingName, nil)
        backup.reset()
        Keychain.set("matrix_device_password", nil)
        // Goes with the chat store it opens: the next one gets its own.
        Keychain.set("matrix_store_passphrase", nil)
        try? FileManager.default.removeItem(at: Self.dataDir)
        try? FileManager.default.removeItem(at: cacheDir)
    }

    /// The API session expired. Only sync stops: the chat account, its keys and the recovery key
    /// stay on this phone, so signing in again brings everything back.
    func pause() async {
        activity.forgetDrafts()
        // Also while chat is still starting (`clientTask`): `makeClient` then stops sync itself.
        let running = clientLock.withLockUnchecked { () -> SyncService? in
            guard client != nil || clientTask != nil, !paused else { return nil }
            paused = true
            return syncService
        }
        lostTouch()
        await running?.stop()
        verification.set(.idle)
    }

    /// After sign-in: chats kept on this phone for a different Vindhu account are removed.
    func forgetOtherAccount(matrixUserId: String) async {
        // "Chats are on another phone" was learned for one account only.
        if signedInMatrixUser != matrixUserId {
            // A chat setup the last account started may still be running: once it's done, what it saved shows below.
            if let pending = clientLock.withLockUnchecked({ clientTask }) { _ = try? await pending.value }
            chatsElsewhere = false
            rateLimitedUntil = .distantPast
            clientLock.withLockUnchecked { nextSetupAt = .distantPast }
            signedInMatrixUser = matrixUserId
        }
        // The recovery key outlives the session (moving chats keeps it), so it's checked on its own:
        // after a move that didn't finish, it can be the only thing left of the last account.
        // A key saved before owners were recorded is only known to be someone else's when another
        // account's session is still here; with no session (a move that didn't finish) it stays.
        // Signing out comes first: a backup still being set up could otherwise save its key after this.
        let savedUser = Self.savedSession()?.userId
        DiscoverFilter.signedIn(as: matrixUserId, last: savedUser)
        if let savedUser, savedUser != matrixUserId { await signOut() }
        // Without a session nothing says whose chats these times are for (a move that didn't finish).
        if savedUser == nil {
            clientLock.withLockUnchecked {
                seen = nil
                Keychain.set(Self.seenName, nil)
            }
        }
        if let saved = ChatPins.saved(), saved.owner != matrixUserId { ChatPins.save(nil) }
        let owner = Keychain.get(Self.recoveryKeyOwnerName)
        if let key = Keychain.get(Self.recoveryKeyName) {
            if owner == nil, savedUser == matrixUserId {
                Self.saveRecoveryKey(key, owner: matrixUserId, unsaved: Keychain.get(Self.recoveryKeyUnsavedName) != nil,
                                     useless: Self.keyIsUseless(for: matrixUserId))
            } else if let owner, owner != matrixUserId {
                Self.saveRecoveryKey(nil, owner: nil)
            } else if owner == nil, let savedUser, savedUser != matrixUserId {
                Self.saveRecoveryKey(nil, owner: nil)
            }
        }
    }

    /// Matrix client-server API: log out a stored session without starting the SDK.
    private func logoutSaved(_ saved: StoredMatrixSession) async throws {
        try checkHomeserver(saved.homeserverUrl)
        guard let base = URL(string: saved.homeserverUrl) else { return }
        var req = URLRequest(url: base.appendingPathComponent("_matrix/client/v3/logout"))
        req.httpMethod = "POST"
        req.setValue("Bearer \(saved.accessToken)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = Data("{}".utf8)
        _ = try await Self.http.data(for: req)
    }

    /// For the few Matrix calls made outside the SDK: no shared cookies, cache or credential
    /// store, the same as APIClient's session.
    private static let http: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 30
        return URLSession(configuration: config)
    }()

    /// Matrix client-server API: removes the chat backup. The SDK only does that for a backup this phone can
    /// open, or with a new identity.
    private func deleteServerBackup(owner: String) async throws {
        guard let saved = Self.savedSession(), saved.userId == owner else { throw ChatSetupError.notSetUp }
        try checkHomeserver(saved.homeserverUrl)
        guard let base = URL(string: saved.homeserverUrl)?.appendingPathComponent("_matrix/client/v3/room_keys/version") else { return }
        func call(_ url: URL, _ method: String) async throws -> (Data, Int) {
            var req = URLRequest(url: url)
            req.httpMethod = method
            req.setValue("Bearer \(saved.accessToken)", forHTTPHeaderField: "Authorization")
            let (data, response) = try await Self.http.data(for: req)
            return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
        }
        struct Newest: Decodable { let version: String }
        // Behind the newest there can be older ones.
        for _ in 0..<10 {
            let (data, status) = try await call(base, "GET")
            if status == 404 { return }
            guard status == 200 else { throw URLError(.badServerResponse) }
            let version = try JSONDecoder().decode(Newest.self, from: data).version
            let (_, gone) = try await call(base.appendingPathComponent(version), "DELETE")
            guard gone == 200 || gone == 404 else { throw URLError(.badServerResponse) }
        }
    }

    /// Matrix client-server API: change password, authenticating with the current one.
    private func changePassword(homeserver: String, accessToken: String, userId: String, current: String, new: String) async throws {
        var req = URLRequest(url: URL(string: homeserver)!.appendingPathComponent("_matrix/client/v3/account/password"))
        req.httpMethod = "POST"
        req.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let body: [String: Any] = [
            "new_password": new,
            "logout_devices": false,
            "auth": [
                "type": "m.login.password",
                "identifier": ["type": "m.id.user", "user": userId],
                "password": current,
            ],
        ]
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (_, response) = try await Self.http.data(for: req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 else { throw ChatSetupError.couldNotSecureAccount(status) }
    }

    private static func randomPassword() -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        precondition(SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess)
        return Data(bytes).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}

/// Receives the SDK's verification events and turns them into `VerificationState`.
private final class VerificationDelegate: SessionVerificationControllerDelegate, @unchecked Sendable {
    private weak var owner: MatrixChatService?

    init(owner: MatrixChatService) { self.owner = owner }

    func didReceiveVerificationRequest(details: SessionVerificationRequestDetails) {
        guard let owner else { return }
        let userId = details.senderProfile.userId
        let flowId = details.flowId
        Task { [weak owner] in await owner?.verificationRequested(by: userId, flowId: flowId) }
    }

    func didAcceptVerificationRequest() {
        guard let owner else { return }
        owner.verification.set(.starting(name: owner.verifyingName))
        // The side that asked starts the emoji exchange once the other side accepts.
        owner.startSasIfWeAsked()
    }

    func didStartSasVerification() {
        guard let owner else { return }
        owner.verification.set(.starting(name: owner.verifyingName))
    }

    func didReceiveVerificationData(data: SessionVerificationData) {
        guard let owner else { return }
        let emoji: [VerificationEmoji]
        switch data {
        case .emojis(let list, _):
            emoji = list.map { VerificationEmoji(symbol: $0.symbol(), description: $0.description()) }
        case .decimals(let values):
            emoji = values.map { VerificationEmoji(symbol: String($0), description: "") }
        }
        owner.verification.set(.compare(name: owner.verifyingName, emoji: emoji))
    }

    func didFail() {
        guard let owner else { return }
        owner.verification.set(.failed(name: owner.verifyingName))
    }

    func didCancel() {
        // Already closed here, by whoever cancelled: nothing to tell them.
        guard let owner, owner.verification.state != .idle else { return }
        owner.verification.set(.cancelled(name: owner.verifyingName, mismatch: owner.saidMismatch))
    }

    func didFinish() {
        guard let owner else { return }
        owner.verification.set(.verified(name: owner.verifyingName))
    }
}

/// Passes security key status changes of a room's members to a closure.
private final class IdentityWatcher: IdentityStatusChangeListener, @unchecked Sendable {
    private let onChange: ([IdentityStatusChange]) -> Void

    init(onChange: @escaping ([IdentityStatusChange]) -> Void) { self.onChange = onChange }

    func call(identityStatusChange: [IdentityStatusChange]) { onChange(identityStatusChange) }
}

/// Passes room changes (membership, member counts) to a closure.
private final class RoomInfoWatcher: RoomInfoListener, @unchecked Sendable {
    private let onChange: (RoomInfo) -> Void

    init(onChange: @escaping (RoomInfo) -> Void) { self.onChange = onChange }

    func call(roomInfo: RoomInfo) { onChange(roomInfo) }
}

/// Told when the server no longer accepts this phone's chat session.
private final class SessionEndWatcher: ClientDelegate, @unchecked Sendable {
    private let onEnd: () -> Void

    init(onEnd: @escaping () -> Void) { self.onEnd = onEnd }

    func didReceiveAuthError(isSoftLogout: Bool) { onEnd() }

    func onBackgroundTaskErrorReport(taskName: String, error: BackgroundTaskFailureReason) {}
}

/// Passes sync service state changes (running, offline, error…) to a closure.
private final class SyncStateWatcher: SyncServiceStateObserver, @unchecked Sendable {
    private let onChange: (SyncServiceState) -> Void

    init(onChange: @escaping (SyncServiceState) -> Void) { self.onChange = onChange }

    func onUpdate(state: SyncServiceState) { onChange(state) }
}

/// Passes the chat list's sync progress to a closure.
private final class RoomListStateWatcher: RoomListServiceStateListener, @unchecked Sendable {
    private let onChange: (RoomListServiceState) -> Void

    init(onChange: @escaping (RoomListServiceState) -> Void) { self.onChange = onChange }

    func onUpdate(state: RoomListServiceState) { onChange(state) }
}

/// Told when a room's send queue stops after a failed send (e.g. offline).
private final class SendQueueWatcher: SendQueueRoomErrorListener, @unchecked Sendable {
    private let onFailure: () -> Void

    init(onFailure: @escaping () -> Void) { self.onFailure = onFailure }

    func onError(roomId: String, error: ClientError) { onFailure() }
}

/// Lets only one "has the match ended?" check run at a time.
private final class CheckFlag: @unchecked Sendable {
    private let lock = NSLock()
    private var running = false

    /// True if the caller may start a check.
    func begin() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if running { return false }
        running = true
        return true
    }

    func end() {
        lock.lock()
        running = false
        lock.unlock()
    }
}

/// `enableRecovery` reports upload progress; nothing shows it.
private final class IgnoreRecoveryProgress: EnableRecoveryProgressListener, @unchecked Sendable {
    func onUpdate(status: EnableRecoveryProgress) {}
}

/// Whether a media source is an encrypted file. Unencrypted media in a chat could only come from
/// a modified app (and the server could read it), so it isn't shown.
private func isEncryptedMedia(_ json: String) -> Bool {
    guard let object = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any] else { return false }
    return object["file"] != nil
}

/// Verification requests etc. arrive as messages with a fallback text meant for other apps.
private func isLeftOut(_ type: MessageType) -> Bool {
    switch type {
    case .other: return true
    case .image(let image): return !isEncryptedMedia(image.source.toJson())
    default: return false
    }
}

/// Applies the SDK's timeline diffs to a local list and publishes chat messages.
private final class TimelineCollector: TimelineListener, @unchecked Sendable {
    private var items: [TimelineItem] = []
    private var shown = 0
    private let lock = NSLock()
    private let allowedSenders: Set<String>
    private let onStartedOver: () -> Void
    private let onChange: ([ChatMessage]) -> Void

    init(allowedSenders: Set<String>, onStartedOver: @escaping () -> Void, onChange: @escaping ([ChatMessage]) -> Void) {
        self.allowedSenders = allowedSenders
        self.onStartedOver = onStartedOver
        self.onChange = onChange
    }

    /// Messages that failed to send, by message id, so they can be retried.
    private var failed: [String: EventOrTransactionId] = [:]
    /// Messages held because the match's security key changed, resent once the user accepts it.
    private var held: [EventOrTransactionId] = []
    /// Written while this phone wasn't signed by its account. The first of them holds back everything after it.
    private var parked: [EventOrTransactionId] = []
    /// Each is tried again once, so one that keeps failing doesn't go round in circles.
    private var parkedTried: [EventOrTransactionId] = []
    /// My messages, by message id, so they can be taken back.
    private var own: [String: EventOrTransactionId] = [:]

    func onUpdate(diff: [TimelineDiff]) {
        lock.lock()
        for d in diff { apply(d) }
        var messages: [ChatMessage] = []
        var nowHeld: [EventOrTransactionId] = []
        var nowParked: [EventOrTransactionId] = []
        var nowOwn: [String: EventOrTransactionId] = [:]
        for item in items {
            guard let m = Self.message(from: item, allowedSenders: allowedSenders) else { continue }
            if m.failed, let event = item.asEvent() { failed[m.id] = event.eventOrTransactionId }
            if m.isOwn, !m.removed, let event = item.asEvent() { nowOwn[m.id] = event.eventOrTransactionId }
            if m.identityChanged, let event = item.asEvent() { nowHeld.append(event.eventOrTransactionId) }
            if m.failed, let event = item.asEvent(), Self.waitedForSigning(event) { nowParked.append(event.eventOrTransactionId) }
            messages.append(m)
        }
        held = nowHeld
        parked = nowParked
        own = nowOwn
        shown = messages.count(where: { !$0.removed })
        lock.unlock()
        onChange(messages)
        let startedOver = diff.contains { d in
            switch d {
            case .clear, .reset: true
            default: false
            }
        }
        if startedOver { onStartedOver() }
    }

    /// How many of the loaded messages the chat shows. Others (stickers, unencrypted photos, unknown kinds) can
    /// be sent by a modified app, and mustn't take the place of the messages before them. Nor may ones taken back.
    var count: Int {
        lock.lock()
        defer { lock.unlock() }
        return shown
    }

    /// The SDK's ids for messages held by an identity change.
    func heldItems() -> [EventOrTransactionId] {
        lock.lock()
        defer { lock.unlock() }
        return held
    }

    /// The SDK's ids for messages written before this phone was signed, each only once.
    func takeParked() -> [EventOrTransactionId] {
        lock.lock()
        defer { lock.unlock() }
        let again = parked.filter { !parkedTried.contains($0) }
        parkedTried += again
        return again
    }

    private static func waitedForSigning(_ event: EventTimelineItem) -> Bool {
        if case .sendingFailed(let error, _) = event.localSendState, case .crossVerificationRequired = error { return true }
        return false
    }

    /// The SDK's id for one of my messages, to take it back.
    func ownItem(_ messageId: String) -> EventOrTransactionId? {
        lock.lock()
        defer { lock.unlock() }
        return own[messageId]
    }

    /// The SDK's id for a failed message, to retry it.
    func failedItem(_ messageId: String) -> EventOrTransactionId? {
        lock.lock()
        defer { lock.unlock() }
        return failed.removeValue(forKey: messageId)
    }

    private func apply(_ d: TimelineDiff) {
        switch d {
        case .append(let values): items.append(contentsOf: values)
        case .clear: items.removeAll()
        case .pushFront(let value): items.insert(value, at: 0)
        case .pushBack(let value): items.append(value)
        case .popFront: if !items.isEmpty { items.removeFirst() }
        case .popBack: if !items.isEmpty { items.removeLast() }
        case .insert(let index, let value): items.insert(value, at: Int(index))
        case .set(let index, let value): items[Int(index)] = value
        case .remove(let index): items.remove(at: Int(index))
        case .truncate(let length): items.removeSubrange(Int(length)...)
        case .reset(let values): items = values
        }
    }

    private static func message(from item: TimelineItem, allowedSenders: Set<String>) -> ChatMessage? {
        guard let event = item.asEvent(), case .msgLike(let content) = event.content else { return nil }
        guard allowedSenders.contains(event.sender) else { return nil }
        var eventId: String?
        if case .eventId(let sent) = event.eventOrTransactionId { eventId = sent }
        // Taken back: there's nothing left that could have been encrypted, so the checks below don't apply.
        if case .redacted = content.kind {
            return .removed(id: item.uniqueId().id, isOwn: event.isOwn, timestamp: Date(timeIntervalSince1970: TimeInterval(event.timestamp) / 1000), eventId: eventId)
        }
        // A message that wasn't encrypted could have been written by the server (or a modified app),
        // and would look like a real one: it isn't shown. Local echoes have no shield.
        var unconfirmedSender = false
        var fromBackup = false
        switch event.lazyProvider.getShields(strict: false) {
        case .red(let code):
            // Encrypted by someone other than the account it claims to be from: not shown either.
            if code == .sentInClear || code == .mismatchedSender { return nil }
            // Any other red shield: from a device the sender never confirmed (or that changed). That
            // can be innocent (a new phone still settling in) but could also be a device someone else added.
            // That goes for my own account too: what this phone sent itself never gets one.
            unconfirmedSender = true
        case .grey:
            // The key came from the chat backup, which doesn't prove who made it. Normal after moving
            // phones, but the server could also put a key of its own in there.
            fromBackup = true
        default:
            break
        }
        let id = item.uniqueId().id
        let date = Date(timeIntervalSince1970: TimeInterval(event.timestamp) / 1000)
        switch content.kind {
        case .message(let message):
            var leftOut = isLeftOut(message.msgType)
            // Our own photo, while it uploads, points at a local copy: only what came back from
            // the server is checked.
            if case .image = message.msgType, event.localSendState != nil { leftOut = false }
            if leftOut {
                // Changed into something the chat leaves out, by a modified app: it was there, so it doesn't just vanish.
                if message.isEdited { return .removed(id: id, isOwn: event.isOwn, timestamp: date, eventId: eventId) }
                return nil
            }
            var pending = false
            var failed = false
            var identityChanged = false
            switch event.localSendState {
            case .some(.notSentYet):
                pending = true
            case .some(.sendingFailed(let error, _)):
                if case .identityViolations = error { identityChanged = true } else { failed = true }
            default:
                break
            }
            var photo: ChatPhoto?
            if case .image(let image) = message.msgType {
                // Only what's surely my own: a preview from a modified app could be another picture than the photo.
                let thumbnail = event.isOwn && !unconfirmedSender && !fromBackup ? image.info?.thumbnailSource?.toJson() : nil
                photo = ChatPhoto(
                    source: image.source.toJson(),
                    thumbnail: thumbnail.flatMap { isEncryptedMedia($0) ? $0 : nil },
                    width: Int(image.info?.width ?? 0),
                    height: Int(image.info?.height ?? 0)
                )
            }
            // Never content.inReplyTo: the server can add that to any message.
            var replyTo: String?
            if case .text(let text) = message.msgType { replyTo = ChatMessage.mark(html: text.formatted?.body) }
            return ChatMessage(id: id, body: photo == nil ? message.body : "Photo", isOwn: event.isOwn, timestamp: date,
                               pending: pending, failed: failed, identityChanged: identityChanged, photo: photo,
                               unconfirmedSender: unconfirmedSender, fromBackup: fromBackup, edited: message.isEdited,
                               eventId: eventId, replyTo: replyTo)
        case .unableToDecrypt:
            return ChatMessage(id: id, body: "", isOwn: event.isOwn, timestamp: date, undecryptable: true, eventId: eventId)
        default:
            return nil
        }
    }
}

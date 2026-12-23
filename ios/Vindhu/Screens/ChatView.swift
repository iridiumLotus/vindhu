import PhotosUI
import SwiftUI

/// Longest report description the API accepts.
private let reportDetailsMax = 2000

struct ChatView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dismiss) private var dismiss
    var match: Match
    var autoVerify = false

    @State private var verified = false
    @State private var messages: [ChatMessage] = []
    @State private var draft = ""
    @State private var error: String?
    /// Opening the chat failed (offline, server down): offered again with Try again.
    @State private var openError: String?
    /// The chat isn't one the app will use (see ChatRoomError.untrusted): it can only be reported or left.
    @State private var untrusted = false
    @State private var untrustedShown = false
    @State private var reporting = false
    @State private var reportBusy = false
    @State private var reportError: String?
    @State private var reportThanks = false
    @State private var askMove = false
    @State private var moving = false
    @State private var needsSignIn = false
    @State private var ended = false
    @State private var showEnded = false
    @State private var reload = 0
    // Hidden names: either person can share theirs; a hidden name shows once both have shared.
    @State private var sharedNow = false
    @State private var myNameHidden = false
    @State private var nameShared = false
    /// Nil until known: right after opening a first chat, this phone's own chat is still being set up.
    @State private var theyHaveChat: Bool?
    /// Their security key changed and the user hasn't checked with them yet: sending is held.
    private var keyHold: Bool { model.chat.keyChanges.matchIds.contains(match.id) }
    @State private var confirmUnmatch = false
    @State private var confirmBlock = false
    /// The match as the server sees it now: the other person can share their name while this chat is open.
    @State private var live: Match?
    // The system photo picker: Vindhu gets only the photo picked, and needs no photo library permission.
    @State private var pickedPhoto: PhotosPickerItem?
    @State private var preparingPhoto = false
    @State private var viewing: ChatPhoto?

    private var current: Match { live ?? match }
    private var sharedByMe: Bool { current.nameSharedByMe || sharedNow }

    private func refreshMatch() async {
        if let m = try? await model.repository.matches().first(where: { $0.id == match.id }) { live = m }
    }

    /// The line about hidden names, or nil when nobody hides theirs.
    private var nameHint: String? {
        let theyHide = current.profile.nameHidden, sharedByThem = current.nameSharedByThem
        switch (theyHide, myNameHidden) {
        case (false, false):
            return nil
        case (true, true):
            if !sharedByMe && sharedByThem { return "They've shared their name. Share yours from the ⋯ menu to see it." }
            if !sharedByMe { return "Names are hidden. Share yours from the ⋯ menu when you're ready." }
            return sharedByThem ? "You've both shared your names." : "You shared your name. Theirs shows once they share it too."
        case (true, false):
            // Only they hide theirs: it shows as soon as they share it.
            return sharedByThem ? "They've shared their name with you." : "They keep their name hidden for now. It shows once they share it."
        case (false, true):
            return sharedByMe ? "You've shared your name." : "Your name is hidden. Share it from the ⋯ menu when you're ready."
        }
    }

    /// What the "Name shared" alert says, depending on whether their name is hidden and already shared.
    private var nameSharedMessage: String {
        if !current.profile.nameHidden { return "\(current.profile.displayName) can now see your name." }
        if current.nameSharedByThem { return "You've both shared your names." }
        return "Your name will show once they share theirs too."
    }

    // Split into parts: one long modifier chain was too much for the Swift type checker.
    var body: some View {
        resultDialogs(actionDialogs(backgroundWork(scaffold)))
            .hiddenWhenInactive()
    }

    private var scaffold: some View {
        ScrollView {
            LazyVStack(spacing: 8) {
                VStack(spacing: 6) {
                    EncryptedBadge(text: "Messages are end-to-end encrypted. Vindhu can't read them.")
                    // Encryption only keeps others out if this really is the match's phone.
                    if !verified && !ended {
                        Text("To be sure it's really \(current.profile.displayName)'s phone, verify them from the menu and compare emojis.")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                            .padding(.horizontal, 24)
                    }
                    if let nameHint {
                        Text(nameHint)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 24)
                    }
                }
                .multilineTextAlignment(.center)
                .padding(.bottom, 12)
                ForEach(Array(messages.enumerated()), id: \.element.id) { i, m in
                    // One note under each run of restored messages, not one per message.
                    let nextRestored = i + 1 < messages.count && messages[i + 1].fromBackup
                    bubble(m, backupNote: m.fromBackup && !nextRestored)
                }
                if preparingPhoto {
                    Text("Preparing photo…")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
        }
        .defaultScrollAnchor(.bottom)
        .scrollDismissesKeyboard(.interactively)
        .scrollEdgeEffectStyle(.soft, for: .all)
        .appBackground()
        .overlay { if moving { ProgressView() } }
        .safeAreaInset(edge: .bottom) { composer }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { toolbarContent }
        .toolbar(.hidden, for: .tabBar)
        .onChange(of: pickedPhoto) { _, item in
            guard let item else { return }
            pickedPhoto = nil
            sendPhoto(item)
        }
        .fullScreenCover(item: $viewing) { PhotoViewer(photo: $0).environment(model) }
    }

    @ToolbarContentBuilder
    private var toolbarContent: some ToolbarContent {
            ToolbarItem(placement: .principal) {
                HStack(spacing: 10) {
                    Avatar(seed: match.profile.id, art: match.profile.art, hue: match.profile.artHue, size: 34)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(current.profile.displayName).font(.headline)
                        VerifiedBadge(verified: verified)
                    }
                }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    if !verified && !ended {
                        Button("Verify \(match.profile.displayName)", systemImage: "checkmark.shield") {
                            Task { await model.chat.startVerification(with: match) }
                        }
                    }
                    // Only my own hidden name can be shared, and only once.
                    if myNameHidden && !sharedByMe && !ended {
                        Button("Share my name", systemImage: "person.text.rectangle") {
                            Task {
                                do {
                                    try await model.repository.shareName(match.id)
                                    sharedNow = true
                                    await refreshMatch()
                                    nameShared = true
                                } catch {
                                    self.error = friendlyMessage(error, fallback: "Couldn't share your name. Try again.")
                                }
                            }
                        }
                    }
                    Button("Report", systemImage: "flag") { reportError = nil; reporting = true }
                    if !ended {
                        Button("Unmatch", systemImage: "heart.slash") { confirmUnmatch = true }
                    }
                    Button("Block", systemImage: "hand.raised", role: .destructive) { confirmBlock = true }
                } label: {
                    Image(systemName: "ellipsis")
                }
            }
    }

    private func backgroundWork<V: View>(_ content: V) -> some View {
        content
        .task(id: match.id) {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(20))
                await refreshMatch()
            }
        }
        .task(id: "\(model.chat.verification.state)-\(model.chat.backup.status)-\(keyHold)") {
            // A changed key is no longer the one that was verified.
            if keyHold { verified = false }
            // Right after a verification or a restore the signature can take a few seconds to arrive.
            // (Only reads what's on this phone: it never sets chat up or asks the API for anything.)
            for _ in 0..<6 {
                verified = await model.chat.isVerified(match)
                if verified { break }
                try? await Task.sleep(for: .seconds(2))
            }
        }
        .task(id: match.id) {
            // Hold the composer until the match has opened chat (their phone has no keys before that).
            while !Task.isCancelled {
                theyHaveChat = await model.chat.matchHasChat(match)
                if theyHaveChat == true { break }
                try? await Task.sleep(for: .seconds(theyHaveChat == nil ? 1 : 5))
            }
        }
        .task { myNameHidden = (try? await model.repository.me())?.profile?.nameHidden == true }
        .task { if autoVerify { await model.chat.startVerification(with: match) } }
        .task(id: "\(match.id)-\(reload)") {
            do {
                for try await list in model.chat.messages(for: match) {
                    withAnimation(.snappy) { messages = list }
                }
            } catch ChatSetupError.onAnotherPhone {
                askMove = true
            } catch ChatSetupError.freshSignInRequired {
                needsSignIn = true
            } catch ChatRoomError.ended {
                chatEnded()
            } catch ChatRoomError.untrusted {
                untrusted = true
                untrustedShown = true
            } catch is CancellationError {
                // The view went away.
            } catch {
                openError = friendlyMessage(error, fallback: "Couldn't open this chat. Check your connection and try again.")
            }
        }
        // Opens by itself once the connection is back.
        .onChange(of: NetworkMonitor.shared.isOnline) { _, online in
            if online && openError != nil {
                openError = nil
                reload += 1
            }
        }
    }

    private var openErrorShown: Binding<Bool> {
        Binding(get: { openError != nil }, set: { if !$0 { openError = nil } })
    }

    private var errorShown: Binding<Bool> {
        Binding(get: { error != nil }, set: { if !$0 { error = nil } })
    }

    private var reportCandidates: [ChatMessage] {
        Array(messages.filter { !$0.pending && !$0.failed && !$0.undecryptable && !$0.identityChanged }.suffix(20))
    }

    /// Questions before an action: moving chats, signing in again, unmatching, blocking.
    private func actionDialogs<V: View>(_ content: V) -> some View {
        content
        .alert("Move chats to this phone?", isPresented: $askMove) {
            Button("Move here") { moveHere() }
            Button("Not now", role: .cancel) { dismiss() }
        } message: {
            Text("Your chats are set up on another phone. Moving them signs that phone out of chats. With your recovery key, your earlier chats come with you and your matches see no change.")
        }
        .alert("Sign in again", isPresented: $needsSignIn) {
            Button("Sign in again") { model.signInAgain() }
            Button("Not now", role: .cancel) { dismiss() }
        } message: {
            Text("For your safety, moving chats needs a recent sign-in. Sign in again with your email, then open this chat and tap Move here. Nothing on this phone is deleted.")
        }
        .alert("This chat has ended", isPresented: $showEnded) {
            Button("OK") { dismiss() }
        } message: {
            Text("\(match.profile.displayName) is no longer your match, so the chat is closed.")
        }
        .alert("Unmatch \(match.profile.displayName)?", isPresented: $confirmUnmatch) {
            Button("Unmatch", role: .destructive) {
                Task {
                    do {
                        try await model.repository.unmatch(match.id)
                        dismiss()
                    } catch {
                        self.error = friendlyMessage(error, fallback: "Couldn't unmatch. Try again.")
                    }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This chat closes for both of you and can't be reopened. You can still see each other in Discover.")
        }
        .alert("Block \(match.profile.displayName)?", isPresented: $confirmBlock) {
            Button("Block", role: .destructive) {
                Task {
                    do {
                        try await model.repository.block(match.profile.id)
                        dismiss()
                    } catch {
                        self.error = friendlyMessage(error, fallback: "Couldn't block. Try again.")
                    }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("The chat closes, and you won't see each other in Vindhu again. This can't be undone.")
        }
    }

    /// Results and errors, plus the report form.
    private func resultDialogs<V: View>(_ content: V) -> some View {
        content
        .alert("Name shared", isPresented: $nameShared) {
            Button("OK") {}
        } message: {
            Text(nameSharedMessage)
        }
        .alert("Report sent", isPresented: $reportThanks) {
            Button("OK") { if untrusted { dismiss() } }
        } message: {
            Text("Thanks. We'll review this report.")
        }
        .alert("Chat", isPresented: openErrorShown) {
            Button("Try again") { openError = nil; reload += 1 }
            Button("Back", role: .cancel) { openError = nil; dismiss() }
        } message: { Text(openError ?? "") }
        .alert("Chat", isPresented: $untrustedShown) {
            Button("Report") { reportError = nil; reporting = true }
            Button("Back", role: .cancel) { dismiss() }
        } message: { Text("Something is wrong with this chat, so Vindhu won't use it. Please report it.") }
        .alert("Chat", isPresented: errorShown) {
            Button("OK") { error = nil }
        } message: { Text(error ?? "") }
        .sheet(isPresented: $reporting, onDismiss: { if untrusted && !reportThanks { untrustedShown = true } }) {
            // Only real, readable messages can be shared, and nothing is shared unless picked.
            ReportSheet(
                name: match.profile.displayName,
                candidates: reportCandidates,
                busy: reportBusy,
                error: reportError,
                onSend: { reason, details, picked in report(reason, details: details, evidence: picked) },
                onCancel: { reporting = false }
            )
            .presentationDetents([.medium, .large])
            .interactiveDismissDisabled(reportBusy)
            // It lists decrypted messages: covered in the app switcher, like the chat itself.
            .hiddenWhenInactive()
        }
    }

    /// Shown when sending is held because the match's security key changed. Usually that means
    /// they moved to a new phone; it could also mean someone else got into their account.
    private var identityBanner: some View {
        VStack(alignment: .leading, spacing: 6) {
            Label("\(match.profile.displayName)'s security key changed", systemImage: "exclamationmark.shield.fill")
                .labelStyle(.titleAndIcon)
                .font(.subheadline.weight(.semibold))
            Text("This usually means they moved to a new phone. Check with them by call or in person before you continue. Your messages are held until then.")
                .font(.footnote)
                .foregroundStyle(.secondary)
            Button {
                Task {
                    do {
                        try await model.chat.trustNewIdentity(of: match)
                    } catch ChatRoomError.ended {
                        chatEnded()
                    } catch {
                        self.error = friendlyMessage(error, fallback: "Couldn't update \(match.profile.displayName)'s security key.")
                    }
                }
            } label: {
                Text("I checked, send my messages").font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .buttonBorderShape(.capsule)
            .padding(.top, 4)
        }
        .padding(16)
        .background(.red.opacity(0.08), in: .rect(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(.red.opacity(0.3)))
    }

    private var composer: some View {
        VStack(spacing: 8) {
        if ended {
            Text("This chat has ended. \(match.profile.displayName) is no longer your match.")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .surface(16)
        } else {
        if keyHold || messages.contains(where: \.identityChanged) { identityBanner }
        if theyHaveChat == false {
            Text("\(match.profile.displayName) hasn't opened their chats yet. You can send your first message once they do, so it's encrypted for their phone.")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .surface(16)
        }
        GlassEffectContainer(spacing: 10) {
            HStack(alignment: .bottom, spacing: 10) {
                PhotosPicker(selection: $pickedPhoto, matching: .images) {
                    Image(systemName: "photo.badge.plus").font(.headline).frame(width: 34, height: 34)
                }
                .buttonStyle(.glass)
                .buttonBorderShape(.circle)
                .disabled(theyHaveChat != true || keyHold || preparingPhoto)
                .accessibilityLabel("Send a photo")
                // Grows to about six lines, then scrolls.
                TextField("Message", text: $draft, axis: .vertical)
                    .lineLimit(1...6)
                    .padding(.horizontal, 18)
                    .padding(.vertical, 12)
                    .glassEffect(.regular.interactive(), in: .rect(cornerRadius: 24))
                Button {
                    send()
                } label: {
                    Image(systemName: "arrow.up").font(.headline).frame(width: 34, height: 34)
                }
                .buttonStyle(.glassProminent)
                .buttonBorderShape(.circle)
                .tint(Palette.tint)
                .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || theyHaveChat != true || keyHold)
                .accessibilityLabel("Send")
            }
        }
        }
        }
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
    }

    @ViewBuilder
    private func bubble(_ m: ChatMessage, backupNote: Bool) -> some View {
        if m.unconfirmedSender || backupNote {
            VStack(alignment: m.isOwn ? .trailing : .leading, spacing: 4) {
                bubbleBody(m)
                Text(m.unconfirmedSender
                    ? (m.isOwn
                        ? "⚠ Couldn't confirm this came from your phone. If you didn't write it, tell them."
                        : "⚠ Couldn't confirm this came from their phone. Check with them before you trust it.")
                    : "Restored from your chat backup, so the sender can't be confirmed.")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(m.isOwn ? .trailing : .leading)
                    .padding(m.isOwn ? .trailing : .leading, 6)
                    .padding(m.isOwn ? .leading : .trailing, 60)
            }
        } else {
            bubbleBody(m)
        }
    }

    @ViewBuilder
    private func bubbleBody(_ m: ChatMessage) -> some View {
        let text = m.undecryptable ? "🔒 Waiting for this message's key…" : m.body
        HStack {
            if m.isOwn { Spacer(minLength: 60) }
            if let photo = m.photo, !m.undecryptable {
                PhotoBubble(message: m, photo: photo, status: sendStatus(m)) {
                    if m.failed { retry(m) } else { viewing = photo }
                }
            } else if m.isOwn {
                VStack(alignment: .trailing, spacing: 2) {
                    Text(text)
                        .foregroundStyle(Palette.of(scheme).onAccent.opacity(m.pending || m.failed || m.identityChanged ? 0.7 : 1))
                    if let status = sendStatus(m) {
                        Text(status).font(.caption2).foregroundStyle(Palette.of(scheme).onAccent.opacity(0.8))
                    }
                }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                    .background(
                        Palette.of(scheme).accent,
                        in: UnevenRoundedRectangle(topLeadingRadius: 18, bottomLeadingRadius: 18, bottomTrailingRadius: 6, topTrailingRadius: 18)
                    )
                    // A failed message is tapped to try again.
                    .onTapGesture { if m.failed { retry(m) } }
                    .accessibilityAddTraits(m.failed ? .isButton : [])
                    .accessibilityHint(m.failed ? "Tries sending again" : "")
            } else {
                Text(text)
                    .italic(m.undecryptable)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                    .background(
                        Palette.of(scheme).raised,
                        in: UnevenRoundedRectangle(topLeadingRadius: 18, bottomLeadingRadius: 6, bottomTrailingRadius: 18, topTrailingRadius: 18)
                    )
            }
            if !m.isOwn { Spacer(minLength: 60) }
        }
    }

    private func sendStatus(_ m: ChatMessage) -> String? {
        if m.identityChanged { return "Held · not sent" }
        if m.failed { return "Not sent · tap to retry" }
        if m.pending { return "Sending…" }
        return nil
    }

    private func chatEnded() {
        ended = true
        showEnded = true
    }

    /// One tap, one request: asks the API to move the chat account here.
    private func moveHere() {
        moving = true
        Task {
            defer { moving = false }
            do {
                try await model.chat.moveChatsToThisPhone()
                reload += 1
            } catch ChatSetupError.freshSignInRequired {
                needsSignIn = true
            } catch {
                self.error = friendlyMessage(error, fallback: "Couldn't move your chats. Try again.")
            }
        }
    }

    private func retry(_ m: ChatMessage) {
        Task {
            do {
                try await model.chat.retrySend(m.id, in: match)
            } catch {
                self.error = friendlyMessage(error, fallback: "Couldn't send it. Check your connection and try again.")
            }
        }
    }

    private func send() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, theyHaveChat == true, !keyHold, !ended else { return }
        draft = ""
        Task {
            do {
                try await model.chat.send(text, to: match)
            } catch ChatRoomError.ended {
                chatEnded()
            } catch {
                // Nothing was queued: give the text back so it isn't lost.
                if draft.isEmpty { draft = text }
                self.error = friendlyMessage(error, fallback: "Message not sent. Check your connection and try again.")
            }
        }
    }

    private func sendPhoto(_ item: PhotosPickerItem) {
        guard theyHaveChat == true, !keyHold, !ended else { return }
        preparingPhoto = true
        Task {
            let prepared: PreparedPhoto
            do {
                guard let data = try await item.loadTransferable(type: Data.self) else { throw PhotoError.unreadable }
                prepared = try await preparePhoto(data)
                // "Preparing" covers only the resize: once sending starts, the photo shows as "Sending…".
                preparingPhoto = false
            } catch {
                preparingPhoto = false
                self.error = friendlyMessage(error, fallback: "Couldn't open that photo. Try another one.")
                return
            }
            do {
                try await model.chat.sendPhoto(prepared, to: match)
            } catch ChatRoomError.ended {
                chatEnded()
            } catch {
                self.error = friendlyMessage(error, fallback: "Photo not sent. Check your connection and try again.")
            }
        }
    }

    private func report(_ reason: ReportReason, details: String, evidence: [ChatMessage]) {
        reportBusy = true
        reportError = nil
        Task {
            defer { reportBusy = false }
            do {
                try await model.repository.report(match.profile.id, reason: reason, details: details, evidence: evidence)
                reporting = false
                reportThanks = true
            } catch {
                reportError = friendlyMessage(error, fallback: "Couldn't send your report. Check your connection and try again.")
            }
        }
    }
}

/// Report a match: pick a reason, describe it, and optionally tick messages to share with the safety team.
private struct ReportSheet: View {
    var name: String
    var candidates: [ChatMessage]
    var busy: Bool
    var error: String?
    var onSend: (ReportReason, String, [ChatMessage]) -> Void
    var onCancel: () -> Void
    @State private var reason: ReportReason = .harassment
    @State private var details = ""
    // Evidence is opt-in: nothing is ticked until the user picks it.
    @State private var picked: Set<String> = []
    @Environment(\.colorScheme) private var scheme

    private var trimmedDetails: String { details.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var detailsRequired: Bool { reason == .other }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Text("Report \(name)").font(.title2.weight(.semibold))
                Picker("Reason", selection: $reason) {
                    ForEach(ReportReason.allCases) { Text($0.label).tag($0) }
                }
                .pickerStyle(.menu)
                TextField(detailsRequired ? "What happened" : "Details (optional)", text: $details, axis: .vertical)
                    .lineLimit(3...6)
                    .fieldStyle()
                    .onChange(of: details) { _, v in
                        if v.count > reportDetailsMax { details = String(v.prefix(reportDetailsMax)) }
                    }
                VStack(alignment: .leading, spacing: 6) {
                    Text("Share messages (optional)").font(.headline)
                    Text("Chats are encrypted, so moderators only see the messages you tick here.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
                if candidates.isEmpty {
                    Text("No messages to share.").font(.footnote).foregroundStyle(.secondary)
                }
                ForEach(candidates.reversed()) { m in
                    Button {
                        if picked.contains(m.id) { picked.remove(m.id) } else { picked.insert(m.id) }
                    } label: {
                        HStack(alignment: .top, spacing: 12) {
                            Image(systemName: picked.contains(m.id) ? "checkmark.circle.fill" : "circle")
                                .font(.title3)
                                .foregroundStyle(picked.contains(m.id) ? Palette.of(scheme).accent : .secondary)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(m.isOwn ? "You" : name).font(.caption).foregroundStyle(.secondary)
                                // A photo itself is never shared with moderators, only the fact that one was sent.
                                Text(m.photo != nil ? "📷 Photo" : m.body).font(.subheadline).lineLimit(3)
                            }
                            Spacer(minLength: 0)
                        }
                        .multilineTextAlignment(.leading)
                        .padding(12)
                        .surface(12)
                    }
                    .buttonStyle(.plain)
                }
                if let error {
                    Text(error).font(.footnote).foregroundStyle(.red)
                }
                Button {
                    onSend(reason, trimmedDetails, candidates.filter { picked.contains($0.id) })
                } label: {
                    Text(busy ? "Sending…" : "Send report").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
                }
                .buttonStyle(.primary)
                .disabled(busy || (detailsRequired && trimmedDetails.isEmpty))
                Button(action: onCancel) {
                    Text("Cancel").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
                }
                .buttonStyle(.bordered)
                .buttonBorderShape(.capsule)
                .disabled(busy)
            }
            .padding(24)
        }
    }
}

extension ChatPhoto: Identifiable {
    var id: String { source }
}

/// A chat photo (or its thumbnail), decrypted on the phone and kept in memory only.
private struct ChatPhotoImage: View {
    @Environment(AppModel.self) private var model
    var photo: ChatPhoto
    var thumbnail: Bool
    var contentMode: ContentMode
    /// Shown while loading; the viewer puts the thumbnail underneath instead.
    var showsProgress = true
    @State private var image: UIImage?
    @State private var failed = false

    private var key: String { (thumbnail ? photo.thumbnail ?? photo.source : photo.source) + (thumbnail ? "#t" : "") }

    var body: some View {
        ZStack {
            if let image {
                Image(uiImage: image).resizable().aspectRatio(contentMode: contentMode)
            } else if failed {
                Image(systemName: "photo.badge.exclamationmark")
                    .font(.title2)
                    .foregroundStyle(.secondary)
                    .accessibilityLabel("Photo couldn't be opened")
            } else if showsProgress {
                ProgressView()
            }
        }
        .task(id: key) {
            if let cached = PhotoMemory.get(key) { image = cached; return }
            guard let data = try? await model.chat.photoData(photo, thumbnail: thumbnail),
                  let decoded = await Task.detached(operation: { displayImage(data) }).value
            else { failed = true; return }
            PhotoMemory.set(key, decoded)
            image = decoded
        }
    }
}

private struct PhotoBubble: View {
    @Environment(\.colorScheme) private var scheme
    var message: ChatMessage
    var photo: ChatPhoto
    var status: String?
    var onTap: () -> Void

    /// Keeps the photo's shape, within sensible limits, so very tall or wide photos don't take over the chat.
    private var ratio: CGFloat {
        guard photo.width > 0, photo.height > 0 else { return 1 }
        return min(max(CGFloat(photo.width) / CGFloat(photo.height), 0.6), 1.8)
    }

    private var shape: UnevenRoundedRectangle {
        message.isOwn
            ? UnevenRoundedRectangle(topLeadingRadius: 18, bottomLeadingRadius: 18, bottomTrailingRadius: 6, topTrailingRadius: 18)
            : UnevenRoundedRectangle(topLeadingRadius: 18, bottomLeadingRadius: 6, bottomTrailingRadius: 18, topTrailingRadius: 18)
    }

    var body: some View {
        Button(action: onTap) {
            Color.clear
                .frame(width: 240, height: 240 / ratio)
                .overlay { ChatPhotoImage(photo: photo, thumbnail: true, contentMode: .fill) }
                .background(message.isOwn ? Palette.of(scheme).accent : Palette.of(scheme).raised)
                .clipShape(shape)
                .overlay(alignment: .bottomTrailing) {
                    if let status {
                        Text(status)
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(.black.opacity(0.5), in: .capsule)
                            .padding(8)
                    }
                }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(message.failed ? "Photo, not sent" : "Photo")
        .accessibilityHint(message.failed ? "Tries sending again" : "Opens the photo")
    }
}

/// A photo full screen, pinch to zoom. There's deliberately no save or share.
private struct PhotoViewer: View {
    @Environment(\.dismiss) private var dismiss
    var photo: ChatPhoto
    @State private var scale: CGFloat = 1
    @State private var lastScale: CGFloat = 1

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            ZStack {
                ChatPhotoImage(photo: photo, thumbnail: true, contentMode: .fit, showsProgress: false)
                ChatPhotoImage(photo: photo, thumbnail: false, contentMode: .fit)
            }
            .scaleEffect(scale)
            .gesture(
                MagnifyGesture()
                    .onChanged { scale = min(max(lastScale * $0.magnification, 1), 5) }
                    .onEnded { _ in lastScale = scale }
            )
            .onTapGesture(count: 2) {
                withAnimation(.snappy) { scale = 1; lastScale = 1 }
            }
        }
        .overlay(alignment: .topTrailing) {
            Button { dismiss() } label: {
                Image(systemName: "xmark").font(.headline).frame(width: 34, height: 34)
            }
            .buttonStyle(.glass)
            .buttonBorderShape(.circle)
            .accessibilityLabel("Close")
            .padding(16)
        }
        .hiddenWhenInactive()
        .preferredColorScheme(.dark)
    }
}

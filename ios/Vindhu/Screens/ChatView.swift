import PhotosUI
import SwiftUI

struct ChatView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dismiss) private var dismiss
    @Environment(\.viewer) private var viewer
    var match: Match
    var autoVerify = false
    /// The match is over (unmatched or blocked here).
    var onLeftMatch: () -> Void = {}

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
    /// What to tell the user after a report, and whether they were blocked too.
    @State private var reportThanks: String?
    @State private var reportBlocked = false
    @State private var aboutCheck = false
    @State private var seeProfile = false
    /// Their profile is up, until it has gone completely.
    @State private var profileOpen = false
    /// The report form is up, until it has gone completely.
    @State private var reportOpen = false
    @State private var askMove = false
    /// A photo or the note about the ID check is up, over the chat.
    @State private var coverOpen = false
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
    /// The `mark` of the message I'm answering: kept with the draft, and gone if it's changed or taken back.
    @State private var replyTo: String?
    @FocusState private var writing: Bool
    @State private var answers = Answers()
    /// My message that was held down, to take it back.
    @State private var unsending: ChatMessage?
    @State private var removing: Set<String> = []
    /// Long messages that are shown whole, by id.
    @State private var whole: Set<String> = []
    /// My own photos on screen, by message id: the copy shown while it was sent goes once it's sent or deleted.
    @State private var myPhotos: [String: ChatPhoto] = [:]
    /// What could be added to the report when it was opened: taking a message back now doesn't take it out.
    @State private var reportable: [ChatMessage] = []
    /// Messages up to this moment join the open report (see `addToReport`).
    @State private var reportUntil = Date.distantFuture
    @State private var loadingEarlier = false
    /// Couldn't load them, said on the open report.
    @State private var earlierError: String?
    /// Where to stay when earlier messages come in above: the message that was the first.
    @State private var stayAt: String?
    /// Scrolled to the newest message.
    @State private var atEnd = true
    /// A finger is moving the list, or it's still rolling from that.
    @State private var byHand = false
    /// New messages scroll into view, unless they're reading earlier ones.
    @State private var following = true
    /// When something last moved the list by itself: a tap meant for what was there could land on a hidden photo.
    @State private var movedAt: TimeInterval = 0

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
        resultDialogs(actionDialogs(backgroundWork(remembering(profileOver(scaffold)))))
            .hiddenWhenInactive()
    }

    /// Keeps the text typed so far while the app runs, and notes what has been read.
    private func remembering<V: View>(_ content: V) -> some View {
        content
            .onAppear {
                if draft.isEmpty { draft = model.chat.activity.drafts[match.id] ?? "" }
                if replyTo == nil { replyTo = model.chat.activity.replies[match.id] }
                model.chat.backup.chatOpen = true
            }
            .onDisappear { model.chat.backup.chatOpen = false }
            .onChange(of: model.chat.activity.unsent[match.id], initial: true) { _, back in takeBack(back) }
            .onChange(of: draft) { _, text in
                model.chat.activity.drafts[match.id] = text.isBlank ? nil : text
            }
            .onChange(of: replyTo) { _, mark in
                model.chat.activity.replies[match.id] = mark
                if ChatMessage.changed(since: mark, in: messages) { replyTo = nil }
            }
            .onChange(of: messages) { _, now in
                movedAt = ProcessInfo.processInfo.systemUptime
                if ChatMessage.changed(since: replyTo, in: now) { replyTo = nil }
            }
            .onChange(of: messages.last(where: { !$0.isOwn })?.timestamp) { _, newest in
                if let newest { Task { await model.chat.markSeen(match, at: newest) } }
            }
    }

    private var hasEarlier: Bool { model.chat.activity.earlier.contains(match.id) }

    private func loadEarlier() {
        guard !loadingEarlier else { return }
        loadingEarlier = true
        earlierError = nil
        // The report is over the chat, which stays where it is.
        if !reporting { following = false }
        let first = messages.first?.id
        Task {
            do {
                try await model.chat.loadEarlier(match)
            } catch {
                let why = friendlyMessage(error, fallback: "Couldn't load earlier messages. Check your connection and try again.")
                // An alert here would be under the open report.
                if reporting { earlierError = why } else { self.error = why }
            }
            // They reach the list a moment later. A few may have come before it failed.
            for _ in 0..<20 where messages.first?.id == first { try? await Task.sleep(for: .milliseconds(50)) }
            if !reporting, messages.first?.id != first { stayAt = first }
            loadingEarlier = false
            // Nothing below, once the list has moved: new messages are followed again.
            try? await Task.sleep(for: .milliseconds(150))
            if atEnd { following = true }
        }
    }

    private var earlierButton: some View {
        Button(loadingEarlier ? "Loading earlier messages…" : "Show earlier messages", action: loadEarlier)
            .font(.footnote.weight(.medium))
            .frame(maxWidth: .infinity, minHeight: 44)
            .disabled(loadingEarlier)
    }

    /// Marks the end of the list, to scroll to.
    private static let listEnd = "end"

    private var scaffold: some View {
        ScrollViewReader { scroller in
            messageList
                .onChange(of: stayAt) { _, id in
                    guard let id else { return }
                    movedAt = ProcessInfo.processInfo.systemUptime
                    scroller.scrollTo(id, anchor: .top)
                    stayAt = nil
                }
                // My own message always comes into view, theirs unless I'm reading earlier ones.
                .onChange(of: messages.last?.id) { old, new in
                    if messages.last?.isOwn == true { following = true }
                    guard new != nil, old == nil || following else { return }
                    withAnimation(old == nil ? nil : .snappy) { scroller.scrollTo(Self.listEnd, anchor: .bottom) }
                }
                // Photos can get their height a moment later, the keyboard takes some away, and the bar at the top
                // shrinks while the chat slides in, which stops a scroll halfway.
                .onScrollGeometryChange(for: [CGFloat].self) { [$0.contentSize.height, $0.containerSize.height, $0.contentInsets.top, $0.contentInsets.bottom] } action: { _, _ in
                    movedAt = ProcessInfo.processInfo.systemUptime
                    if following { scroller.scrollTo(Self.listEnd, anchor: .bottom) }
                }
        }
    }

    private var messageList: some View {
        ScrollView {
            // Not a lazy stack: that one, anchored to the end, could lay itself out forever after a message was
            // sent, and didn't open at the newest message. Only what's loaded is in it (see `loadEarlier`).
            VStack(spacing: 8) {
                VStack(spacing: 6) {
                    if !ended { safetyNote }
                    EncryptedBadge(text: "Messages are end-to-end encrypted. Vindhu can't read them.")
                    // Encryption only keeps others out if this really is the match's phone.
                    if !verified && !ended && theyHaveChat == true {
                        Text("To be sure nobody is listening in, tap Check chat security in the ⋯ menu and compare emoji with \(current.profile.displayName).")
                            .font(.caption)
                            .foregroundStyle(Palette.muted)
                            .multilineTextAlignment(.center)
                            .padding(.horizontal, 24)
                    }
                    if let nameHint {
                        Text(nameHint)
                            .font(.caption)
                            .foregroundStyle(Palette.muted)
                            .padding(.horizontal, 24)
                    }
                    QuestionNote(who: "\(current.profile.displayName) asked you", question: current.theirQuestion, plain: true).padding(.top, 8)
                    QuestionNote(who: "You asked", question: current.myQuestion, plain: true).padding(.top, 8)
                }
                .multilineTextAlignment(.center)
                .padding(.bottom, 12)
                if hasEarlier { earlierButton }
                ForEach(Array(messages.enumerated()), id: \.element.id) { i, m in
                    // One note under each run of restored messages, not one per message.
                    let nextRestored = i + 1 < messages.count && messages[i + 1].fromBackup
                    let day = chatDay(m.timestamp)
                    if i == 0 || chatDay(messages[i - 1].timestamp) != day { dayHeading(day) }
                    bubble(m, backupNote: m.fromBackup && !nextRestored)
                }
                if preparingPhoto {
                    Text("Preparing photo…")
                        .font(.caption)
                        .foregroundStyle(Palette.muted)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                }
                Color.clear.frame(height: 1).id(Self.listEnd)
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
        }
        // Measured without the bottom margin: visibleRect counts what's behind the message box, and is too large for
        // a moment when the reply bar closes, which sent someone reading further up to the end.
        .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y + $0.contentInsets.top + $0.containerSize.height >= $0.contentSize.height - 60 } action: { _, end in
            atEnd = end
            if end, !byHand { following = true }
        }
        // New messages are below the screen for a moment: only scrolling yourself is scrolling away.
        .onScrollPhaseChange { old, new in
            byHand = new == .interacting || new == .decelerating
            if new == .interacting { following = false }
            if new == .idle, atEnd || old == .interacting || old == .decelerating { following = atEnd }
        }
        .defaultScrollAnchor(.bottom, for: .initialOffset)
        .defaultScrollAnchor(.bottom, for: .alignment)
        // After a tap on the status bar the list still counts as at its end, and would go there when earlier
        // messages come in.
        .defaultScrollAnchor(following ? .bottom : nil, for: .sizeChanges)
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
        .fullScreenCover(item: $viewing, onDismiss: { coverOpen = false }) { photo in
            PhotoViewer(photo: photo).environment(model).onAppear { coverOpen = true }
        }
    }

    private var words: ContactWords { ContactWords(match.profile, viewer: viewer?.wrappedValue) }

    /// At the top of every chat: an ID check is optional and says little about someone, so say how to stay safe.
    private var safetyNote: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Stay safe").font(.footnote.weight(.semibold))
            Text((current.profile.idChecked == true ? words.idNote + " " : "Vindhu hasn't checked who this person is. ")
                + "\(words.safety) Be careful if someone soon asks you to chat on another app. Meet in a public place or with family.")
                .font(.footnote)
                .foregroundStyle(Palette.muted)
        }
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .surface(16)
        .padding(.bottom, 8)
    }

    private func showProfile() {
        guard !ended else { return }
        seeProfile = true
        // What they changed on it since this chat was opened.
        Task { await refreshMatch() }
    }

    private func profileOver<V: View>(_ content: V) -> some View {
        content
            .sheet(isPresented: $seeProfile, onDismiss: { profileOpen = false }) { profileSheet }
            // A security check comes up under the profile, so make way for it.
            .onChange(of: model.chat.verification.state) { _, state in if state != .idle { seeProfile = false } }
    }

    /// Their profile, over the chat so that keeps running. Report, Block and the rest are in the chat's own menu.
    private var profileSheet: some View {
        NavigationStack {
            ProfileDetailView(profile: current.profile.asInChat, matched: true)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) { Button("Close", systemImage: "xmark") { seeProfile = false } }
                }
        }
        .hiddenWhenInactive()
        // From here, not from the tap: if iOS lost the sheet, nothing would say that it's gone.
        .onAppear { profileOpen = true }
        .environment(model)
        // No "Get yours" about their badge: an ID check doesn't belong in a sheet that a swipe closes.
        .environment(\.viewer, nil)
    }

    /// Not while their profile is up: a question or message under it could get lost.
    private func afterProfile(_ shown: Binding<Bool>) -> Binding<Bool> {
        Binding(get: { shown.wrappedValue && !profileOpen }, set: { shown.wrappedValue = $0 })
    }

    @ToolbarContentBuilder
    private var toolbarContent: some ToolbarContent {
            ToolbarItem(placement: .principal) {
                // The picture and the name open their profile, until the chat has ended. VoiceOver gets the name only.
                HStack(spacing: 0) {
                    Button { showProfile() } label: {
                        Avatar(seed: current.profile.id, art: current.profile.art, hue: current.profile.artHue, size: 34)
                            .padding(.trailing, 10)
                            .frame(minHeight: 44)
                            .contentShape(.rect)
                    }
                    .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 0) {
                        if ended {
                            Text(current.profile.displayName).font(.headline)
                        } else {
                            Button { showProfile() } label: {
                                Text(current.profile.displayName).font(.headline).contentShape(.rect)
                            }
                            .accessibilityHint("See profile")
                        }
                        Button { aboutCheck = true } label: {
                            // Easier to hit than the small words are high. Negative padding doesn't work in a toolbar.
                            VerifiedBadge(verified: verified)
                                .frame(minHeight: 22, alignment: .top)
                                .contentShape(.rect)
                        }
                        .accessibilityHint("What this means")
                    }
                    .frame(minHeight: 44)
                }
                .buttonStyle(.plain)
            }
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    if !ended { Button("See profile", systemImage: "person.crop.circle") { showProfile() } }
                    // Their phone has nothing to compare before they've opened their chats.
                    if !verified && !ended && theyHaveChat != false {
                        Button("Check chat security", systemImage: "checkmark.shield") {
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
                    Button("Report", systemImage: "flag") { reporting = true }
                    if !ended {
                        Button(words.leave, systemImage: words.friends ? "person.badge.minus" : "heart.slash") { confirmUnmatch = true }
                    }
                    Button("Block", systemImage: "hand.raised", role: .destructive) { confirmBlock = true }
                } label: {
                    Image(systemName: "ellipsis")
                }
                .accessibilityLabel("Options")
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
                    forgetRemovedPhotos(list)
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

    /// A photo that was taken back is forgotten here too, also when it's open.
    private func forgetRemovedPhotos(_ list: [ChatMessage]) {
        var mine: [String: ChatPhoto] = [:]
        for m in list {
            if let photo = m.photo {
                PhotoMemory.seen(photo, m, in: match)
                if m.isOwn { mine[m.id] = photo }
            } else if m.removed {
                let photos = PhotoMemory.takenBack(m, in: match)
                if let open = viewing, photos.contains(open) { viewing = nil }
            }
        }
        let current = Set(mine.values)
        for old in myPhotos.values where !current.contains(old) { PhotoMemory.forget(old) }
        myPhotos = mine
    }

    private var openErrorShown: Binding<Bool> {
        Binding(get: { openError != nil }, set: { if !$0 { openError = nil } })
    }

    private var errorShown: Binding<Bool> {
        Binding(get: { error != nil }, set: { if !$0 { error = nil } })
    }

    /// Not over the report form or its thanks: blocking ends the chat too.
    private var endedShown: Binding<Bool> {
        Binding(get: { showEnded && !reportOpen && reportThanks == nil && !reportBlocked }, set: { if !$0 { showEnded = false } })
    }

    /// The session can end in the middle of a chat. iOS can lose a question that comes up under a sheet.
    private var moveShown: Binding<Bool> {
        Binding(get: { askMove && !reportOpen && !coverOpen }, set: { askMove = $0 })
    }

    private var unsendShown: Binding<Bool> {
        Binding(get: { unsending != nil }, set: { if !$0 { unsending = nil } })
    }

    private var unsendTitle: String {
        guard let m = unsending else { return "" }
        if isUnsent(m) { return "Delete this message?" }
        return m.photo != nil ? "Unsend this photo?" : "Unsend this message?"
    }

    private func isUnsent(_ m: ChatMessage) -> Bool { m.failed || m.identityChanged }

    private func unsend(_ m: ChatMessage) {
        removing.insert(m.id)
        Task {
            do {
                try await model.chat.unsend(m.id, in: match)
            } catch {
                removing.remove(m.id)
                self.error = friendlyMessage(error, fallback: "Couldn't remove it. Check your connection and try again.")
            }
        }
    }

    private var thanksShown: Binding<Bool> {
        Binding(get: { reportThanks != nil }, set: { if !$0 { reportThanks = nil } })
    }

    private var readable: [ChatMessage] {
        messages.filter { !$0.pending && !$0.failed && !$0.undecryptable && !$0.identityChanged && !$0.removed }
    }

    /// Earlier messages join the open report as they're loaded, or once they can be read. What's in it stays,
    /// also when it's taken back now.
    private func addToReport() {
        let known = Set(reportable.map(\.pick))
        let more = readable.filter { $0.timestamp <= reportUntil && !known.contains($0.pick) }
        if !more.isEmpty { reportable = (more + reportable).sorted { $0.timestamp < $1.timestamp } }
    }

    /// Questions before an action: moving chats, signing in again, unmatching, blocking.
    private func actionDialogs<V: View>(_ content: V) -> some View {
        content
        .alert("Move chats to this phone?", isPresented: afterProfile(moveShown)) {
            Button("Move here") { moveHere() }
            Button("Not now", role: .cancel) { dismiss() }
        } message: {
            Text("Your chats are set up on another phone. Moving them signs that phone out of chats. With your recovery key, your earlier chats come with you and your matches see no change.")
        }
        .alert("Sign in again", isPresented: afterProfile($needsSignIn)) {
            Button("Sign in again") { model.signInAgain() }
            Button("Not now", role: .cancel) { dismiss() }
        } message: {
            Text("For your safety, moving chats needs a recent sign-in. Sign in again with your email, then open this chat and tap Move here. Nothing on this phone is deleted.")
        }
        .alert("This chat has ended", isPresented: afterProfile(endedShown)) {
            // The messages are still here, but can't be reached once this closes.
            Button("Report") { reporting = true }
            Button("OK", role: .cancel) { dismiss() }
        } message: {
            Text("\(words.over(current.profile.displayName)), so the chat is closed.")
        }
        .alert(words.leaveTitle(current.profile.displayName), isPresented: $confirmUnmatch) {
            Button(words.leave, role: .destructive) {
                Task {
                    do {
                        try await model.repository.unmatch(match.id)
                        onLeftMatch()
                        dismiss()
                    } catch {
                        self.error = friendlyMessage(error, fallback: words.leaveFailed)
                    }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This chat closes for both of you and can't be reopened. To never see each other in Discover again, block them instead.")
        }
        .alert(unsendTitle, isPresented: unsendShown, presenting: unsending) { m in
            Button(isUnsent(m) ? "Delete" : "Unsend", role: .destructive) { unsend(m) }
            Button("Cancel", role: .cancel) {}
        } message: { m in
            Text(isUnsent(m)
                ? "It hasn't been sent."
                : "It's removed for both of you. \(current.profile.displayName) may have seen it already, and will see that something was removed.")
        }
        .blockConfirmation(current.profile.displayName, isPresented: $confirmBlock) {
            Task {
                do {
                    try await model.repository.block(match.profile.id)
                    onLeftMatch()
                    dismiss()
                } catch {
                    self.error = friendlyMessage(error, fallback: "Couldn't block. Try again.")
                }
            }
        }
    }

    /// Results and errors, plus the report form.
    private func resultDialogs<V: View>(_ content: V) -> some View {
        content
        .alert("Name shared", isPresented: afterProfile($nameShared)) {
            Button("OK") {}
        } message: {
            Text(nameSharedMessage)
        }
        .alert("Report sent", isPresented: thanksShown, presenting: reportThanks) { _ in
            // Blocking closed the chat, and one that can't be trusted has nothing to go back to.
            Button("OK") { if untrusted || reportBlocked { dismiss() } }
        } message: { Text($0) }
        .alert("Chat", isPresented: afterProfile(openErrorShown)) {
            Button("Try again") { openError = nil; reload += 1 }
            Button("Back", role: .cancel) { openError = nil; dismiss() }
        } message: { Text(openError ?? "") }
        .alert("Chat", isPresented: afterProfile($untrustedShown)) {
            Button("Report") { reporting = true }
            Button("Back", role: .cancel) { dismiss() }
        } message: { Text("Something is wrong with this chat, so Vindhu won't use it. Please report it.") }
        .alert("Chat", isPresented: afterProfile(errorShown)) {
            Button("OK") { error = nil }
        } message: { Text(error ?? "") }
        // Only real, readable messages can be shared, and nothing is shared unless picked.
        .reportSheet(current.profile, isPresented: $reporting, candidates: reportable,
                     onEarlier: hasEarlier ? { loadEarlier() } : nil, loadingEarlier: loadingEarlier, earlierError: earlierError,
                     onDismiss: {
                         reportOpen = false
                         if untrusted && reportThanks == nil { untrustedShown = true }
                         // Back to that message, once any thanks are read: blocking may have failed.
                         if ended && !untrusted { showEnded = true }
                     }) { blocked, message in
            reportBlocked = blocked
            if blocked { onLeftMatch() }
            reportThanks = message
        }
        .onChange(of: reporting) { _, open in
            guard open else { return }
            reportable = readable
            reportUntil = messages.map(\.timestamp).max() ?? .distantFuture
            earlierError = nil
            reportOpen = true
        }
        .onChange(of: messages) { if reportOpen { addToReport() } }
        .sheet(isPresented: $aboutCheck, onDismiss: { coverOpen = false }) {
            VerifyInfoSheet().presentationDetents([.medium, .large]).onAppear { coverOpen = true }
        }
    }

    /// Shown when sending is held because the match's security key changed. Usually that means
    /// they moved to a new phone; it could also mean someone else got into their account.
    private var identityBanner: some View {
        VStack(alignment: .leading, spacing: 6) {
            Label("\(current.profile.displayName)'s security key changed", systemImage: "exclamationmark.shield.fill")
                .labelStyle(.titleAndIcon)
                .font(.subheadline.weight(.semibold))
            Text("This usually means they moved to a new phone. Check with them by call or in person before you continue. Your messages are held until then.")
                .font(.footnote)
                .foregroundStyle(Palette.muted)
            Button {
                Task {
                    do {
                        try await model.chat.trustNewIdentity(of: match)
                    } catch ChatRoomError.ended {
                        chatEnded()
                    } catch {
                        self.error = friendlyMessage(error, fallback: "Couldn't update \(current.profile.displayName)'s security key.")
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
            Text("This chat has ended. \(words.over(current.profile.displayName)).")
                .font(.footnote)
                .foregroundStyle(Palette.muted)
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .surface(16)
        } else {
        // One at a time: together they'd fill a small screen.
        if keyHold || messages.contains(where: \.identityChanged) { identityBanner } else { LockedNotice() }
        if theyHaveChat == false {
            Text("\(current.profile.displayName) hasn't opened their chats yet. You can send your first message once they do, so it's encrypted for their phone.")
                .font(.footnote)
                .foregroundStyle(Palette.muted)
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .surface(16)
        }
        if let note = lengthNote {
            Text(note)
                .font(.footnote)
                .foregroundStyle(tooLong ? Color.red : Palette.muted)
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .surface(12)
                .frame(maxWidth: .infinity, alignment: .trailing)
        }
        if replyTo != nil { replyBar(replying) }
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
                    .focused($writing)
                    .accessibilityLabel("Message")
                    .padding(.horizontal, 18)
                    .padding(.vertical, 12)
                    // The edge too: a tap there went through, and uncovered a hidden photo behind the box.
                    .contentShape(.rect)
                    .onTapGesture { writing = true }
                    .glassEffect(.regular.interactive(), in: .rect(cornerRadius: 24))
                Button {
                    send()
                } label: {
                    Image(systemName: "arrow.up").font(.headline).frame(width: 34, height: 34)
                }
                .buttonStyle(.glassProminent)
                .buttonBorderShape(.circle)
                .tint(Palette.tint)
                .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || tooLong || theyHaveChat != true || keyHold)
                .accessibilityLabel("Send")
            }
        }
        }
        }
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
        // A tap beside the box or on the edge of a notice stays here: it went through, and uncovered a hidden photo.
        .contentShape(.rect)
        .onTapGesture {}
        // The same for the strip below it, down to the edge of the screen.
        .background { Color.clear.contentShape(.rect).onTapGesture {}.ignoresSafeArea(edges: .bottom).accessibilityHidden(true) }
        // Otherwise it leaves no room for the chat, or for a word in the message box.
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
    }

    /// The message being answered. Not loaded, after opening the chat again: still answered, so the bar still says so.
    private var replying: ChatMessage? {
        guard let id = ChatMessage.markedEvent(replyTo) else { return nil }
        return messages.first { $0.eventId == id }
    }

    private func replyBar(_ m: ChatMessage?) -> some View {
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                // While the chat is still loading nothing is said yet.
                if m != nil || !messages.isEmpty {
                    Text(m.map { $0.isOwn ? "Replying to yourself" : "Replying to \(current.profile.displayName)" } ?? "Replying to an earlier message")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(Palette.of(scheme).accent)
                }
                if let m { Text(m.quote).font(.footnote).foregroundStyle(Palette.muted) }
            }
            .lineLimit(1)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            Button { replyTo = nil } label: {
                Image(systemName: "xmark").font(.footnote.weight(.semibold)).foregroundStyle(Palette.muted)
                    .frame(width: 44, height: 44)
                    .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Don't reply to this message")
        }
        .padding(.leading, 16)
        .padding(.vertical, 4)
        .surface(16)
    }

    private func answered(by m: ChatMessage) -> ChatMessage? { answers.found(in: messages)[m.id] }

    /// Above a reply: the message it answers, as this chat shows it now.
    private func quote(_ answered: ChatMessage?, above reply: ChatMessage) -> some View {
        HStack(spacing: 8) {
            Capsule().fill(Palette.of(scheme).accent.opacity(0.6)).frame(width: 3)
            VStack(alignment: .leading, spacing: 1) {
                // Nothing is left to check of one that was removed, so it doesn't say whose it was.
                if let answered, !answered.removed {
                    Text(answered.isOwn ? "You" : current.profile.displayName).font(.caption2.weight(.semibold)).lineLimit(1)
                }
                Text(answered?.quote(above: reply) ?? "Earlier message")
                    .font(.footnote)
                    .italic(answered?.removed ?? true)
                    .foregroundStyle(Palette.muted)
                    .lineLimit(2)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, 6)
        .accessibilityHidden(true)
    }

    private func dayHeading(_ day: Date) -> some View {
        Text(dayLabel(day))
            .font(.caption.weight(.medium))
            .foregroundStyle(Palette.muted)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 8)
            .accessibilityAddTraits(.isHeader)
    }

    /// Who wrote it, the message, and when, for VoiceOver.
    private func spoken(_ m: ChatMessage) -> String {
        let who = m.isOwn ? "You" : current.profile.displayName
        let text = m.undecryptable ? "waiting for this message's key" : shown(m)
        var reply: String?
        if m.replyTo != nil {
            let to = answered(by: m)
            reply = to?.removed == true ? "Reply to a removed message" : to.map { "Reply to \($0.isOwn ? "You" : current.profile.displayName): \($0.quote(above: m))" } ?? "Reply to an earlier message"
        }
        return [reply, "\(who): \(text)", m.edited ? "Edited" : nil, sendStatus(m), time(m)].compactMap { $0 }.joined(separator: ". ")
    }

    /// 12 or 24 hours, as set on the phone.
    private func time(_ m: ChatMessage) -> String { m.timestamp.formatted(date: .omitted, time: .shortened) }

    /// A message too long to show at once would make the chat slow: its start, unless all of it was asked for.
    private func shown(_ m: ChatMessage) -> String { whole.contains(m.id) ? m.body : m.body.messageStart ?? m.body }

    private func bubble(_ m: ChatMessage, backupNote: Bool) -> some View {
        VStack(alignment: m.isOwn ? .trailing : .leading, spacing: 3) {
            if m.replyTo != nil {
                quote(answered(by: m), above: m).padding(m.isOwn ? .leading : .trailing, 60)
            }
            bubbleBody(m)
            if m.body.messageStart != nil {
                Button(whole.contains(m.id) ? "Show less" : "Show all") { whole.formSymmetricDifference([m.id]) }
                    .font(.footnote.weight(.medium))
                    .frame(minHeight: 44)
                    .padding(.horizontal, 6)
            }
            Text(m.edited ? "Edited · \(time(m))" : time(m))
                .font(.caption2)
                .foregroundStyle(Palette.muted)
                .padding(.horizontal, 6)
                .accessibilityHidden(true)
            if m.unconfirmedSender || backupNote {
                Text(m.unconfirmedSender
                    ? (m.isOwn
                        ? "⚠ Couldn't confirm this came from your phone. If you didn't write it, tell them."
                        : "⚠ Couldn't confirm this came from their phone. Check with them before you trust it.")
                    : "Restored from your chat backup, so the sender can't be confirmed.")
                    .font(.caption2)
                    .foregroundStyle(Palette.muted)
                    .multilineTextAlignment(m.isOwn ? .trailing : .leading)
                    .padding(m.isOwn ? .trailing : .leading, 6)
                    .padding(m.isOwn ? .leading : .trailing, 60)
            }
        }
    }

    /// Not while the list moves, or right after.
    private func uncover(_ photo: ChatPhoto, _ m: ChatMessage) {
        guard ProcessInfo.processInfo.systemUptime - movedAt > 0.6 else { return }
        ShownPhotos.shared.show(photo, m, in: match)
    }

    @ViewBuilder
    private func bubbleBody(_ m: ChatMessage) -> some View {
        let text = m.undecryptable ? "🔒 Waiting for this message's key…" : shown(m)
        HStack {
            if m.isOwn { Spacer(minLength: 60) }
            if m.removed {
                Text(text)
                    .italic()
                    .foregroundStyle(Palette.muted)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(Palette.of(scheme).line))
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(spoken(m))
            } else if let photo = m.photo, !m.undecryptable, m.coversPhoto, !ShownPhotos.shared.contains(photo, m, in: match) {
                CoveredPhoto(photo: photo, spoken: spoken(m), onShow: { uncover(photo, m) }, onReport: m.isOwn ? nil : { reporting = true })
                    .modifier(options(m))
            } else if let photo = m.photo, !m.undecryptable {
                PhotoBubble(message: m, photo: photo, status: sendStatus(m), spoken: spoken(m)) {
                    if m.failed { retry(m) } else { viewing = photo }
                }
                .modifier(options(m))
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
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(spoken(m))
                    // A failed message is tapped to try again.
                    .onTapGesture { if m.failed { retry(m) } }
                    .accessibilityAddTraits(m.failed ? .isButton : [])
                    .accessibilityHint(m.failed ? "Tries sending again" : "")
                    .modifier(options(m))
            } else {
                Text(text)
                    .italic(m.undecryptable)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                    .background(
                        Palette.of(scheme).raised,
                        in: UnevenRoundedRectangle(topLeadingRadius: 18, bottomLeadingRadius: 6, bottomTrailingRadius: 18, topTrailingRadius: 18)
                    )
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(spoken(m))
                    .modifier(options(m))
            }
            if !m.isOwn { Spacer(minLength: 60) }
        }
    }

    private func options(_ m: ChatMessage) -> MessageOptions {
        MessageOptions(
            unsent: isUnsent(m),
            onReply: m.canBeAnswered && !removing.contains(m.id) && !ended ? { replyTo = m.mark } : nil,
            onUnsend: m.isOwn ? { unsending = m } : nil
        )
    }

    private func sendStatus(_ m: ChatMessage) -> String? {
        if removing.contains(m.id) && !m.removed { return "Removing…" }
        if m.identityChanged { return "Held · not sent" }
        if m.failed { return "Not sent · tap to retry, hold to delete" }
        if m.pending { return "Sending…" }
        return nil
    }

    private func chatEnded() {
        ended = true
        showEnded = true
        seeProfile = false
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

    /// The longest message that can be sent, counted like the Android app does (UTF-16). The server refuses much
    /// longer ones too (vindhu_match_gate.py).
    private static let messageMax = 2000
    private var draftLength: Int { draft.trimmingCharacters(in: .whitespacesAndNewlines).utf16.count }
    private var tooLong: Bool { draftLength > Self.messageMax }

    /// Shown above the message box once the end is near. Nothing is cut off, so a pasted text isn't lost.
    private var lengthNote: String? {
        let left = Self.messageMax - draftLength
        if left < 0 { return "Too long by \((-left).formatted()). Shorten it to send." }
        return left < 200 ? "\(left) left" : nil
    }

    private func send() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !tooLong, theyHaveChat == true, !keyHold, !ended else { return }
        // As it was when it was picked: never made anew from what stands there now.
        let answered = replyTo
        draft = ""
        replyTo = nil
        model.chat.activity.replies[match.id] = nil
        let signedIn = Keychain.get("api_token")
        Task {
            do {
                try await model.chat.send(text, to: match, replyTo: answered)
            } catch ChatRoomError.ended {
                chatEnded()
            } catch {
                // Not after signing out, or in someone else's account.
                guard model.isDemo || (signedIn != nil && Keychain.get("api_token") == signedIn) else { return }
                // Nothing was queued: give the text back so it isn't lost, to this chat or the next time it's opened.
                let why = friendlyMessage(error, fallback: "Message not sent. Check your connection and try again.")
                let before = model.chat.activity.unsent[match.id]
                model.chat.activity.unsent[match.id] = UnsentMessage(text: before.map { $0.text + "\n" + text } ?? text, answered: before?.answered ?? answered, why: why)
            }
        }
    }

    /// A message that couldn't be sent, also one from before this chat was closed and opened again.
    private func takeBack(_ back: UnsentMessage?) {
        guard let back else { return }
        let activity = model.chat.activity
        activity.unsent[match.id] = nil
        // Before anything typed since.
        let typed = draft.isEmpty ? activity.drafts[match.id] ?? "" : draft
        draft = typed.isEmpty ? back.text : back.text + "\n" + typed
        activity.drafts[match.id] = draft
        // And what it answered, unless another was picked since.
        if replyTo == nil, activity.replies[match.id] == nil, let answered = back.answered {
            replyTo = answered
            activity.replies[match.id] = answered
        }
        error = back.why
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
                // A photo can't carry what it answers (see ChatMessage.html), so that stays picked for the next message.
                try await model.chat.sendPhoto(prepared, to: match)
            } catch ChatRoomError.ended {
                chatEnded()
            } catch {
                self.error = friendlyMessage(error, fallback: "Photo not sent. Check your connection and try again.")
            }
        }
    }
}

/// What the replies on screen answer: worked out when the messages change, not each time a letter is typed.
@MainActor
private final class Answers {
    private var messages: [ChatMessage] = []
    private var found: [String: ChatMessage] = [:]

    func found(in now: [ChatMessage]) -> [String: ChatMessage] {
        if now != messages {
            messages = now
            found = ChatMessage.answered(in: now)
        }
        return found
    }
}

/// Holding down a message offers to answer it, and to take back one of mine. VoiceOver gets the same as actions.
private struct MessageOptions: ViewModifier {
    /// Never went out: then it's only deleted here.
    var unsent: Bool
    var onReply: (() -> Void)?
    var onUnsend: (() -> Void)?

    func body(content: Content) -> some View {
        if onReply != nil || onUnsend != nil {
            content
                .contentShape(.contextMenuPreview, .rect(cornerRadius: 18))
                .contextMenu { choices }
                .accessibilityActions { choices }
        } else {
            content
        }
    }

    @ViewBuilder
    private var choices: some View {
        if let onReply { Button("Reply", systemImage: "arrowshape.turn.up.left", action: onReply) }
        if let onUnsend {
            Button(unsent ? "Delete" : "Unsend", systemImage: unsent ? "trash" : "arrow.uturn.backward", role: .destructive, action: onUnsend)
        }
    }
}

private extension String {
    /// The start of a message that's too long to show at once; nil for one that isn't.
    var messageStart: String? {
        var end = unicodeScalars.startIndex, count = 0, lines = 0, afterReturn = false
        while end != unicodeScalars.endIndex, count < 800 {
            let c = unicodeScalars[end]
            // Everything that starts a new line on screen. "\r\n" is one.
            if CharacterSet.newlines.contains(c), !(c == "\n" && afterReturn) {
                lines += 1
                if lines == 15 { break }
            }
            afterReturn = c == "\r"
            count += 1
            end = unicodeScalars.index(after: end)
        }
        guard end != unicodeScalars.endIndex else { return nil }
        return String(unicodeScalars[..<end]).trimmingCharacters(in: .whitespacesAndNewlines) + "…"
    }
}

/// The day a message was sent, for the headings between days.
private func chatDay(_ date: Date) -> Date { Calendar.current.startOfDay(for: date) }

/// "Today", "Yesterday", "Monday 21 December", with the year when it isn't this one.
private func dayLabel(_ day: Date) -> String {
    let calendar = Calendar.current
    if calendar.isDateInToday(day) { return "Today" }
    if calendar.isDateInYesterday(day) { return "Yesterday" }
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_GB")
    f.dateFormat = calendar.isDate(day, equalTo: .now, toGranularity: .year) ? "EEEE d MMMM" : "EEEE d MMMM yyyy"
    return f.string(from: day)
}

extension ChatPhoto: Identifiable {
    var id: String { source }

    /// Keeps the photo's shape, within sensible limits, so very tall or wide photos don't take over the chat.
    fileprivate var bubbleRatio: CGFloat {
        guard width > 0, height > 0 else { return 1 }
        return min(max(CGFloat(width) / CGFloat(height), 0.6), 1.8)
    }
}

/// A photo from the other person (or one of mine that may not be), before it's tapped: nobody should see one
/// they didn't choose to open. It isn't downloaded or decrypted until then, and can be reported without being seen.
private struct CoveredPhoto: View {
    @Environment(\.colorScheme) private var scheme
    var photo: ChatPhoto
    /// Who sent it and when, for VoiceOver.
    var spoken: String
    var onShow: () -> Void
    /// None on one of mine.
    var onReport: (() -> Void)?

    // Without the Report row the picture gets that room: it's as high as the photo will be.
    private var reportHeight: CGFloat { onReport == nil ? 0 : 44 }

    var body: some View {
        VStack(spacing: 0) {
            Button(action: onShow) {
                VStack(spacing: 4) {
                    Image(systemName: "eye.slash").font(.title2).foregroundStyle(Palette.muted)
                    Text("Hidden photo").font(.subheadline.weight(.medium))
                    Text("Tap to view").font(.caption).foregroundStyle(Palette.muted)
                }
                .padding(12)
                .frame(maxWidth: .infinity, minHeight: max(240 / photo.bubbleRatio - reportHeight, 96))
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(spoken). Hidden")
            .accessibilityHint("Shows the photo")
            if let onReport {
                Rectangle().fill(Palette.of(scheme).line).frame(height: 1)
                Button(action: onReport) {
                    Label("Report", systemImage: "flag")
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(Palette.muted)
                        .frame(maxWidth: .infinity, minHeight: reportHeight)
                        .contentShape(.rect)
                }
                .buttonStyle(.plain)
            }
        }
        .frame(width: 240)
        .background(Palette.of(scheme).raised)
        .clipShape(UnevenRoundedRectangle(
            topLeadingRadius: 18, bottomLeadingRadius: onReport == nil ? 18 : 6, bottomTrailingRadius: onReport == nil ? 6 : 18, topTrailingRadius: 18
        ))
    }
}

/// A chat photo (or its thumbnail), decrypted on the phone and kept in memory only.
private struct ChatPhotoImage: View {
    @Environment(AppModel.self) private var model
    var photo: ChatPhoto
    var thumbnail: Bool
    var contentMode: ContentMode
    /// Shown while loading; the viewer puts the thumbnail underneath instead.
    var showsProgress = true
    /// Goes up to try again.
    var attempt = 0
    var onFailed: (Bool) -> Void = { _ in }
    @State private var image: UIImage?
    @State private var failed = false

    private var key: String { thumbnail ? photo.thumbnail ?? photo.source : photo.source }

    var body: some View {
        ZStack {
            if let image {
                Image(uiImage: image).resizable().aspectRatio(contentMode: contentMode)
            } else if failed {
                VStack(spacing: 6) {
                    Image(systemName: "photo.badge.exclamationmark").font(.title2)
                    Text("Tap to try again").font(.footnote)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Photo couldn't be opened")
            } else if showsProgress {
                ProgressView()
            }
        }
        .task(id: "\(key) \(attempt)") {
            failed = false
            onFailed(false)
            if let cached = PhotoMemory.get(key) { image = cached; return }
            guard let data = try? await model.chat.photoData(photo, thumbnail: thumbnail),
                  let decoded = await PhotoOpener.shared.open(data)
            else {
                // Scrolled away while loading isn't a failure.
                guard !Task.isCancelled else { return }
                failed = true
                onFailed(true)
                return
            }
            // Taken back meanwhile: it isn't kept.
            guard !Task.isCancelled else { return }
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
    /// Who sent it and when, for VoiceOver.
    var spoken: String
    var onTap: () -> Void
    @State private var attempt = 0
    @State private var failed = false

    private var shape: UnevenRoundedRectangle {
        message.isOwn
            ? UnevenRoundedRectangle(topLeadingRadius: 18, bottomLeadingRadius: 18, bottomTrailingRadius: 6, topTrailingRadius: 18)
            : UnevenRoundedRectangle(topLeadingRadius: 18, bottomLeadingRadius: 6, bottomTrailingRadius: 18, topTrailingRadius: 18)
    }

    var body: some View {
        Button { if failed && !message.failed { attempt += 1 } else { onTap() } } label: {
            Color.clear
                .frame(width: 240, height: 240 / photo.bubbleRatio)
                .overlay { 
                    ChatPhotoImage(photo: photo, thumbnail: true, contentMode: .fill, attempt: attempt, onFailed: { failed = $0 })
                        .foregroundStyle(message.isOwn ? Palette.of(scheme).onAccent : Palette.muted)
                }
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
        .accessibilityLabel(spoken)
        .accessibilityHint(message.failed ? "Tries sending again" : failed ? "Tries to load it again" : "Opens the photo")
    }
}

/// A photo full screen, pinch to zoom and drag to look around. There's deliberately no save or share.
private struct PhotoViewer: View {
    @Environment(\.dismiss) private var dismiss
    var photo: ChatPhoto
    @State private var scale: CGFloat = 1
    @State private var lastScale: CGFloat = 1
    @State private var offset: CGSize = .zero
    @State private var lastOffset: CGSize = .zero
    @State private var attempt = 0
    @State private var failed = false

    /// Not further than the photo's edges.
    private func within(_ o: CGSize, _ size: CGSize) -> CGSize {
        let x = size.width * (scale - 1) / 2, y = size.height * (scale - 1) / 2
        return CGSize(width: min(max(o.width, -x), x), height: min(max(o.height, -y), y))
    }

    private func zoom(_ size: CGSize) -> some Gesture {
        MagnifyGesture()
            .onChanged {
                scale = min(max(lastScale * $0.magnification, 1), 5)
                offset = within(lastOffset, size)
            }
            .onEnded { _ in
                lastScale = scale
                lastOffset = offset
            }
    }

    private func move(_ size: CGSize) -> some Gesture {
        DragGesture()
            .onChanged { offset = within(CGSize(width: lastOffset.width + $0.translation.width, height: lastOffset.height + $0.translation.height), size) }
            .onEnded { _ in lastOffset = offset }
    }

    var body: some View {
        GeometryReader { geo in
            ZStack {
                ChatPhotoImage(photo: photo, thumbnail: true, contentMode: .fit, showsProgress: false)
                    .opacity(failed ? 0 : 1)
                ChatPhotoImage(photo: photo, thumbnail: false, contentMode: .fit, attempt: attempt, onFailed: { failed = $0 })
                    .foregroundStyle(.white)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .scaleEffect(scale)
            .offset(offset)
            .contentShape(.rect)
            .gesture(zoom(geo.size).simultaneously(with: move(geo.size)))
            .onTapGesture(count: 2) {
                withAnimation(.snappy) { scale = 1; offset = .zero }
                lastScale = 1
                lastOffset = .zero
            }
            .onTapGesture { if failed { attempt += 1 } }
        }
        .background(Color.black.ignoresSafeArea())
        .overlay(alignment: .topTrailing) {
            Button { dismiss() } label: {
                Image(systemName: "xmark").font(.headline).frame(width: 44, height: 44)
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

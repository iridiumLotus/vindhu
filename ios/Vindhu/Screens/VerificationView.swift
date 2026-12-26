import SwiftUI

/// The emoji check phones, not people: said wherever the check is explained.
private let notWho = "This doesn't confirm who someone is."

/// Shown over everything while a verification is in progress, including requests from a match.
struct VerificationOverlay: View {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        let chat = model.chat
        let state = chat.verification.state
        if state != .idle {
            ZStack {
                Color.black.opacity(0.45).ignoresSafeArea()
                    .onTapGesture {} // swallow taps behind the card
                // Scrolls when large text doesn't fit: nobody should answer a question they can't read.
                ViewThatFits(in: .vertical) {
                    card(state, chat: chat).padding(22)
                    ScrollView { card(state, chat: chat).padding(22) }
                }
                    .frame(maxWidth: .infinity)
                    .surface(28)
                    .overlay(alignment: .topTrailing) {
                        if !state.isFinished { VerifyInfoButton(size: 22).padding(8) }
                    }
                    .padding(20)
                    .transition(.scale(scale: 0.92).combined(with: .opacity))
            }
            .animation(.spring(response: 0.4, dampingFraction: 0.85), value: state)
        }
    }

    /// Shown on the first card either way: the check is optional.
    private static let skipLine = "Can't call or meet? You can skip this. Your chat is still end-to-end encrypted."

    @ViewBuilder
    private func card(_ state: VerificationState, chat: ChatService) -> some View {
        VStack(spacing: 10) {
            switch state {
            case .idle:
                EmptyView()
            case .requesting(let name):
                waiting("Waiting for \(name)",
                        "Ask \(name) to open Vindhu and accept. If nothing shows there, cancel and ask again. Do this on a call or in person, so you can compare what you both see. \(notWho)",
                        note: Self.skipLine, chat: chat)
            case .incoming(_, let name, _, let ownDevice):
                if ownDevice {
                    // Accepting would give it your chat keys, and moving to a new phone never asks this.
                    header("exclamationmark.shield.fill", "Another sign-in asked for your chat keys", danger: true)
                    bodyText("Vindhu never needs this, so nothing was shared. Someone else may be trying to read your chats.")
                } else {
                    header("checkmark.shield", "\(name) wants to check your chat's security")
                    bodyText("You'll both see 7 emoji. Compare them on a call or in person. If they match, nobody is listening in. \(notWho)")
                    note(Self.skipLine)
                }
                if !ownDevice { prominent("Start") { await chat.acceptVerification() } }
                plain(ownDevice ? "Close" : "Not now") { await chat.cancelVerification() }
            case .starting(let name):
                waiting("Connecting securely…", "Setting up the comparison with \(name). This can take a minute: keep Vindhu open on both phones.", chat: chat)
            case .compare(let name, let emoji):
                header("checkmark.shield", "Compare with \(name)")
                bodyText("Does \(name)'s phone show exactly these emoji, in this order?")
                emojiGrid(emoji).padding(.vertical, 8)
                note("Every emoji has a name: read them aloud on a call.")
                prominent("They match") { await chat.answerEmoji(match: true) }
                plain("They don't match") { await chat.answerEmoji(match: false) }
            case .waitingForThem(let name):
                waiting("Waiting for \(name) to confirm", "They need to tap \u{201C}They match\u{201D} too.", chat: chat)
            case .verified(let name):
                header("checkmark.shield.fill", "Chat checked")
                bodyText("Nobody, not even Vindhu's server, is in the middle of this chat. If \(name)'s security key ever changes, Vindhu will warn you. \(notWho)")
                prominent("Done") { chat.dismissVerification() }
            case .cancelled(_, let mismatch):
                if mismatch {
                    header("xmark.shield.fill", "The emoji didn't match", danger: true)
                    bodyText("Something may be intercepting this chat. Don't share anything sensitive, and report it to Vindhu from the chat menu.")
                } else {
                    header("shield", "Check stopped")
                    bodyText("You can try again any time from the chat menu.")
                }
                plain("Done") { chat.dismissVerification() }
            case .failed:
                header("xmark.shield", "Couldn't finish the check", danger: true)
                bodyText("Check your connection and try again from the chat menu.")
                plain("Done") { chat.dismissVerification() }
            }
        }
        .multilineTextAlignment(.center)
    }

    private func header(_ icon: String, _ title: String, danger: Bool = false) -> some View {
        VStack(spacing: 12) {
            Image(systemName: icon)
                .font(.system(size: 42, weight: .semibold))
                .foregroundStyle(danger ? .red : Palette.of(scheme).accent)
            Text(title).font(.title2.weight(.semibold))
        }
    }

    private func bodyText(_ text: String) -> some View {
        Text(text).font(.subheadline).foregroundStyle(Palette.muted)
    }

    /// A smaller, quieter line under the body text.
    private func note(_ text: String) -> some View {
        Text(text).font(.footnote).foregroundStyle(Palette.muted).padding(.top, 2)
    }

    private func waiting(_ title: String, _ text: String, note text2: String? = nil, chat: ChatService) -> some View {
        VStack(spacing: 12) {
            ProgressView().controlSize(.large)
            Text(title).font(.title2.weight(.semibold))
            bodyText(text)
            if let text2 { note(text2) }
            plain("Cancel") { await chat.cancelVerification() }
        }
    }

    private func prominent(_ title: String, action: @escaping () async -> Void) -> some View {
        Button { Task { await action() } } label: {
            Text(title).font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
        }
        .buttonStyle(.primary)
        .padding(.top, 8)
    }

    private func plain(_ title: String, action: @escaping () async -> Void) -> some View {
        Button { Task { await action() } } label: {
            Text(title).font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
        }
        .buttonStyle(.bordered)
        .buttonBorderShape(.capsule)
    }

    /// 7 emoji as 4 + 3 (in pairs with very large text), each with its name so people can read them out on a call.
    private func emojiGrid(_ emoji: [VerificationEmoji]) -> some View {
        let across = textSize.isAccessibilitySize ? 2 : 4
        let rows = stride(from: 0, to: emoji.count, by: across).map { Array(emoji[$0..<min($0 + across, emoji.count)]) }
        return VStack(spacing: 12) {
            ForEach(rows.indices, id: \.self) { r in
                HStack(spacing: 4) {
                    ForEach(rows[r], id: \.self) { e in
                        VStack(spacing: 2) {
                            Text(e.symbol).font(.system(size: 38))
                            if !e.description.isEmpty {
                                Text(e.description).font(.caption.weight(.medium)).foregroundStyle(Palette.muted).lineLimit(1).minimumScaleFactor(0.5)
                            }
                        }
                        .frame(maxWidth: .infinity)
                    }
                }
            }
        }
    }
}

/// Chat header badge: "Chat checked" once compared, "Encrypted" otherwise. The (i) hints that tapping
/// the header explains it.
struct VerifiedBadge: View {
    var verified: Bool
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        HStack(spacing: 4) {
            Label(verified ? "Chat checked" : "Encrypted",
                  systemImage: verified ? "checkmark.shield.fill" : "shield")
                .labelStyle(.titleAndIcon)
                .font(.caption.weight(.medium))
                .foregroundStyle(verified ? AnyShapeStyle(Palette.of(scheme).accent) : AnyShapeStyle(Palette.muted))
            Image(systemName: "info.circle").font(.caption2).foregroundStyle(Palette.muted).accessibilityHidden(true)
        }
    }
}

/// The (i) button that explains the check; opens `VerifyInfoSheet`.
struct VerifyInfoButton: View {
    var size: CGFloat = 18
    @State private var showing = false

    var body: some View {
        Button { showing = true } label: {
            Image(systemName: "info.circle")
                .font(.system(size: size))
                .foregroundStyle(Palette.muted)
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("What is this check?")
        .sheet(isPresented: $showing) {
            VerifyInfoSheet()
                .presentationDetents([.medium, .large])
        }
    }
}

/// What the 7 emoji check, and why to compare them outside the chat.
struct VerifyInfoSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Image(systemName: "checkmark.shield")
                    .font(.system(size: 34, weight: .semibold))
                    .foregroundStyle(Palette.of(scheme).accent)
                    .frame(maxWidth: .infinity)
                Text("Checking chat security").font(.title2.weight(.semibold)).frame(maxWidth: .infinity)
                Text("Your messages are locked on your phone and can only be unlocked on your match's phone. Vindhu's server passes the locks between your phones, so in theory someone who controlled the server could swap in their own and read along without either of you noticing.")
                Text("This check looks for that. Both phones turn the locks they actually have into 7 emoji. If you see the same 7 emoji, nobody is in between. If anyone were, the emoji wouldn't match.")
                Text("Compare them on a call or in person, not in the Vindhu chat, so the check can't be faked through the same server. You only need to do it once. If your match's security key ever changes later, Vindhu warns you.")
                Text("It's optional. Without it your chat is still end-to-end encrypted. \(notWho)")
                Text("Tip: every emoji has a name, so you can read them aloud on a call.").font(.callout.weight(.medium))
                Button { dismiss() } label: {
                    Text("Got it").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
                }
                .buttonStyle(.primary)
                .padding(.top, 8)
            }
            .padding(24)
        }
    }
}

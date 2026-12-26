import SwiftUI

/// Longest report description the API accepts.
private let reportDetailsMax = 2000
/// The most messages the API takes with a report.
private let reportMessagesMax = 50

extension ChatMessage {
    /// What a ticked message is remembered by. Not its id: that can belong to another message once the
    /// chat's list was started over.
    var pick: String { "\(timestamp.timeIntervalSince1970) \(isOwn) \(body)" }
}

/// Reports someone, and blocks them too if ticked. From a chat, messages can be added as well.
private struct ReportSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var scheme
    var profile: Profile
    /// Messages that can be shared; nil when the report doesn't come from a chat.
    var candidates: [ChatMessage]?
    /// Loads earlier messages, when the chat has more of them.
    var onEarlier: (() -> Void)?
    var loadingEarlier = false
    var earlierError: String?
    var onCancel: () -> Void
    /// Whether they were blocked, and what to tell the user.
    var onDone: (Bool, String) -> Void

    // Nothing is chosen for them: a report should say what they meant.
    @State private var reason: ReportReason?
    @State private var details = ""
    @State private var alsoBlock = false
    // Evidence is opt-in: nothing is ticked until the user picks it.
    @State private var picked: Set<String> = []
    /// How many messages are listed; earlier ones when asked for.
    @State private var offered = 20
    @State private var busy = false
    @State private var error: String?

    private var trimmedDetails: String { details.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var detailsRequired: Bool { reason == .other }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Text("Report \(profile.displayName)").font(.title2.weight(.semibold))
                VStack(spacing: 0) {
                    ForEach(ReportReason.allCases) { r in reasonRow(r) }
                }
                TextField(detailsRequired ? "What happened" : "Details (optional)", text: $details, axis: .vertical)
                    .lineLimit(3...6)
                    .fieldStyle()
                    .onChange(of: details) { _, v in
                        if v.count > reportDetailsMax { details = String(v.prefix(reportDetailsMax)) }
                    }
                blockRow
                if let candidates { evidence(candidates) }
                if let error { Text(error).font(.footnote).foregroundStyle(.red) }
                buttons
            }
            .padding(24)
        }
        .interactiveDismissDisabled(busy)
        // It can list decrypted messages: covered in the app switcher, like the chat itself.
        .hiddenWhenInactive()
    }

    private func reasonRow(_ r: ReportReason) -> some View {
        Button { reason = r } label: {
            HStack(spacing: 12) {
                tick(r == reason, on: "largecircle.fill.circle")
                Text(r.label)
                Spacer(minLength: 0)
            }
            .frame(minHeight: 44)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(r == reason ? .isSelected : [])
    }

    private var blockRow: some View {
        Button { alsoBlock.toggle() } label: {
            HStack(alignment: .top, spacing: 12) {
                tick(alsoBlock, on: "checkmark.circle.fill")
                VStack(alignment: .leading, spacing: 2) {
                    Text("Also block \(profile.displayName)")
                    Text("You won't see each other in Vindhu again.").font(.footnote).foregroundStyle(Palette.muted)
                }
                Spacer(minLength: 0)
            }
            .multilineTextAlignment(.leading)
            .frame(minHeight: 44)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(alsoBlock ? .isSelected : [])
    }

    @ViewBuilder
    private func evidence(_ messages: [ChatMessage]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Share messages (optional)").font(.headline)
            Text("Chats are encrypted, so we only see the messages you tick here. We can't see photos.")
                .font(.footnote)
                .foregroundStyle(Palette.muted)
        }
        if messages.isEmpty {
            Text("No messages to share.").font(.footnote).foregroundStyle(Palette.muted)
        }
        if messages.filter({ picked.contains($0.pick) }).count >= reportMessagesMax {
            Text("You can share up to \(reportMessagesMax) messages.").font(.footnote)
        }
        if cutShort(messages) {
            Text("These are too long to send whole, so the longest lose their ends. Pick fewer, and send the others in a second report.")
                .font(.footnote)
        }
        ForEach(messages.suffix(offered).reversed(), id: \.pick) { m in messageRow(m) }
        if messages.count > offered || onEarlier != nil {
            Button(loadingEarlier ? "Loading…" : "Show earlier messages") {
                // The list grows by itself once they're loaded.
                if messages.count < offered + 20 { onEarlier?() }
                offered += 20
            }
            .frame(minHeight: 44)
            .disabled(loadingEarlier)
        }
        if let earlierError { Text(earlierError).font(.footnote).foregroundStyle(.red) }
    }

    /// Whether the ends of long messages would be left out (see `RemoteRepository.report`).
    private func cutShort(_ messages: [ChatMessage]) -> Bool {
        messages.filter { picked.contains($0.pick) }.reduce(0) { $0 + $1.body.pieces(4000).count } > reportMessagesMax
    }

    /// Whether one more can go along. Two messages with the same text and time are ticked together, so
    /// messages are counted, not ticks.
    private func fits(_ m: ChatMessage) -> Bool {
        (candidates ?? []).filter { picked.contains($0.pick) || $0.pick == m.pick }.count <= reportMessagesMax
    }

    private func messageRow(_ m: ChatMessage) -> some View {
        let on = picked.contains(m.pick)
        return Button {
            if on { picked.remove(m.pick) } else if fits(m) { picked.insert(m.pick) }
        } label: {
            HStack(alignment: .top, spacing: 12) {
                tick(on, on: "checkmark.circle.fill")
                VStack(alignment: .leading, spacing: 2) {
                    Text((m.isOwn ? "You" : profile.displayName) + (m.edited ? " · Edited" : "")).font(.caption).foregroundStyle(Palette.muted)
                    // A photo itself is never shared with us, only the fact that one was sent.
                    Text(m.photo != nil ? "📷 Photo" : m.body.start(300)).font(.subheadline).lineLimit(3)
                }
                Spacer(minLength: 0)
            }
            .multilineTextAlignment(.leading)
            .padding(12)
            .surface(12)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func tick(_ active: Bool, on: String) -> some View {
        Image(systemName: active ? on : "circle")
            .font(.title3)
            .foregroundStyle(active ? Palette.of(scheme).accent : Palette.muted)
            .accessibilityHidden(true)
    }

    private var buttons: some View {
        VStack(spacing: 12) {
            Button(action: send) {
                Text(busy ? "Sending…" : "Send report").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
            }
            .buttonStyle(.primary)
            .disabled(busy || reason == nil || (detailsRequired && trimmedDetails.isEmpty))
            Button(action: onCancel) {
                Text("Cancel").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
            }
            .buttonStyle(.bordered)
            .buttonBorderShape(.capsule)
            .disabled(busy)
        }
    }

    private func send() {
        guard let reason, !busy else { return }
        busy = true
        error = nil
        let shared = (candidates ?? []).filter { picked.contains($0.pick) }
        Task {
            defer { busy = false }
            do {
                try await model.repository.report(profile.id, reason: reason, details: trimmedDetails, evidence: shared)
            } catch {
                self.error = friendlyMessage(error, fallback: "Couldn't send your report. Check your connection and try again.")
                return
            }
            guard alsoBlock else { return onDone(false, "Thanks. We'll review your report. You may not hear back from us.") }
            do {
                try await model.repository.block(profile.id)
                onDone(true, "Thanks. We'll review your report. You may not hear back from us.")
            } catch {
                onDone(false, "Your report was sent, but we couldn't block \(profile.displayName). Try again.")
            }
        }
    }
}

private struct ReportSheetModifier: ViewModifier {
    @Environment(AppModel.self) private var model
    var profile: Profile
    @Binding var isPresented: Bool
    var candidates: [ChatMessage]?
    var onEarlier: (() -> Void)?
    var loadingEarlier: Bool
    var earlierError: String?
    var onDismiss: () -> Void
    var onDone: (Bool, String) -> Void
    @State private var result: (blocked: Bool, message: String)?

    func body(content: Content) -> some View {
        // Told once the form has gone: a message or a screen change while it's still closing could get lost.
        content.sheet(isPresented: $isPresented, onDismiss: {
            if let result {
                self.result = nil
                onDone(result.blocked, result.message)
            }
            onDismiss()
        }) {
            ReportSheet(profile: profile, candidates: candidates, onEarlier: onEarlier, loadingEarlier: loadingEarlier, earlierError: earlierError, onCancel: { isPresented = false }) { blocked, message in
                result = (blocked, message)
                isPresented = false
            }
            .environment(model)
            .presentationDetents([.large])
        }
    }
}

extension View {
    /// The report form for `profile`. `onDone` gets whether they were blocked too, and what to tell the user.
    func reportSheet(_ profile: Profile, isPresented: Binding<Bool>, candidates: [ChatMessage]? = nil,
                     onEarlier: (() -> Void)? = nil, loadingEarlier: Bool = false, earlierError: String? = nil, onDismiss: @escaping () -> Void = {}, onDone: @escaping (Bool, String) -> Void) -> some View {
        modifier(ReportSheetModifier(profile: profile, isPresented: isPresented, candidates: candidates, onEarlier: onEarlier, loadingEarlier: loadingEarlier, earlierError: earlierError, onDismiss: onDismiss, onDone: onDone))
    }
}

import SwiftUI

struct ChatsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.viewer) private var viewer
    /// I'm looking for friends.
    var friends = false
    /// Which chat a demo launch opens, if any.
    var autoOpen: Int?
    var onLeftMatch: () -> Void = {}

    @State private var matches: [Match]?
    /// Loading failed (offline, server down): shown with Try again, not as an empty list.
    @State private var loadError: String?
    @State private var open: Match?
    @State private var didAutoOpen = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                EncryptedBadge(text: "Every chat is end-to-end encrypted").padding(.horizontal, 6)
                if let loadError, matches == nil {
                    ErrorRetryView(message: loadError, onRetry: { Task { await load() } })
                } else if let matches {
                    if matches.isEmpty {
                        EmptyStateView(title: ContactWords(friends: friends).noChats, message: ContactWords(friends: friends).aboutChats,
                                       systemImage: "bubble.left.and.bubble.right")
                    }
                    ForEach(matches) { m in
                        Button { open = m } label: {
                            CardRow {
                                HStack(spacing: 12) {
                                    Avatar(seed: m.profile.id, art: m.profile.art, hue: m.profile.artHue)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(m.profile.displayName).font(.headline)
                                        secondLine(m)
                                    }
                                    Spacer()
                                    if isUnread(m) {
                                        Circle().fill(Palette.tint).frame(width: 10, height: 10).accessibilityHidden(true)
                                    }
                                    Image(systemName: "chevron.right").foregroundStyle(.tertiary)
                                }
                            }
                        }
                        .buttonStyle(.plain)
                    }
                } else {
                    ProgressView().frame(maxWidth: .infinity).padding(40)
                }
            }
            .padding(.horizontal, 16)
        }
        .tabScreen("Chats")
        .appBackground()
        .navigationDestination(item: $open) { ChatView(match: $0, autoVerify: model.demoStart == .verify, onLeftMatch: onLeftMatch) }
        .task {
            await load()
            if let autoOpen, !didAutoOpen, let matches, matches.indices.contains(autoOpen) {
                didAutoOpen = true
                open = matches[autoOpen]
            }
        }
        .onReturn { await load() }
        // A new message can be the first in a chat that had none.
        .onChange(of: model.chat.activity.unread) { Task { await load() } }
        // Loads again by itself when the connection comes back.
        .onChange(of: NetworkMonitor.shared.isOnline) { _, online in
            if online && loadError != nil { Task { await load() } }
        }
    }

    private func isUnread(_ m: Match) -> Bool {
        model.chat.activity.unread.contains(m.id) && !model.chat.activity.waiting.contains(m.id)
    }

    private func secondLine(_ m: Match) -> some View {
        let unread = isUnread(m)
        let text = if model.chat.activity.waiting.contains(m.id) {
            "Waiting for \(m.profile.displayName) to open their chats"
        } else if unread {
            "New message"
        } else if m.roomId == nil {
            ContactWords(m.profile, viewer: viewer?.wrappedValue).newChat
        } else {
            subtitle(m.profile)
        }
        return Text(text)
            .font(unread ? .caption.weight(.semibold) : .caption)
            .foregroundStyle(unread ? Palette.tint : Palette.muted)
    }

    private func load() async {
        do {
            matches = try await model.repository.matches()
            loadError = nil
        } catch {
            // A failed refresh keeps the list already shown.
            if matches == nil { loadError = friendlyMessage(error, fallback: "Couldn't load your chats. Try again.") }
        }
    }

    /// "28 · Malé", skipping an empty island.
    private func subtitle(_ p: Profile) -> String {
        ["\(p.age)", p.island]
            .filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            .joined(separator: " · ")
    }
}

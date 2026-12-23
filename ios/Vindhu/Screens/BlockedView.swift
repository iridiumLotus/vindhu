import SwiftUI

/// Everyone I've blocked, with a way to change my mind.
struct BlockedView: View {
    @Environment(AppModel.self) private var model
    var onUnblocked: () -> Void

    @State private var people: [Profile]?
    @State private var loadError: String?
    @State private var busy: String?
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text("If you unblock someone, you can see each other in Discover again. Your old match and chat don't come back.")
                    .font(.subheadline)
                    .foregroundStyle(Palette.muted)
                    .padding(.horizontal, 6)
                if let error { Text(error).font(.subheadline).foregroundStyle(.red).padding(.horizontal, 6) }
                if let people {
                    if people.isEmpty {
                        EmptyStateView(title: "Nobody blocked", message: "People you block show up here.", systemImage: "hand.raised")
                    }
                    ForEach(people) { p in row(p) }
                } else if let loadError {
                    ErrorRetryView(message: loadError, onRetry: { Task { await load() } })
                } else {
                    ProgressView().frame(maxWidth: .infinity).padding(40)
                }
            }
            .padding(.horizontal, 16)
        }
        .appBackground()
        .navigationTitle("Blocked people")
        .task { await load() }
    }

    private func row(_ p: Profile) -> some View {
        CardRow {
            HStack(spacing: 12) {
                Avatar(seed: p.id, art: p.art, hue: p.artHue)
                VStack(alignment: .leading, spacing: 2) {
                    Text(p.displayName).font(.headline).environment(\.layoutDirection, p.displayName.contentDirection)
                    Text([String(p.age), p.place].filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(.caption)
                        .foregroundStyle(Palette.muted)
                }
                Spacer()
                Button("Unblock") { Task { await unblock(p) } }
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.capsule)
                    .disabled(busy != nil)
                    .accessibilityLabel("Unblock \(p.displayName)")
            }
        }
    }

    private func load() async {
        loadError = nil
        do {
            people = try await model.repository.blocked()
        } catch {
            if !Task.isCancelled { loadError = friendlyMessage(error, fallback: "Couldn't load this list. Try again.") }
        }
    }

    private func unblock(_ p: Profile) async {
        busy = p.id
        error = nil
        defer { busy = nil }
        do {
            try await model.repository.unblock(p.id)
            withAnimation { people?.removeAll { $0.id == p.id } }
            onUnblocked()
        } catch {
            self.error = friendlyMessage(error, fallback: "Couldn't unblock \(p.displayName). Try again.")
        }
    }
}

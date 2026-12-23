import SwiftUI

struct InterestsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var scheme
    var onMatched: () -> Void

    @State private var tab = "received"
    @State private var rows: [Profile] = []
    @State private var loading = true
    @State private var loadError: String?
    @State private var openId: String?
    @State private var toast: String?

    var body: some View {
        ScrollView {
            VStack(spacing: 12) {
                Choices(options: [("received", "Received"), ("sent", "Sent"), ("favourites", "Favourites")], selection: $tab)
                    .padding(.bottom, 8)
                if loading {
                    ProgressView().padding(40)
                } else if let loadError {
                    ErrorRetryView(message: loadError, onRetry: { Task { await load() } })
                } else if rows.isEmpty {
                    EmptyStateView(title: emptyTitle, message: emptyMessage, systemImage: "heart")
                } else {
                    ForEach(rows) { p in
                        // A tap gesture rather than a Button, so the Accept/Decline buttons inside keep working.
                        row(p)
                            .contentShape(.rect)
                            .onTapGesture { openId = p.id }
                            .accessibilityAction(named: "Open profile") { openId = p.id }
                    }
                }
            }
            .padding(.horizontal, 16)
        }
        .tabScreen("Interests", subtitle: "Accept an interest to start chatting")
        .appBackground()
        .overlay(alignment: .bottom) {
            if let toast {
                Text(toast)
                    .font(.subheadline.weight(.medium))
                    .padding(.horizontal, 18)
                    .padding(.vertical, 12)
                    .glassEffect(in: .capsule)
                    .padding(.bottom, 12)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .navigationDestination(item: $openId) { id in
            if let p = rows.first(where: { $0.id == id }) { detail(p) }
        }
        .task(id: tab) { await load() }
        .onChange(of: NetworkMonitor.shared.isOnline) { _, online in
            if online && loadError != nil { Task { await load() } }
        }
    }

    @ViewBuilder
    private func detail(_ p: Profile) -> some View {
        switch tab {
        case "received":
            ProfileDetailView(profile: p, onAccept: { Task { await accept(p) } }, onDecline: { Task { await decline(p) } },
                              onReport: { r in Task { await report(p, r) } }, onBlock: { Task { await block(p) } })
        case "sent":
            ProfileDetailView(profile: p, onWithdraw: { Task { await withdraw(p) } },
                              onReport: { r in Task { await report(p, r) } }, onBlock: { Task { await block(p) } })
        default:
            ProfileDetailView(profile: { var f = p; f.favorite = true; return f }(),
                              onInterest: { Task { await interest(p) } },
                              onFavorite: { on in if !on { Task { await unfavourite(p) } } },
                              onReport: { r in Task { await report(p, r) } }, onBlock: { Task { await block(p) } })
        }
    }

    private func drop(_ p: Profile) {
        if openId == p.id { openId = nil }
        withAnimation { rows.removeAll { $0.id == p.id } }
    }

    private func accept(_ p: Profile) async {
        guard (try? await model.repository.accept(p.id)) != nil else { return }
        drop(p)
        onMatched()
    }

    private func decline(_ p: Profile) async {
        try? await model.repository.decline(p.id)
        drop(p)
    }

    private func withdraw(_ p: Profile) async {
        do {
            try await model.repository.withdrawInterest(p.id)
            drop(p)
            show("Interest withdrawn.")
        } catch {
            show("Couldn't withdraw. Check your connection and try again.")
        }
    }

    private func interest(_ p: Profile) async {
        guard let r = try? await model.repository.sendInterest(p.id) else {
            show("Couldn't send. Check your connection and try again.")
            return
        }
        openId = nil
        show(r.status == "matched" ? "It's a match. Say salaam in Chats" : "Interest sent. If they feel the same, it's a match")
    }

    private func unfavourite(_ p: Profile) async {
        guard (try? await model.repository.setFavorite(p.id, false)) != nil else { return }
        drop(p)
    }

    private func block(_ p: Profile) async {
        do {
            try await model.repository.block(p.id)
            drop(p)
        } catch {
            show(friendlyMessage(error, fallback: "Couldn't block. Try again."))
        }
    }

    private func report(_ p: Profile, _ reason: ReportReason) async {
        do {
            try await model.repository.report(p.id, reason: reason, evidence: [])
            show("Thanks. Our team will review this profile.")
        } catch {
            show(friendlyMessage(error, fallback: "Couldn't send your report. Try again."))
        }
    }

    private func show(_ message: String) {
        withAnimation(.spring) { toast = message }
        Task {
            try? await Task.sleep(for: .seconds(2.5))
            withAnimation(.spring) { toast = nil }
        }
    }

    private func row(_ p: Profile) -> some View {
        CardRow {
            HStack(spacing: 12) {
                Avatar(seed: p.id, art: p.art, hue: p.artHue)
                VStack(alignment: .leading, spacing: 2) {
                    Text(p.displayName).font(.headline).environment(\.layoutDirection, p.displayName.contentDirection)
                    Text([String(p.age), p.place].filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
                    if !p.job.isEmpty { Text(p.job).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                }
                Spacer()
                if tab != "received" {
                    Image(systemName: "chevron.right").foregroundStyle(.tertiary)
                }
                if tab == "received" {
                    HStack(spacing: 8) {
                        Button {
                            Task { await decline(p) }
                        } label: { Image(systemName: "xmark").frame(width: 30, height: 30) }
                            .buttonStyle(.bordered)
                            .buttonBorderShape(.circle)
                            .tint(Color.secondary)
                            .accessibilityLabel("Decline")
                        Button {
                            Task { await accept(p) }
                        } label: { Image(systemName: "checkmark").frame(width: 30, height: 30) }
                            .buttonStyle(.borderedProminent)
                            .buttonBorderShape(.circle)
                            .tint(Palette.tint)
                            .foregroundStyle(Palette.of(scheme).onAccent)
                            .accessibilityLabel("Accept")
                    }
                }
            }
        }
    }

    private var emptyTitle: String {
        switch tab {
        case "received": "No new interests"
        case "sent": "Nothing pending"
        default: "No favourites yet"
        }
    }

    private var emptyMessage: String {
        switch tab {
        case "received": "When someone sends you an interest, it shows up here."
        case "sent": "Interests you send wait here until they're answered."
        default: "Tap the star on a profile to keep it here."
        }
    }

    private func load() async {
        loading = true
        defer { loading = false }
        do {
            switch tab {
            case "received": rows = try await model.repository.interests(.received).map(\.profile)
            case "sent": rows = try await model.repository.interests(.sent).map(\.profile)
            default: rows = try await model.repository.favorites()
            }
            loadError = nil
        } catch {
            rows = []
            loadError = friendlyMessage(error, fallback: "Couldn't load this list. Try again.")
        }
    }
}

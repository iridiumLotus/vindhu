import SwiftUI

/// Whether "What's new" was read on this phone.
enum WhatsNew {
    /// The version that brought what `WhatsNewView` tells. Change it together with the text there. A version
    /// with nothing to tell keeps both, so only those who skipped the last one see it.
    private static let news = "1.0.6"
    private static let key = "news.read"

    static var unread: Bool { UserDefaults.standard.string(forKey: key) != news }

    /// Also for someone who starts with this version: to them all of it is new.
    static func read() { UserDefaults.standard.set(news, forKey: key) }
}

/// Shown once after an update that brought something. It has no background of its own, so the sheet keeps
/// its Liquid Glass; only pulled up to full height does iOS make it solid.
struct WhatsNewView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text("What's new").font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
                VStack(spacing: 12) {
                    card("person.crop.circle", "Profiles in your chats", "Tap the picture or name at the top of a chat to see their profile again.")
                    card("text.bubble", "Tell us what you think", "Something missing or not working? Go to Me and tap Send feedback.")
                }

                VStack(spacing: 12) {
                    Text("A rating helps more people find Vindhu. If you write a review too, your App Store nickname shows with it.")
                        .font(.subheadline)
                        .foregroundStyle(Palette.muted)
                        .multilineTextAlignment(.center)
                    Button { openURL(URL(string: "https://apps.apple.com/app/id6840902089?action=write-review")!) } label: {
                        Label("Rate Vindhu", systemImage: "star.fill")
                            .font(.headline)
                            .foregroundStyle(Palette.tint)
                            .padding(.horizontal, 20)
                            .frame(minHeight: 44)
                            .background(Palette.tint.opacity(0.16), in: .capsule)
                            .contentShape(.capsule)
                    }
                    .buttonStyle(.plain)
                }
                .frame(maxWidth: .infinity)
            }
            .padding(.horizontal, 20)
            .padding(.top, 32)
            .padding(.bottom, 16)
        }
        .safeAreaBar(edge: .bottom) {
            Button { dismiss() } label: {
                Text("Continue").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
            }
            .buttonStyle(.glass)
            .padding(.horizontal, 20)
            .padding(.vertical, 8)
        }
        .presentationDetents([.fraction(0.7), .large])
    }

    /// See-through, so the glass behind it stays visible.
    private func card(_ icon: String, _ title: String, _ text: String) -> some View {
        rule(icon, title, text)
            .padding(18)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Palette.tint.opacity(0.14), in: .rect(cornerRadius: 20))
    }
}

/// Opens `WhatsNewView` once, after the questions that open by themselves: iOS can lose one of two that open together.
struct WhatsNewNotice: ViewModifier {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var phase
    /// "Friendship has changed" still waits for an answer.
    var waiting: Bool
    @State private var showing = false
    /// It really came up.
    @State private var shown = false

    private var ready: Bool {
        model.whatsNew && phase == .active && !waiting && !model.notifications.unsettled && model.chat.verification.state == .idle
    }

    func body(content: Content) -> some View {
        content
            .task(id: ready) {
                guard ready else { return }
                try? await Task.sleep(for: .milliseconds(900))
                guard !Task.isCancelled, ready else { return }
                showing = true
            }
            // Something else was open, so it never came up: tried again the next time the app is opened.
            .onChange(of: phase) { if phase == .background && !shown { showing = false } }
            // A security check comes up under it, so make way for it.
            .onChange(of: model.chat.verification.state) { _, state in if state != .idle { showing = false } }
            .sheet(isPresented: $showing, onDismiss: { model.whatsNewRead() }) {
                WhatsNewView().onAppear {
                    shown = true
                    model.whatsNewShown()
                }
            }
    }
}

import SwiftUI

struct MeView: View {
    @Environment(AppModel.self) private var model
    @Binding var me: Profile
    var onUnblocked: () -> Void = {}
    @State private var editing = false
    @State private var addingMore = false
    @State private var confirmDelete = false
    /// While the server is told about a break starting or ending.
    @State private var changingBreak = false
    @State private var breakError: String?
    @State private var checkingId = false
    @State private var givingFeedback = false
    /// While the server is told about seeing only verified people.
    @State private var changingCheckedOnly = false
    /// Applied app-wide in VindhuApp.
    @AppStorage(ThemeMode.storageKey) private var themeMode = ThemeMode.system.rawValue

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                ProfileCard(profile: asOthersSee).frame(height: 520)
                // Here rather than on the card, which is what others see.
                if model.idCheck != nil, me.idChecked != true {
                    Button { checkingId = true } label: {
                        HStack(spacing: 16) {
                            Image(systemName: "checkmark.seal").frame(width: 24).foregroundStyle(Palette.muted)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Not verified yet")
                                Text("Only you see this. The badge is optional.").font(.caption).foregroundStyle(Palette.muted)
                            }
                            Spacer()
                            Image(systemName: "chevron.right").foregroundStyle(.tertiary)
                        }
                        .padding(.horizontal, 20)
                        .padding(.vertical, 14)
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .surface(20)
                }
                VStack(alignment: .leading, spacing: 10) {
                    Text("Appearance")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(Palette.muted)
                        .padding(.leading, 6)
                    Choices(options: ThemeMode.allCases.map { ($0.rawValue, $0.label) }, selection: $themeMode)
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .surface(20)
                NotificationSwitch()
                if let paused = me.paused {
                    SettingSwitch(title: "Take a break",
                                  about: paused
                                      ? "You're hidden from Discover. Only your matches, and people you've sent an interest to or got one from, still see you."
                                      : "Hides you from Discover until you come back. Your matches and chats stay.",
                                  busy: changingBreak,
                                  // Shows where it's going while the server is told.
                                  on: Binding(get: { paused != changingBreak }, set: { setPaused($0) }))
                }
                if let fullName = me.fullName {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Your full name").font(.subheadline.weight(.medium)).foregroundStyle(Palette.muted)
                        Text(fullName)
                        Text("Only you see this. Others see \"\(asOthersSee.displayName)\".").font(.caption).foregroundStyle(Palette.muted)
                    }
                    .padding(.horizontal, 22)
                    .padding(.vertical, 16)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .surface(20)
                    .accessibilityElement(children: .combine)
                }
                if me.idChecked == true {
                    let only = me.checkedOnly == true
                    SettingSwitch(title: "Verified people only",
                                  about: only
                                      ? "You and people without the badge can't find each other. Your matches, and interests still waiting for an answer, stay."
                                      : "Only see people with the \"Verified\" badge, and only be seen by them.",
                                  busy: changingCheckedOnly,
                                  on: Binding(get: { only != changingCheckedOnly }, set: { setCheckedOnly($0) }))
                }
                VStack(spacing: 0) {
                    // A quiet offer, only while nothing is filled in. No progress bar or reminders.
                    if (me.details ?? [:]).isEmpty && (me.interests ?? []).isEmpty {
                        row("Add more about you", "plus.circle") { addingMore = true }
                        Divider().padding(.leading, 56)
                    }
                    row("Edit profile", "pencil") { editing = true }
                    Divider().padding(.leading, 56)
                    NavigationLink { SecurityView(idChecks: model.idCheck != nil || me.idChecked == true) } label: { rowLabel("Privacy & security", "lock.shield") }
                        .buttonStyle(.plain)
                    Divider().padding(.leading, 56)
                    NavigationLink { BlockedView(onUnblocked: onUnblocked) } label: { rowLabel("Blocked people", "hand.raised") }
                        .buttonStyle(.plain)
                    Divider().padding(.leading, 56)
                    row(model.isDemo ? "Leave demo" : "Sign out", "rectangle.portrait.and.arrow.right") { model.signOut() }
                    if !model.isDemo {
                        Divider().padding(.leading, 56)
                        row("Delete account", "trash", role: .destructive) { confirmDelete = true }
                    }
                }
                .surface(20)
                about
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
        }
        .tabScreen("Me", subtitle: me.paused == true ? "You're taking a break" : model.isDemo ? "Demo mode · sample data" : "How others see you")
        .appBackground()
        .task {
            guard me.idChecked != true, let now = await model.refreshIdCheck() else { return }
            // Only this: something else may have been changed here since it was asked.
            me.idChecked = true
            me.fullName = now.fullName
            me.checkedOnly = now.checkedOnly
        }
        .alert("Vindhu", isPresented: Binding(get: { breakError != nil }, set: { if !$0 { breakError = nil } })) {
            Button("OK") {}
        } message: {
            Text(breakError ?? "")
        }
        .navigationDestination(isPresented: $editing) {
            ProfileEditView(existing: me) { me = $0 }
        }
        .navigationDestination(isPresented: $addingMore) {
            ProfileEditView(existing: me, startAtMore: true) { me = $0 }
        }
        .navigationDestination(isPresented: $checkingId) {
            IdCheckView(me: $me)
        }
        .navigationDestination(isPresented: $givingFeedback) { FeedbackView() }
        .onAppear {
            if model.demoStart == .idcheck, me.idChecked != true { checkingId = true }
            if model.demoStart == .feedback { givingFeedback = true }
        }
        .navigationDestination(isPresented: $confirmDelete) {
            DeleteAccountView { model.deleteAccount() }
        }
    }

    private func setPaused(_ paused: Bool) {
        guard !changingBreak else { return }
        changingBreak = true
        Task {
            defer { changingBreak = false }
            do {
                try await model.repository.setPaused(paused)
                me.paused = paused
            } catch {
                breakError = friendlyMessage(error, fallback: "Couldn't change that. Check your connection and try again.")
            }
        }
    }

    private func setCheckedOnly(_ on: Bool) {
        guard !changingCheckedOnly else { return }
        changingCheckedOnly = true
        Task {
            defer { changingCheckedOnly = false }
            do {
                try await model.repository.setCheckedOnly(on)
                me.checkedOnly = on
                // Discover shows other people now.
                onUnblocked()
            } catch {
                breakError = friendlyMessage(error, fallback: "Couldn't change that. Check your connection and try again.")
            }
        }
    }

    /// Others get "Anonymous" from the API while the name is hidden.
    private var asOthersSee: Profile {
        var p = me
        if p.nameHidden { p.displayName = "Anonymous" }
        return p
    }

    /// What Vindhu is, its website, where to get help, and the policies.
    private var about: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("About")
                .font(.subheadline.weight(.medium))
                .foregroundStyle(Palette.muted)
                .padding(.horizontal, 20)
                .padding(.top, 16)
            Text("Vindhu is a free, open-source marriage app made by an independent developer. There are no ads and nothing to buy. Chats are end-to-end encrypted.")
                .font(.subheadline)
                .padding(.horizontal, 20)
                .padding(.vertical, 8)
            Link(destination: URL(string: "https://vindhu.date")!) { rowLabel("Website: vindhu.date", "globe") }
                .buttonStyle(.plain)
            Divider().padding(.leading, 56)
            row("Send feedback", "text.bubble") { givingFeedback = true }
            Divider().padding(.leading, 56)
            Link(destination: URL(string: "mailto:feedback@vindhu.date")!) { rowLabel("Help: feedback@vindhu.date", "envelope") }
                .buttonStyle(.plain)
            Divider().padding(.leading, 56)
            Link(destination: URL(string: "https://vindhu.date/terms")!) { rowLabel("Terms of use", "doc.text") }
                .buttonStyle(.plain)
            Divider().padding(.leading, 56)
            Link(destination: URL(string: "https://vindhu.date/privacy")!) { rowLabel("Privacy policy", "hand.raised") }
                .buttonStyle(.plain)
            Divider().padding(.leading, 56)
            Link(destination: URL(string: "https://vindhu.date/child-safety")!) { rowLabel("Child safety", "figure.and.child.holdinghands") }
                .buttonStyle(.plain)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .surface(20)
    }

    private func row(_ title: String, _ icon: String, role: ButtonRole? = nil, action: @escaping () -> Void) -> some View {
        Button(role: role, action: action) { rowLabel(title, icon, destructive: role == .destructive) }
            .buttonStyle(.plain)
    }

    private func rowLabel(_ title: String, _ icon: String, destructive: Bool = false) -> some View {
        HStack(spacing: 16) {
            Image(systemName: icon).frame(width: 24).foregroundStyle(destructive ? Color.red : Palette.muted)
            Text(title).foregroundStyle(destructive ? .red : .primary)
            Spacer()
            Image(systemName: "chevron.right").foregroundStyle(.tertiary)
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 14)
        .contentShape(.rect)
    }
}

/// Deleting the account on its own screen: what goes, and typing DELETE before the button works.
struct DeleteAccountView: View {
    @Environment(AppModel.self) private var model
    var onDelete: () -> Void
    @State private var typed = ""
    @Environment(\.dismiss) private var dismiss

    private var ready: Bool { typed.trimmingCharacters(in: .whitespaces) == "DELETE" }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 10) {
                    Text("This deletes, for good:").font(.headline)
                    ForEach([
                        "Your profile, so nobody can find you",
                        "Interests you've sent and received, and your favourites",
                        "Your matches and your chat account, so your chats end",
                    ], id: \.self) { line in
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text("•").foregroundStyle(.red)
                            Text(line).font(.subheadline)
                        }
                    }
                    Text("Messages you already sent may stay on the other person's phone. This can't be undone.")
                        .font(.subheadline)
                        .foregroundStyle(Palette.muted)
                }
                .padding(20)
                .frame(maxWidth: .infinity, alignment: .leading)
                .surface(20)

                VStack(alignment: .leading, spacing: 8) {
                    Text("Type DELETE to confirm").font(.subheadline.weight(.medium)).foregroundStyle(Palette.muted)
                    TextField("DELETE", text: $typed)
                        .textInputAutocapitalization(.characters)
                        .autocorrectionDisabled()
                        .accessibilityLabel("Type DELETE to confirm")
                        .padding(.horizontal, 16)
                        .frame(minHeight: 48)
                        .surface(12)
                }

                Button(role: .destructive) {
                    onDelete()
                } label: {
                    Label(model.deleting ? "Deleting your account…" : "Delete my account", systemImage: "trash")
                        .font(.headline)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 8)
                }
                .buttonStyle(.borderedProminent)
                .buttonBorderShape(.capsule)
                .controlSize(.large)
                .tint(.red)
                .disabled(!ready || model.deleting)

                Button { dismiss() } label: {
                    Text("Cancel").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
                }
                .buttonStyle(.bordered)
                .buttonBorderShape(.capsule)
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
        }
        .appBackground()
        .navigationTitle("Delete account")
        .navigationBarBackButtonHidden(model.deleting)
        .disabled(model.deleting)
    }
}

struct SecurityView: View {
    var idChecks = false

    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                section("What Vindhu's server can't see", "eye.slash", [
                    "Your messages. They're encrypted on your phone and only your match's phone can decrypt them.",
                    "The keys that unlock your chats. Your chat backup on the server is encrypted with a recovery key only you have.",
                ])
                section("What it does see", "checkmark.circle", [
                    "Your email address (to sign in; other people on Vindhu never see it).",
                    "Your profile, so it can show it to possible matches, and whether you're taking a break.",
                    "Who sent interests to whom, who matched, and when.",
                    "That a chat exists and when messages are sent, but not what they say.",
                    "Messages you choose to include when you report someone.",
                    "If you turn on notifications: where Apple can reach the app on your phone. Apple passes on that there's something new, and isn't told who or what.",
                ] + (idChecks ? ["If you get the \"Verified\" badge: your full name, that you were checked and when, and a scrambled code made from your ID number. Other people never see your full name. The server compares your card with what you gave and forgets it, and never gets your selfie."] : []))
                BackupSection()
                VStack(alignment: .leading, spacing: 6) {
                    Text("Check it yourself").font(.headline)
                    Text("Vindhu's code is open source, so anyone can review the app and the server. The chat encryption uses the open Matrix protocol.")
                        .font(.subheadline).foregroundStyle(Palette.muted)
                }
                .padding(20)
                .frame(maxWidth: .infinity, alignment: .leading)
                .surface(20)
            }
            .padding(.horizontal, 16)
        }
        .appBackground()
        .navigationTitle("Privacy & security")
    }

    private func section(_ title: String, _ icon: String, _ points: [String]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(title, systemImage: icon).font(.headline)
            ForEach(points, id: \.self) { Text("•  \($0)").font(.subheadline).foregroundStyle(Palette.muted) }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .surface(20)
    }
}

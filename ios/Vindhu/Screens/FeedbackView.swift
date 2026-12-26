import SwiftUI

/// The longest feedback the API keeps whole.
private let feedbackMax = 2000

/// A note to the people who make Vindhu, with an address only if they'd like an answer.
struct FeedbackView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var message = ""
    @State private var email = ""
    @State private var sent = false
    @State private var busy = false
    @State private var error: String?

    private var trimmedMessage: String { message.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var trimmedEmail: String { email.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if sent { thanks } else { form }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
        }
        .scrollDismissesKeyboard(.interactively)
        .appBackground()
        .navigationTitle("Send feedback")
    }

    @ViewBuilder private var form: some View {
        Text("Something broken, missing or good? Tell us. To report a person, use Report on their profile or in the chat.")
            .font(.subheadline).foregroundStyle(Palette.muted).padding(.horizontal, 6)
        VStack(alignment: .leading, spacing: 8) {
            Text("Your feedback").font(.subheadline.weight(.medium)).foregroundStyle(Palette.muted).padding(.leading, 6)
            TextField("What happened, or what would you change?", text: $message, axis: .vertical)
                .limited($message, to: feedbackMax)
                .lineLimit(5...12)
                .fieldStyle()
                .accessibilityLabel("Your feedback")
            if message.utf16.count > feedbackMax - 200 {
                Text("\(feedbackMax - message.utf16.count) left").font(.caption2).foregroundStyle(Palette.muted).padding(.leading, 6)
            }
        }
        VStack(alignment: .leading, spacing: 8) {
            Text("Email (optional)").font(.subheadline.weight(.medium)).foregroundStyle(Palette.muted).padding(.leading, 6)
            TextField("Only if you'd like an answer", text: $email)
                .limited($email, to: 254)
                .keyboardType(.emailAddress)
                .textContentType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .fieldStyle()
                .accessibilityLabel("Email, only if you'd like an answer")
        }
        Text("We also get the app's version, your phone's model and system version, and which account it's from. Never your chats.")
            .font(.footnote).foregroundStyle(Palette.muted).padding(.horizontal, 6)
        if let error { Text(error).font(.subheadline).foregroundStyle(.red).padding(.horizontal, 6) }
        Button { Task { await send() } } label: {
            Text(busy ? "Sending…" : "Send").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
        }
        .buttonStyle(.primary)
        .disabled(busy || trimmedMessage.isEmpty)
    }

    @ViewBuilder private var thanks: some View {
        Text("Thank you").font(.headline).padding(.horizontal, 6)
        Text(trimmedEmail.isEmpty ? "Your feedback was sent." : "Your feedback was sent. If we have an answer, we'll write to \(trimmedEmail).")
            .font(.subheadline).foregroundStyle(Palette.muted).padding(.horizontal, 6)
        Button { dismiss() } label: {
            Text("Done").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
        }
        .buttonStyle(.bordered)
        .buttonBorderShape(.capsule)
    }

    private func send() async {
        guard !busy else { return }
        busy = true
        error = nil
        defer {
            busy = false
            AccessibilityNotification.Announcement(sent ? "Thank you. Your feedback was sent." : error ?? "").post()
        }
        do {
            try await model.repository.sendFeedback(trimmedMessage, email: trimmedEmail.isEmpty ? nil : trimmedEmail)
            sent = true
        } catch let e as APIError where e.code == "email_invalid" {
            error = "Check the email address, or leave it empty."
        } catch let e as APIError where e.status == 429 {
            error = "That's all the feedback we can take today. Try again tomorrow, or write to feedback@vindhu.date."
        } catch {
            self.error = friendlyMessage(error, fallback: "Couldn't send it. You can also write to feedback@vindhu.date.")
        }
    }
}

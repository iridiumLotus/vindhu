import SwiftUI

/// The server sends at most one code per address every 30 seconds.
private let resendWait: TimeInterval = 30

struct SignInView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var scheme
    @State private var email = ""
    @State private var code = ""
    @State private var codeSent = false
    @State private var devHint: String?
    @State private var busy = false
    /// A verify is in flight. Checked synchronously at the top of submit() so a rapid double-tap
    /// (which fires before SwiftUI re-renders the .disabled button) can't submit the same code twice.
    @State private var verifying = false
    /// A code was verified successfully. Codes are single-use on the server, so re-submitting one
    /// 401s as "code_expired"; this stops a late/second attempt from overwriting the signed-in state.
    @State private var verified = false
    @State private var error: String?
    @State private var notice: String?
    @State private var resendAt = Date.distantPast
    /// Where the last code went.
    @State private var sentTo: String?

    private var trimmedEmail: String { email.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var emailLooksValid: Bool {
        trimmedEmail.range(of: "^[^@\\s]+@[^@\\s]+\\.[^@\\s]{2,}$", options: .regularExpression) != nil
    }

    var body: some View {
        ScrollingPage {
            Text(codeSent ? "Enter your code" : "Your email")
                .font(.largeTitle.weight(.semibold))
            Text(codeSent
                 ? "We sent a 6-digit code to \(trimmedEmail). Check your spam folder if you don't see it."
                 : "We'll email you a code. Other people on Vindhu never see your email. New accounts need a Gmail, iCloud, Outlook, Yahoo or Proton address. This helps keep out temporary email addresses.")
                .foregroundStyle(Palette.muted)
                .padding(.top, 6)

            Group {
                if codeSent {
                    TextField("000000", text: $code)
                        .keyboardType(.numberPad)
                        .textContentType(.oneTimeCode)
                        .accessibilityLabel("6-digit code")
                        .font(.title2.monospacedDigit())
                } else {
                    TextField("you@example.com", text: $email)
                        .keyboardType(.emailAddress)
                        .textContentType(.emailAddress)
                        .accessibilityLabel("Email address")
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .frame(minHeight: 52)
            .surface(12)
            .padding(.top, 24)
            .onChange(of: email) { _, v in
                let cleaned = String(v.filter { !$0.isWhitespace }.prefix(254))
                if cleaned != v { email = cleaned }
            }
            .onChange(of: code) { _, v in
                let cleaned = String(v.filter(\.isNumber).prefix(6))
                if cleaned != v { code = cleaned }
            }

            if codeSent {
                if let devHint {
                    Text("Test code (filled in for you): \(devHint)").font(.caption).foregroundStyle(Palette.muted).padding(.top, 8)
                }
                // Counts down to when the server will send another code.
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    let left = max(0, Int(resendAt.timeIntervalSince(context.date).rounded(.up)))
                    Button {
                        Task { await sendCode() }
                    } label: {
                        Text(left > 0 ? String(format: "Resend code in %d:%02d", left / 60, left % 60) : "Resend code")
                            .font(.subheadline.weight(.semibold))
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(left > 0 || busy ? Palette.muted : Palette.of(scheme).accent)
                    .disabled(left > 0 || busy)
                }
                .padding(.top, 12)
            }
            if let notice {
                Text(notice).foregroundStyle(Palette.muted).padding(.top, 8)
            }
            if let error {
                Text(error).foregroundStyle(.red).padding(.top, 12)
            }
            Spacer(minLength: 16)
            Button {
                Task { await submit() }
            } label: {
                Text(busy ? "Please wait…" : codeSent ? "Verify" : "Send code")
                    .font(.headline)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
            }
            .buttonStyle(.primary)
            .disabled(busy || (codeSent ? code.count != 6 : !emailLooksValid))
            .padding(.bottom, 16)
        }
        .appBackground()
        .toolbar {
            if codeSent {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Change email", systemImage: "chevron.left") {
                        codeSent = false; code = ""; error = nil; notice = nil; verified = false
                    }
                }
            }
        }
        .navigationBarBackButtonHidden(codeSent)
    }

    private func submit() async {
        if !codeSent {
            await sendCode()
            return
        }
        // signedIn() keeps this view on screen while it loads the profile, so without a guard a
        // second tap (or a tap after success) re-verifies the now-used code and its 401 clobbers the
        // signed-in state. Bail synchronously before the first await.
        guard !verifying, !verified else { return }
        verifying = true
        busy = true
        error = nil
        notice = nil
        defer { busy = false; verifying = false }
        do {
            let r = try await model.api.verifyEmailCode(email: trimmedEmail, code: code)
            verified = true
            await model.signedIn(token: r.token)
        } catch {
            self.error = message(for: error)
        }
    }

    /// Sends the first code, or a new one from the code step.
    private func sendCode() async {
        error = nil
        notice = nil
        // Back from the address with the same one: the code already on its way still works.
        if !codeSent, sentTo == trimmedEmail, Date() < resendAt {
            code = devHint ?? ""
            codeSent = true
            return
        }
        busy = true
        defer { busy = false }
        let address = trimmedEmail
        do {
            let r = try await model.api.requestEmailCode(email: address)
            sentTo = address
            devHint = r.devCode
            if let c = r.devCode { code = c }
            // A fresh, unused code: allow verifying again.
            verified = false
            if codeSent { notice = "We sent a new code." }
            codeSent = true
            resendAt = Date().addingTimeInterval(resendWait)
        } catch {
            self.error = message(for: error)
            // A limit with a known end: count down to it before offering a new code again.
            if let e = error as? APIError, let seconds = e.retryAfter {
                resendAt = max(resendAt, Date().addingTimeInterval(TimeInterval(seconds)))
            }
        }
    }

    private func message(for error: Error) -> String {
        if let e = error as? APIError {
            switch e.code {
            case "invalid_email": return "Enter a valid email address."
            case "invalid_code": return "That code didn't work. Check it and try again."
            case "email_failed": return "Couldn't send the email. Try again in a minute."
            default: break
            }
        }
        return friendlyMessage(error)
    }
}

import SwiftUI

struct ProfileEditView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dismiss) private var dismiss

    var existing: Profile?
    /// Opens at the optional answers.
    var startAtMore = false
    /// There's no Back in a sheet.
    var inSheet = false
    var onSaved: ((Profile) -> Void)?

    @State private var name = ""
    @State private var gender = ""
    /// Nothing until it's picked, so a made-up date is never saved.
    @State private var birthDate: Date?
    @State private var pickingBirthDate = false
    @State private var atoll = ""
    @State private var island = ""
    @State private var job = ""
    @State private var education = ""
    @State private var height = 165.0
    /// Height is optional: the slider stays greyed out until the person picks one.
    @State private var heightSet = false
    @State private var marital = ""
    @State private var lookingFor = "marriage"
    /// They chose friendship when it still meant the opposite gender: only choosing it again says they want what it is now.
    @State private var friendshipUnanswered = false
    @State private var nameHidden = false
    @State private var art: Int?
    @State private var artHue: Int?
    @State private var about = ""
    @State private var details: [String: String] = [:]
    @State private var interests: [String] = []
    @State private var shortAnswers: [Answer] = []
    /// A hidden answer that made room for another one: back once there's room again.
    @State private var setAside: Answer?
    /// The question just chosen: the keyboard goes to it.
    @State private var chosenQuestion: String?
    @State private var busy = false
    @State private var error: String?
    @State private var mismatch: String?
    /// The answers as loaded, to tell whether leaving would lose something.
    @State private var loadedAnswers: String?
    @State private var confirmDiscard = false
    @State private var deleting = false
    @State private var jumped = false
    @Environment(\.dynamicTypeSize) private var textSize

    // Days are counted in UTC, like the server does: some places skipped a midnight, and it decides who is 18.
    fileprivate static let utcCalendar: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = .gmt
        return c
    }()

    fileprivate static let isoDay: DateFormatter = {
        let f = DateFormatter()
        f.calendar = utcCalendar
        f.timeZone = .gmt
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    // Only these are required; everything else can stay empty.
    private var missing: [String] {
        var out: [String] = []
        if name.trimmed.isEmpty { out.append("name") }
        if gender.isEmpty { out.append("gender") }
        if birthDate == nil { out.append("birth date") }
        if marital.isEmpty { out.append("status") }
        return out
    }

    /// What was chosen, or the first answer while that one isn't offered: tapping Married by mistake doesn't change it for good.
    private var seeking: String {
        let offered = lookingForOptions(gender: gender, maritalStatus: marital)
        return offered.contains { $0.0 == lookingFor } ? lookingFor : offered[0].0
    }

    private var lookingForNote: String? {
        if friendshipUnanswered, lookingForOptions(gender: gender, maritalStatus: marital).count > 1 { return oldFriendshipNote }
        return friendshipNote(gender: gender, maritalStatus: marital, lookingFor: seeking)
    }

    /// Everything on the form as one text.
    private var answers: String {
        var all: [String] = [name, gender, atoll, island, job, education, marital, seeking, about]
        all.append(birthDate.map(Self.isoDay.string(from:)) ?? "")
        all.append(heightSet ? "\(Int(height))" : "")
        all.append("\(friendshipUnanswered)")
        all.append("\(nameHidden)")
        all.append(art.map(String.init) ?? "")
        all.append(artHue.map(String.init) ?? "")
        all += details.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }
        all += interests.sorted()
        all += shortAnswers.map { "\($0.question)=\($0.answer)" }
        return all.joined(separator: "\u{1F}")
    }

    private var prompts: [(String, String)] { answerPrompts(friends: seeking == "friendship" && !friendshipUnanswered) }

    /// The short answers that go with what they're looking for now.
    private var offeredAnswers: [Answer] { shortAnswers.filter { a in prompts.contains { $0.0 == a.question } } }

    private var changed: Bool { loadedAnswers != nil && loadedAnswers != answers }

    /// Moving the slider is what sets a height; loading a profile or clearing doesn't.
    private var heightBinding: Binding<Double> {
        Binding(get: { height }, set: { height = $0; heightSet = true })
    }

    // Split into parts: one long modifier chain is too much for the Swift type checker.
    var body: some View {
        leaving(saving(openingAtMore))
            .sheet(isPresented: $pickingBirthDate) {
                BirthDatePicker { birthDate = $0; pickingBirthDate = false }
                    .presentationDetents([.medium, .large])
            }
    }

    private var openingAtMore: some View {
        ScrollViewReader { scroll in
            form.task {
                guard startAtMore, !jumped else { return }
                jumped = true
                // Once the form is laid out.
                try? await Task.sleep(for: .milliseconds(150))
                scroll.scrollTo("more", anchor: .top)
            }
            // With large text on a small phone what's written grows behind the keyboard.
            .onChange(of: shortAnswers) { old, new in
                // Only while writing, not when a question is chosen or removed.
                if old.map(\.question) == new.map(\.question) { keepCursorInSight() }
            }
            .onChange(of: about) { keepCursorInSight() }
        }
    }

    /// Save stays in view once something changed: the form is long. So does what went wrong.
    private func saving<V: View>(_ content: V) -> some View {
        content
            .toolbar {
                if changed && existing != nil {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button(busy ? "Saving…" : "Save", action: check).disabled(!missing.isEmpty || busy)
                    }
                }
            }
            .safeAreaInset(edge: .top) {
                if existing != nil, let error {
                    Text(error).font(.subheadline).foregroundStyle(.red).padding(.horizontal, 20).padding(.vertical, 8)
                        .frame(maxWidth: .infinity, alignment: .leading).background(.bar)
                }
            }
    }

    /// Saves, after a question if status and looking for don't fit together.
    private func check() {
        let changed = marital != existing?.maritalStatus || seeking != existing?.lookingFor
        mismatch = changed ? statusMismatch(gender: gender, maritalStatus: marital, lookingFor: seeking) : nil
        if mismatch == nil { Task { await save() } }
    }

    /// Asks before unsaved changes are lost.
    private func leaving<V: View>(_ content: V) -> some View {
        content
            .navigationBarBackButtonHidden(changed)
            // Tapping a tab would leave without asking.
            .toolbar(existing == nil ? .automatic : .hidden, for: .tabBar)
            .toolbar {
                if changed && existing != nil {
                    ToolbarItem(placement: .topBarLeading) {
                        Button("Back", systemImage: "chevron.left") { confirmDiscard = true }
                    }
                } else if inSheet {
                    ToolbarItem(placement: .topBarLeading) { Button("Close", systemImage: "xmark") { dismiss() } }
                }
            }
            .interactiveDismissDisabled(changed)
            .alert("Discard changes?", isPresented: $confirmDiscard) {
                Button("Discard", role: .destructive) { dismiss() }
                Button("Keep editing", role: .cancel) {}
            } message: {
                Text("Your changes haven't been saved.")
            }
            .navigationDestination(isPresented: $deleting) {
                DeleteAccountView { model.deleteAccount() }
            }
    }

    private var form: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text("\(ContactWords(friends: existing?.friends == true).shownTo) Please write in English letters.").foregroundStyle(Palette.muted)
                if existing == nil {
                    Text("Profiles have no photos. People see a flower instead. Later you can choose another flower or a sea picture. You can only send photos in a chat.").foregroundStyle(Palette.muted)
                }

                field("Name", Dv.name) {
                    // With the badge, the name others see can be any part of the one that was on their ID card.
                    // A server that doesn't send that one yet doesn't let them change it either.
                    if existing?.idChecked == true, existing?.fullName == nil {
                        Text(name).padding(.horizontal, 6).padding(.top, 8)
                        Text("It matches your ID card, so it can't be changed.").font(.caption2).foregroundStyle(Palette.muted)
                    } else {
                        TextField("Your first name", text: $name).limited($name, to: 40).textInputAutocapitalization(.words).fieldStyle().accessibilityLabel("Name")
                    }
                    if let fullName = existing?.fullName {
                        Text("The name others see. It can be any part of your full name, \(fullName). Only you see your full name, and it can't be changed because it matches your ID card.")
                            .font(.caption2).foregroundStyle(Palette.muted)
                    }
                    Toggle(isOn: $nameHidden) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Keep my name hidden")
                            Text("Others see \"Anonymous\". You can share names in a chat once you both agree.")
                                .font(.caption)
                                .foregroundStyle(Palette.muted)
                        }
                    }
                    .tint(Palette.of(scheme).accent)
                    .padding(.horizontal, 6)
                    .padding(.top, 4)
                }
                // Card art is a later customisation, not part of sign-up: new profiles start on Auto.
                if let existing {
                    field("Card", Dv.art) {
                        ArtPicker(saved: existing, hue: artHue, selection: $art)
                            // A colour that doesn't suit the new picture goes back to the original one.
                            .onChange(of: art) { artHue = hueFor(existing, art: art, hue: artHue) }
                    }
                    field("Colour", Dv.colour) {
                        HuePicker(saved: existing, art: art, selection: $artHue)
                        Text("How your card looks to others, instead of a photo. Auto picks one for you.")
                            .font(.caption2).foregroundStyle(Palette.muted)
                    }
                }
                if existing == nil {
                    field("Gender", Dv.gender) {
                        Choices(options: [("female", "Woman"), ("male", "Man")], selection: $gender)
                        Text("You can't change this later.").font(.caption2).foregroundStyle(Palette.muted)
                    }
                }
                field("Birth date", Dv.birthDate) {
                    // The badge says it's the one on their ID card, so the server doesn't change it any more.
                    if existing?.idChecked == true {
                        Text(birthDate.map { birthDateLabel($0) } ?? "").padding(.horizontal, 6).padding(.vertical, 8)
                    } else {
                        Button { pickingBirthDate = true } label: {
                            HStack {
                                Text(birthDate.map { birthDateLabel($0) } ?? "Choose date")
                                    .foregroundStyle(birthDate == nil ? Palette.muted : Color.primary)
                                Spacer()
                                Image(systemName: "calendar").foregroundStyle(Palette.muted)
                            }
                            .fieldStyle()
                            .contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Birth date, \(birthDate.map { birthDateLabel($0) } ?? "not set")")
                    }
                    Text(existing?.idChecked == true ? "Private. It matches your ID card, so it can't be changed." : "Private. Only your age is shown to others.")
                        .font(.caption2).foregroundStyle(Palette.muted)
                }
                field("Atoll (optional)", Dv.atoll) {
                    Menu {
                        Button("Not set") { atoll = "" }
                        ForEach(atolls, id: \.self) { a in Button(a) { atoll = a } }
                    } label: {
                        HStack {
                            Text(atoll.isEmpty ? "Not set" : atoll).foregroundStyle(atoll.isEmpty ? Palette.muted : Color.primary)
                            Spacer()
                            Image(systemName: "chevron.up.chevron.down").foregroundStyle(Palette.muted)
                        }
                        .fieldStyle()
                    }
                    .accessibilityLabel("Atoll, \(atoll.isEmpty ? "not set" : atoll)")
                }
                field("Island (optional)", Dv.island) { TextField("e.g. Malé, Hithadhoo", text: $island).limited($island, to: 60).textInputAutocapitalization(.words).fieldStyle().accessibilityLabel("Island") }
                field("Job (optional)", Dv.job) { TextField("e.g. Teacher", text: $job).limited($job, to: 60).fieldStyle().accessibilityLabel("Job") }
                field("Education (optional)", Dv.education) { TextField("e.g. Degree", text: $education).limited($education, to: 60).fieldStyle().accessibilityLabel("Education") }
                field("Height (optional)", Dv.height) {
                    VStack(alignment: .leading) {
                        HStack {
                            Text(heightSet ? "\(Int(height)) cm" : "Not set (slide to add)")
                                .foregroundStyle(heightSet ? Color.primary : Palette.muted)
                            Spacer()
                            if heightSet {
                                Button("Clear") { heightSet = false }
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(Palette.of(scheme).accent)
                                    .buttonStyle(.plain)
                            }
                        }
                        // Greyed out until the person actually picks a height.
                        Slider(value: heightBinding, in: 140...200, step: 1)
                            .tint(heightSet ? Palette.of(scheme).accent : Color.secondary)
                            .accessibilityLabel("Height")
                            .accessibilityValue(heightSet ? "\(Int(height)) centimetres" : "Not set")
                    }
                    .fieldStyle()
                }
                field("Status", Dv.status) {
                    Choices(options: maritalOptions, selection: $marital)
                    // Never filled in for them, so nobody is shown as "Never married" without saying so.
                    if marital.isEmpty {
                        Text("Choose one. It's shown on your profile.").font(.caption2).foregroundStyle(Palette.of(scheme).accent)
                    }
                }
                field("Looking for", Dv.lookingFor) {
                    Choices(options: lookingForOptions(gender: gender, maritalStatus: marital),
                            selection: Binding(get: { seeking }, set: { lookingFor = $0; friendshipUnanswered = false }))
                    if let note = lookingForNote {
                        Text(note).font(.caption2).foregroundStyle(Palette.muted)
                    }
                }
                field("About you (optional)", Dv.about) {
                    TextField("What matters to you? What are you looking for?", text: $about, axis: .vertical)
                        .limited($about, to: 500)
                        .lineLimit(4...8)
                        .fieldStyle()
                        .accessibilityLabel("About you")
                    if about.utf16.count > 400 {
                        Text("\(500 - about.utf16.count) left").font(.caption2).foregroundStyle(Palette.muted)
                    }
                }
                // Sign-up stays short: these are offered once the profile exists, with no nagging to finish them.
                if existing != nil {
                    inYourWords
                    VStack(alignment: .leading, spacing: 2) {
                        Text("More about you").font(.headline)
                        Text("All optional. Tap an answer again to clear it.").font(.subheadline).foregroundStyle(Palette.muted)
                    }
                    .padding(.horizontal, 6)
                    .padding(.top, 10)
                    ForEach(detailFields, id: \.key) { f in
                        field(f.label, "") { Choices(options: f.options.map { ($0.value, $0.choice) }, selection: detailBinding(f.key)) }
                    }
                    field("Interests (up to \(maxInterests))", "") {
                        ChipFlow(spacing: 8, lineSpacing: textSize.isAccessibilitySize ? 8 : 0) {
                            ForEach(interestOptions, id: \.0) { key, label in
                                let on = interests.contains(key)
                                InterestChip(label: label, selected: on) {
                                    if on { interests.removeAll { $0 == key } } else { interests.append(key) }
                                }
                                .disabled(!on && interests.count >= maxInterests)
                            }
                        }
                    }
                }
                if existing == nil, let error { Text(error).foregroundStyle(.red) }
                Button(action: check) {
                    Text(busy ? "Saving…" : "Save profile").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
                }
                .buttonStyle(.primary)
                .disabled(!missing.isEmpty || busy)
                .padding(.top, 12)
                if !missing.isEmpty {
                    Text("Still needed: \(missing.joined(separator: ", "))")
                        .font(.subheadline)
                        .foregroundStyle(Palette.muted)
                        .frame(maxWidth: .infinity)
                }
                // While signing up there's no Me tab yet, so leaving is offered here.
                if existing == nil { leaveButtons }
                Spacer(minLength: 12)
            }
            .padding(.horizontal, 20)
        }
        .scrollDismissesKeyboard(.interactively)
        .appBackground()
        .pageTitle(existing == nil ? "Create your profile" : "Edit profile")
        .alert("Check your answers", isPresented: Binding(get: { mismatch != nil }, set: { if !$0 { mismatch = nil } }), presenting: mismatch) { _ in
            Button("Change it", role: .cancel) {}
            Button("Save as it is") { Task { await save() } }
        } message: { Text($0) }
        .onAppear(perform: load)
        .englishLetters($name, saved: existing?.displayName)
        .englishLetters($island, saved: existing?.island)
        .englishLetters($job, saved: existing?.job)
        .englishLetters($education, saved: existing?.education)
        .englishLetters($about, saved: existing?.about)
    }

    /// Short answers to questions of their choice.
    @ViewBuilder
    private var inYourWords: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("In your words").font(.headline)
            Text("Answer up to three. It helps people see who you are.").font(.subheadline).foregroundStyle(Palette.muted)
        }
        .padding(.horizontal, 6)
        .padding(.top, 10)
        .id("more")
        ForEach(offeredAnswers, id: \.question) { a in
            ShortAnswerField(prompt: prompts.first { $0.0 == a.question }?.1 ?? "", saved: existing?.answers?.first { $0.question == a.question }?.answer,
                             justChosen: a.question == chosenQuestion, text: answerBinding(a.question)) {
                shortAnswers.removeAll { $0.question == a.question }
                if let back = setAside { shortAnswers.append(back) }
                setAside = nil
            }
                // Only now: not when this answer is hidden for a while and comes back.
                .onAppear { if a.question == chosenQuestion { chosenQuestion = nil } }
        }
        let left = prompts.filter { p in !shortAnswers.contains { $0.question == p.0 } && setAside?.question != p.0 }
        if offeredAnswers.count < maxAnswers && !left.isEmpty {
            Menu {
                ForEach(left, id: \.0) { question, prompt in
                    Button(prompt) {
                        chosenQuestion = question
                        // One that isn't offered now makes room for it, but only if there's none.
                        if shortAnswers.count >= maxAnswers {
                            let offered = offeredAnswers
                            setAside = shortAnswers.first { a in !offered.contains { $0.question == a.question } }
                            shortAnswers = offered
                        }
                        shortAnswers.append(Answer(question: question, answer: ""))
                    }
                }
            } label: {
                Label("Choose a question", systemImage: "plus")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Palette.of(scheme).accent)
                    .frame(maxWidth: .infinity, minHeight: 52)
                    .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Palette.of(scheme).accent.opacity(0.6), style: StrokeStyle(lineWidth: 1.5, dash: [6, 5])))
                    .contentShape(.rect)
            }
        }
    }

    private func answerBinding(_ question: String) -> Binding<String> {
        Binding(get: { shortAnswers.first { $0.question == question }?.answer ?? "" },
                set: { new in if let i = shortAnswers.firstIndex(where: { $0.question == question }) { shortAnswers[i].answer = new } })
    }

    private var leaveButtons: some View {
        HStack(spacing: 32) {
            Button("Sign out") { model.signOut() }
            Button("Delete account") { deleting = true }
        }
        .buttonStyle(.plain)
        .font(.subheadline)
        .foregroundStyle(Palette.muted)
        .frame(maxWidth: .infinity, minHeight: 44)
    }

    /// Tapping the chosen answer again clears it.
    private func detailBinding(_ key: String) -> Binding<String> {
        Binding(get: { details[key] ?? "" }, set: { details[key] = details[key] == $0 ? nil : $0 })
    }

    private func field<C: View>(_ en: String, _ dv: String, @ViewBuilder content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            BilingualLabel(english: en, dhivehi: dv).padding(.horizontal, 6)
            content()
        }
    }

    private func load() {
        guard let p = existing, loadedAnswers == nil else { return }
        name = p.displayName
        gender = p.gender
        birthDate = p.birthDate.flatMap(Self.isoDay.date(from:))
        atoll = p.atoll
        island = p.island
        job = p.job
        education = p.education
        height = Double(p.heightCm ?? 165)
        heightSet = p.heightCm != nil
        marital = p.maritalStatus
        lookingFor = p.lookingFor
        friendshipUnanswered = p.friendshipUnanswered
        nameHidden = p.nameHidden
        art = p.art
        artHue = p.artHue
        about = p.about
        details = p.details ?? [:]
        interests = p.interests ?? []
        shortAnswers = p.answers ?? []
        // Read back once these are set.
        DispatchQueue.main.async { loadedAnswers = answers }
    }

    private func save() async {
        guard let birthDate else { return }
        busy = true
        error = nil
        defer { busy = false }
        // Also one that isn't offered while looking for friends: only hidden from others, not lost.
        let written = Array((shortAnswers + (setAside.map { [$0] } ?? [])).map { Answer(question: $0.question, answer: $0.answer.trimmed) }
            .filter { !$0.answer.isEmpty }.prefix(maxAnswers))
        let input = ProfileInput(displayName: name.trimmed, gender: gender, birthDate: Self.isoDay.string(from: birthDate),
                                 atoll: atoll, island: island.trimmed, job: job.trimmed, education: education.trimmed,
                                 heightCm: heightSet ? Int(height) : nil, maritalStatus: marital, about: about.trimmed,
                                 lookingFor: seeking, nameHidden: nameHidden, art: art, artHue: artHue,
                                 details: existing == nil ? nil : details, interests: existing == nil ? nil : interests,
                                 answers: existing == nil ? nil : written,
                                 friendsOwnGender: !friendshipUnanswered)
        do {
            let saved = try await model.repository.saveProfile(input)
            if let onSaved {
                onSaved(saved)
                dismiss()
            } else {
                model.profileSaved(saved)
            }
        } catch let e as APIError where e.code == "name_not_in_full_name" {
            error = "Your name has to be part of your full name. Nothing was saved."
        } catch let e as APIError where e.status == 400 {
            error = "Something here wasn't accepted. Check your birth date (you must be 18 or older) and what you wrote."
        } catch {
            self.error = "Couldn't save. Try again."
        }
    }
}

/// Scrolls to the cursor of the text being written, only if it's out of sight. Not with `scrollTo`: after a menu or
/// another field that can overlook the keyboard, and leaves the cursor behind it.
@MainActor private func keepCursorInSight() {
    Task {
        // Once the field has grown.
        try? await Task.sleep(for: .milliseconds(50))
        @MainActor func writing(in view: UIView) -> UIView? {
            if view.isFirstResponder { return view }
            for v in view.subviews { if let found = writing(in: v) { return found } }
            return nil
        }
        let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
        guard let window, let text = writing(in: window) as? UITextView, let end = text.selectedTextRange?.end else { return }
        var parent = text.superview
        while let view = parent, !(view is UIScrollView) { parent = view.superview }
        guard let page = parent as? UIScrollView else { return }
        var cursor = page.convert(text.caretRect(for: end), from: text)
        // With the count below it.
        cursor.size.height *= 2
        page.scrollRectToVisible(cursor.insetBy(dx: 0, dy: -8), animated: true)
    }
}

/// One of the short answers on the form, on a card of its own.
private struct ShortAnswerField: View {
    var prompt: String
    var saved: String?
    var justChosen: Bool
    @Binding var text: String
    var onRemove: () -> Void
    @Environment(\.colorScheme) private var scheme
    @FocusState private var writing: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                Text(prompt).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.of(scheme).accent)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button(action: onRemove) {
                    Image(systemName: "xmark").font(.footnote.weight(.semibold)).foregroundStyle(Palette.muted).frame(width: 44, height: 44).contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Remove: \(prompt)")
            }
            TextField("Your answer", text: $text, axis: .vertical)
                .lineLimit(2...6)
                .focused($writing)
                // Otherwise the cursor stays in the answer written before it.
                .onAppear { if justChosen { writing = true } }
                .limited($text, to: answerLength)
                .englishLetters($text, saved: saved)
                // Shown as one paragraph.
                .onChange(of: text) { _, new in if new.contains("\n") { text = new.replacingOccurrences(of: "\n", with: " ") } }
                .accessibilityLabel(prompt)
                .padding(.trailing, 16)
            Text("\(text.utf16.count) / \(answerLength)").font(.caption).monospacedDigit().foregroundStyle(Palette.muted)
                .frame(maxWidth: .infinity, alignment: .trailing)
                .padding(.trailing, 16)
                .accessibilityLabel("\(text.utf16.count) of \(answerLength) characters")
        }
        .padding(.leading, 16)
        .padding(.bottom, 12)
        .surface(16)
    }
}

/// "23 December 2001 (age 25)", so a slip in the year is easy to spot.
private func birthDateLabel(_ date: Date) -> String {
    let f = DateFormatter()
    f.calendar = ProfileEditView.utcCalendar
    f.timeZone = .gmt
    f.locale = Locale(identifier: "en_GB")
    f.dateFormat = "d MMMM yyyy"
    let age = ProfileEditView.utcCalendar.dateComponents([.year], from: date, to: .now).year ?? 0
    return "\(f.string(from: date)) (age \(age))"
}

/// Year, then month, then day, each from a list: nothing is filled in, so a wrong date can't slip through.
private struct BirthDatePicker: View {
    var onPick: (Date) -> Void
    @State private var year: Int?
    @State private var month: Int?
    @Environment(\.dismiss) private var dismiss

    private let calendar = ProfileEditView.utcCalendar
    /// Nobody under 18.
    private var latest: Date { calendar.date(byAdding: .year, value: -18, to: .now) ?? .now }

    private var title: String {
        guard let year else { return "Which year were you born?" }
        guard let month else { return "Which month in \(String(year))?" }
        return "Which day in \(monthName(month)) \(String(year))?"
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text(title).font(.title2.weight(.semibold))
                    options
                }
                .padding(20)
            }
            .toolbar {
                if year != nil {
                    ToolbarItem(placement: .topBarLeading) {
                        Button("Back", systemImage: "chevron.left") { if month != nil { month = nil } else { year = nil } }
                    }
                }
                ToolbarItem(placement: .topBarTrailing) { Button("Cancel") { dismiss() } }
            }
        }
    }

    @ViewBuilder
    private var options: some View {
        if let year, let month {
            grid(Array(1...daysIn(month, year)), width: 52, label: { "\($0)" }, allowed: { day(year, month, $0) <= latest }) {
                onPick(day(year, month, $0))
            }
        } else if let year {
            grid(Array(1...12), width: 100, label: monthName, allowed: { day(year, $0, 1) <= latest }) { month = $0 }
        } else {
            grid(Array((1930...calendar.component(.year, from: latest)).reversed()), width: 72, label: { String($0) }, allowed: { _ in true }) { year = $0 }
        }
    }

    private func grid(_ values: [Int], width: CGFloat, label: @escaping (Int) -> String,
                      allowed: @escaping (Int) -> Bool, pick: @escaping (Int) -> Void) -> some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: width), spacing: 8)], spacing: 8) {
            ForEach(values, id: \.self) { v in
                Button { pick(v) } label: {
                    Text(label(v)).monospacedDigit().frame(maxWidth: .infinity, minHeight: 44).surface(10).contentShape(.rect)
                }
                .buttonStyle(.plain)
                .disabled(!allowed(v))
                .opacity(allowed(v) ? 1 : 0.4)
            }
        }
    }

    private func monthName(_ month: Int) -> String {
        ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][month - 1]
    }

    private func day(_ year: Int, _ month: Int, _ day: Int) -> Date {
        ProfileEditView.isoDay.date(from: String(format: "%04d-%02d-%02d", year, month, day)) ?? .distantFuture
    }

    private func daysIn(_ month: Int, _ year: Int) -> Int {
        calendar.range(of: .day, in: .month, for: day(year, month, 1))?.count ?? 31
    }
}

/// The colours to offer for a picture, with the one this person already has even if it's no longer on offer.
private func huesFor(_ saved: Profile, art: Int?) -> [Int?] {
    let hues = artHues(seed: saved.id, art: art)
    return art == saved.art && !hues.contains(saved.artHue) ? hues + [saved.artHue] : hues
}

/// `hue` if it's offered for this picture, else the original colours.
private func hueFor(_ saved: Profile, art: Int?, hue: Int?) -> Int? {
    huesFor(saved, art: art).contains(hue) ? hue : nil
}

/// Two rows: flowers (after Auto, which picks a flower from the person's id), then sea scenes.
private struct ArtPicker: View {
    @Environment(\.colorScheme) private var scheme
    var saved: Profile
    var hue: Int?
    @Binding var selection: Int?
    private let flowers: [Int?] = [nil] + (0..<flowerStyles).map { Optional($0) }
    private let sea: [Int?] = (flowerStyles..<artStyles).map { Optional($0) }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            groupLabel("Flowers")
            row(flowers)
            groupLabel("Sea").padding(.top, 4)
            row(sea)
        }
    }

    private func groupLabel(_ text: String) -> some View {
        Text(text).font(.caption.weight(.medium)).foregroundStyle(Palette.muted).padding(.leading, 6)
    }

    private func row(_ options: [Int?]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 10) {
                ForEach(options, id: \.self) { option in
                    let active = option == selection
                    Button { selection = option } label: {
                        ZStack(alignment: .bottom) {
                            ProfileArt(seed: saved.id, art: option, hue: hueFor(saved, art: option, hue: hue))
                            if option == nil {
                                // On a dark strip: some flowers are white too.
                                Text("Auto").font(.caption.weight(.semibold)).foregroundStyle(.white).lineLimit(1)
                                    .padding(.top, 3).padding(.bottom, 5).frame(maxWidth: .infinity).background(.black.opacity(0.6))
                            }
                        }
                        .frame(width: 64, height: 84)
                        .clipShape(.rect(cornerRadius: 18))
                        .overlay(
                            RoundedRectangle(cornerRadius: 18)
                                .strokeBorder(active ? Palette.of(scheme).accent : Color.secondary.opacity(0.3), lineWidth: active ? 3 : 1)
                        )
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(option == nil ? "Auto card" : "Card \((option ?? 0) + 1)")
                    .accessibilityAddTraits(active ? .isSelected : [])
                }
            }
            .padding(.vertical, 2)
        }
    }
}

/// The chosen picture in each colour on offer: original first, then hue shifts.
private struct HuePicker: View {
    @Environment(\.colorScheme) private var scheme
    var saved: Profile
    var art: Int?
    @Binding var selection: Int?

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 10) {
                ForEach(Array(huesFor(saved, art: art).enumerated()), id: \.offset) { i, hue in
                    let active = hue == selection
                    Button { selection = hue } label: {
                        ProfileArt(seed: saved.id, art: art, hue: hue)
                            .frame(width: 48, height: 48)
                            .clipShape(Circle())
                            .overlay(
                                Circle().strokeBorder(active ? Palette.of(scheme).accent : Color.secondary.opacity(0.3), lineWidth: active ? 3 : 1)
                            )
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(hue == nil ? "Original colours" : "Colour \(i + 1)")
                    .accessibilityAddTraits(active ? .isSelected : [])
                }
            }
            .padding(.vertical, 2)
        }
    }
}

extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }

    /// Without letters of other scripts (Thaana, Arabic…), as the server saves it; digits, punctuation and emoji stay.
    var englishLetters: String {
        replacingOccurrences(of: "[[\\p{L}\\p{M}]&&[^\\p{script=Latin}\\p{script=Common}\\p{script=Inherited}]]", with: "", options: .regularExpression)
    }
}

extension View {
    /// Drops other letters as they're typed. `saved` text from before this rule loads untouched.
    func englishLetters(_ text: Binding<String>, saved: String?) -> some View {
        onChange(of: text.wrappedValue) { _, new in
            let kept = new.englishLetters
            if new != saved, kept != new { text.wrappedValue = kept }
        }
    }
}

extension View {
    /// Text field on a solid surface with a hairline edge.
    func fieldStyle() -> some View {
        padding(.horizontal, 16)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
            .surface(12)
    }
}

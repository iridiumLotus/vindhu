import SwiftUI

struct ProfileEditView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dismiss) private var dismiss

    var existing: Profile?
    var onSaved: ((Profile) -> Void)?

    @State private var name = ""
    @State private var gender = ""
    @State private var birthDate = Calendar.current.date(byAdding: .year, value: -25, to: .now)!
    @State private var hasBirthDate = false
    @State private var atoll = ""
    @State private var island = ""
    @State private var job = ""
    @State private var education = ""
    @State private var height = 165.0
    /// Height is optional: the slider stays greyed out until the person picks one.
    @State private var heightSet = false
    @State private var marital = ""
    @State private var lookingFor = "marriage"
    @State private var nameHidden = false
    @State private var art: Int?
    @State private var artHue: Int?
    @State private var about = ""
    @State private var details: [String: String] = [:]
    @State private var interests: [String] = []
    @State private var busy = false
    @State private var error: String?
    @State private var mismatch: String?

    private static let isoDay: DateFormatter = {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    private var latestBirthDate: Date { Calendar.current.date(byAdding: .year, value: -18, to: .now)! }
    // Only these are required; everything else can stay empty.
    private var valid: Bool { !name.trimmed.isEmpty && !gender.isEmpty && hasBirthDate && !marital.isEmpty }

    /// Moving the slider is what sets a height; loading a profile or clearing doesn't.
    private var heightBinding: Binding<Double> {
        Binding(get: { height }, set: { height = $0; heightSet = true })
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text("Shown to people you might match with. Please write in English letters.").foregroundStyle(.secondary)

                field("Name", Dv.name) {
                    TextField("Your first name", text: $name).textInputAutocapitalization(.words).fieldStyle()
                    Toggle(isOn: $nameHidden) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Keep my name hidden")
                            Text("Others see \"Anonymous\". You can share names in a chat once you both agree.")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .tint(Palette.of(scheme).accent)
                    .padding(.horizontal, 6)
                    .padding(.top, 4)
                }
                // Card art is a later customisation, not part of sign-up: new profiles start on Auto.
                if let existing {
                    field("Card", Dv.art) {
                        ArtPicker(seed: existing.id, hue: artHue, selection: $art)
                    }
                    field("Colour", Dv.colour) {
                        HuePicker(seed: existing.id, art: art, selection: $artHue)
                        Text("How your card looks to others, instead of a photo. Auto picks one for you.")
                            .font(.caption2).foregroundStyle(.secondary)
                    }
                }
                if existing == nil {
                    field("Gender", Dv.gender) {
                        Choices(options: [("female", "Woman"), ("male", "Man")], selection: $gender)
                        Text("You can't change this later.").font(.caption2).foregroundStyle(.secondary)
                    }
                }
                field("Birth date", Dv.birthDate) {
                    DatePicker("Birth date", selection: $birthDate, in: ...latestBirthDate, displayedComponents: .date)
                        .labelsHidden()
                        .onChange(of: birthDate) { _, _ in hasBirthDate = true }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .fieldStyle()
                    // A date is always shown, but a new profile must set it on purpose so we never save
                    // the placeholder as a real age. Say so, otherwise Save looks disabled for no reason.
                    if existing == nil && !hasBirthDate {
                        Text("Tap the date above to set your birth date.").font(.caption2).foregroundStyle(Palette.of(scheme).accent)
                    } else {
                        Text("Private. Only your age is shown to others.").font(.caption2).foregroundStyle(.secondary)
                    }
                }
                field("Atoll (optional)", Dv.atoll) {
                    Menu {
                        Button("Not set") { atoll = "" }
                        ForEach(atolls, id: \.self) { a in Button(a) { atoll = a } }
                    } label: {
                        HStack {
                            Text(atoll.isEmpty ? "Not set" : atoll).foregroundStyle(atoll.isEmpty ? .secondary : .primary)
                            Spacer()
                            Image(systemName: "chevron.up.chevron.down").foregroundStyle(.secondary)
                        }
                        .fieldStyle()
                    }
                }
                field("Island (optional)", Dv.island) { TextField("e.g. Malé, Hithadhoo", text: $island).textInputAutocapitalization(.words).fieldStyle() }
                field("Job (optional)", Dv.job) { TextField("e.g. Teacher", text: $job).fieldStyle() }
                field("Education (optional)", Dv.education) { TextField("e.g. Degree", text: $education).fieldStyle() }
                field("Height (optional)", Dv.height) {
                    VStack(alignment: .leading) {
                        HStack {
                            Text(heightSet ? "\(Int(height)) cm" : "Not set (slide to add)")
                                .foregroundStyle(heightSet ? .primary : .secondary)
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
                field("Looking for", Dv.lookingFor) { Choices(options: lookingForOptions(gender: gender), selection: $lookingFor) }
                field("About you (optional)", Dv.about) {
                    TextField("What matters to you? What are you looking for?", text: $about, axis: .vertical)
                        .lineLimit(4...8)
                        .fieldStyle()
                }
                // Sign-up stays short: these are offered once the profile exists, with no nagging to finish them.
                if existing != nil {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("More about you").font(.headline)
                        Text("All optional. Tap an answer again to clear it.").font(.subheadline).foregroundStyle(.secondary)
                    }
                    .padding(.horizontal, 6)
                    .padding(.top, 10)
                    ForEach(detailFields, id: \.key) { f in
                        field(f.label, "") { Choices(options: f.options.map { ($0.value, $0.choice) }, selection: detailBinding(f.key)) }
                    }
                    field("Interests (up to \(maxInterests))", "") {
                        ChipFlow(spacing: 8) {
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
                if let error { Text(error).foregroundStyle(.red) }
                Button {
                    let changed = marital != existing?.maritalStatus || lookingFor != existing?.lookingFor
                    mismatch = changed ? statusMismatch(gender: gender, maritalStatus: marital, lookingFor: lookingFor) : nil
                    if mismatch == nil { Task { await save() } }
                } label: {
                    Text(busy ? "Saving…" : "Save profile").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
                }
                .buttonStyle(.primary)
                .disabled(!valid || busy)
                .padding(.vertical, 12)
            }
            .padding(.horizontal, 20)
        }
        .scrollDismissesKeyboard(.interactively)
        .appBackground()
        .navigationTitle(existing == nil ? "Create your profile" : "Edit profile")
        .alert("Check your answers", isPresented: Binding(get: { mismatch != nil }, set: { if !$0 { mismatch = nil } }), presenting: mismatch) { _ in
            Button("Change it", role: .cancel) {}
            Button("Save as it is") { Task { await save() } }
        } message: { Text($0) }
        .onAppear(perform: load)
        .onChange(of: gender) { _, _ in keepLookingForValid() }
        .englishLetters($name, saved: existing?.displayName)
        .englishLetters($island, saved: existing?.island)
        .englishLetters($job, saved: existing?.job)
        .englishLetters($education, saved: existing?.education)
        .englishLetters($about, saved: existing?.about)
    }

    /// Falls back to "marriage" when the current choice isn't offered (hidden options, or a gender change).
    private func keepLookingForValid() {
        if !lookingForOptions(gender: gender).contains(where: { $0.0 == lookingFor }) { lookingFor = "marriage" }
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
        guard let p = existing, name.isEmpty else { return }
        name = p.displayName
        gender = p.gender
        if let b = p.birthDate, let d = Self.isoDay.date(from: b) { birthDate = d; hasBirthDate = true }
        atoll = p.atoll
        island = p.island
        job = p.job
        education = p.education
        height = Double(p.heightCm ?? 165)
        heightSet = p.heightCm != nil
        marital = p.maritalStatus
        lookingFor = p.lookingFor
        nameHidden = p.nameHidden
        art = p.art
        artHue = p.artHue
        about = p.about
        details = p.details ?? [:]
        interests = p.interests ?? []
        keepLookingForValid()
    }

    private func save() async {
        busy = true
        error = nil
        defer { busy = false }
        let input = ProfileInput(displayName: name.trimmed, gender: gender, birthDate: Self.isoDay.string(from: birthDate),
                                 atoll: atoll, island: island.trimmed, job: job.trimmed, education: education.trimmed,
                                 heightCm: heightSet ? Int(height) : nil, maritalStatus: marital, about: about.trimmed,
                                 lookingFor: lookingFor, nameHidden: nameHidden, art: art, artHue: artHue,
                                 details: existing == nil ? nil : details, interests: existing == nil ? nil : interests)
        do {
            let saved = try await model.repository.saveProfile(input)
            if let onSaved {
                onSaved(saved)
                dismiss()
            } else {
                model.profileSaved(saved)
            }
        } catch let e as APIError where e.status == 400 {
            error = "Check your details. You must be 18 or older."
        } catch {
            self.error = "Couldn't save. Try again."
        }
    }
}

/// Two rows: flowers (after Auto, which picks a flower from the person's id), then sea scenes.
private struct ArtPicker: View {
    @Environment(\.colorScheme) private var scheme
    var seed: String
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
        Text(text).font(.caption.weight(.medium)).foregroundStyle(.secondary).padding(.leading, 6)
    }

    private func row(_ options: [Int?]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 10) {
                ForEach(options, id: \.self) { option in
                    let active = option == selection
                    Button { selection = option } label: {
                        ZStack(alignment: .bottom) {
                            ProfileArt(seed: seed, art: option, hue: hue)
                            if option == nil {
                                Text("Auto").font(.caption.weight(.semibold)).foregroundStyle(.white).padding(.bottom, 6)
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

/// The chosen flower in each colour on offer: original first, then hue shifts.
private struct HuePicker: View {
    @Environment(\.colorScheme) private var scheme
    var seed: String
    var art: Int?
    @Binding var selection: Int?

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 10) {
                ForEach(Array(artHues.enumerated()), id: \.offset) { i, hue in
                    let active = hue == selection
                    Button { selection = hue } label: {
                        ProfileArt(seed: seed, art: art, hue: hue)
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

private extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }

    /// Without letters of other scripts (Thaana, Arabic…), as the server saves it; digits, punctuation and emoji stay.
    var englishLetters: String {
        replacingOccurrences(of: "[[\\p{L}\\p{M}]&&[^\\p{script=Latin}\\p{script=Common}\\p{script=Inherited}]]", with: "", options: .regularExpression)
    }
}

private extension View {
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

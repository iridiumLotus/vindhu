import SwiftUI

/// Before an interest goes: one question to send with it, or none. Closing it sends nothing.
struct QuestionSheet: View {
    var name: String
    var words: ContactWords
    var onSend: (String?) -> Void
    @Environment(\.colorScheme) private var scheme
    @State private var picked: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Text(name == "Anonymous" ? "Ask them a question?" : "Ask \(name) a question?")
                    .font(.title2.bold())
                    .accessibilityAddTraits(.isHeader)
                Text(words.askHint).font(.subheadline).padding(.top, 4).padding(.bottom, 8)
                ForEach(Array(words.questions.enumerated()), id: \.element.0) { i, question in
                    if i > 0 { Divider() }
                    row(question.0, question.1)
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 32)
            .padding(.bottom, 12)
        }
        .safeAreaBar(edge: .bottom) { buttons }
        .presentationDetents([.fraction(0.7), .large])
        .presentationDragIndicator(.visible)
    }

    private func row(_ id: String, _ text: String) -> some View {
        Button { picked = id } label: {
            HStack(spacing: 12) {
                Text(text).multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: picked == id ? "largecircle.fill.circle" : "circle")
                    .font(.title3)
                    .foregroundStyle(picked == id ? Palette.of(scheme).accent : .secondary)
            }
            .frame(minHeight: 50)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(picked == id ? .isSelected : [])
    }

    private var buttons: some View {
        HStack(spacing: 12) {
            // Not glass: what's behind the sheet would shine through. As high as the other one.
            Button { onSend(nil) } label: {
                wide("Skip")
                    .frame(minHeight: 44)
                    .padding(.horizontal, 16)
                    .background(Palette.of(scheme).surface, in: .capsule)
                    .overlay(Capsule().strokeBorder(Palette.of(scheme).line))
                    .contentShape(.capsule)
            }
            .buttonStyle(.plain)
            Button { onSend(picked) } label: { wide(words.send) }.buttonStyle(.primary).disabled(picked == nil)
                // While it's off it's see-through too.
                .background(Palette.of(scheme).surface, in: .capsule)
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 8)
        // Larger than this the words don't fit a button any more.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }

    private func wide(_ title: String) -> some View {
        Text(title).font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
    }
}

/// Opens `QuestionSheet` for someone, and sends once it's closed: sending also closes their profile, and
/// iOS can lose one of two that close together.
private struct Asking: ViewModifier {
    @Binding var person: Profile?
    var viewer: Profile?
    var onSend: (Profile, String?) -> Void
    @State private var chosen: (person: Profile, question: String?)?

    func body(content: Content) -> some View {
        content.sheet(item: $person, onDismiss: {
            guard let c = chosen else { return }
            chosen = nil
            onSend(c.person, c.question)
        }) { p in
            QuestionSheet(name: p.displayName, words: ContactWords(p, viewer: viewer)) {
                chosen = (p, $0)
                person = nil
            }
        }
    }
}

extension View {
    func askingQuestion(_ person: Binding<Profile?>, viewer: Profile?, onSend: @escaping (Profile, String?) -> Void) -> some View {
        modifier(Asking(person: person, viewer: viewer, onSend: onSend))
    }
}

/// A question that came with an interest, and who asked it. Nothing for one this version doesn't know.
struct QuestionNote: View {
    var who: String
    var question: String?
    /// Where it isn't inside a card.
    var plain = false
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        if let text = questionText(question) {
            VStack(alignment: .leading, spacing: 2) {
                Text(who).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.of(scheme).accent)
                Text(text)
            }
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(plain ? AnyShapeStyle(Palette.of(scheme).surface) : AnyShapeStyle(Palette.tint.opacity(0.14)), in: .rect(cornerRadius: plain ? 20 : 14))
            .overlay { if plain { RoundedRectangle(cornerRadius: 20).strokeBorder(Palette.of(scheme).line) } }
            .accessibilityElement(children: .combine)
        }
    }
}

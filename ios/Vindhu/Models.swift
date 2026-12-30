import CryptoKit
import Foundation

struct Profile: Codable, Identifiable, Hashable {
    var id: String
    var displayName: String
    var gender: String
    var age: Int
    var atoll: String
    var island: String
    var job: String = ""
    var education: String = ""
    var heightCm: Int?
    var maritalStatus: String
    var about: String = ""
    var lookingFor: String = "marriage"
    /// Others see "Anonymous" (the API already swaps the name) until both people share names.
    var nameHidden: Bool = false
    /// Flower art the person picked (0..<artStyles); nil means art generated from their id.
    var art: Int?
    /// Hue rotation in degrees for the art; nil keeps its original colours.
    var artHue: Int?
    var favorite: Bool?
    var birthDate: String?
    /// Optional answers keyed by `detailFields` (smoking, children, ...). Optional so older JSON still decodes.
    var details: [String: String]?
    var interests: [String]?
    /// Up to three short answers, in the order they chose (see `allPrompts`). Nil from a server that doesn't know them.
    var answers: [Answer]?
    /// In Favourites: "matched", or "sent" when I've already asked them.
    var contact: String?
    /// In Favourites: their interest already waits for my answer.
    var askedMe: Bool?
    /// Only on my own profile: I'm taking a break. Nil from a server that doesn't know breaks.
    var paused: Bool?
    /// Has the "Verified" badge. Nil from a server that doesn't know it.
    var idChecked: Bool?
    /// Only on my own profile: I only see, and am only seen by, people with the badge.
    var checkedOnly: Bool?
    /// Only on my own profile, with the badge: the full name I gave for it. Others never get it.
    var fullName: String?
    /// Only on my own profile: I'm among those looking for friends, who only meet others there of their
    /// own gender. False with "friendship" for someone who chose it when it still meant the opposite one.
    var friends: Bool?

    /// In a chat a hidden name can have been shared: then "Name hidden" beside it would be wrong.
    var asInChat: Profile {
        var p = self
        if displayName != "Anonymous" { p.nameHidden = false }
        return p
    }

    var maritalLabel: String {
        switch maritalStatus {
        case "never_married": "Never married"
        case "divorced": "Divorced"
        case "widowed": "Widowed"
        case "married": "Married"
        default: maritalStatus
        }
    }

    var lookingForLabel: String { Profile.label(forLookingFor: lookingFor) }

    static func label(forLookingFor value: String) -> String {
        switch value {
        case "marriage": "Marriage"
        case "second_wife": "Second wife"
        case "third_wife": "Third wife"
        case "fourth_wife": "Fourth wife"
        case "not_sure": "Not sure yet"
        case "friendship": "Friendship"
        default: value
        }
    }

    var heightLabel: String? {
        guard let cm = heightCm else { return nil }
        let inches = Int(Double(cm) / 2.54)
        return "\(inches / 12)' \(inches % 12)\" (\(cm) cm)"
    }
}

struct Answer: Codable, Hashable {
    var question: String
    var answer: String
}

struct ProfileInput: Codable {
    var displayName: String
    var gender: String
    var birthDate: String
    var atoll: String
    var island: String
    var job: String
    var education: String
    var heightCm: Int?
    var maritalStatus: String
    var about: String
    var lookingFor: String = "marriage"
    var nameHidden: Bool = false
    var art: Int?
    var artHue: Int?
    /// Nil keeps what is saved (the sign-up form doesn't ask for these).
    var details: [String: String]?
    var interests: [String]?
    var answers: [Answer]?
    /// Tells the server that whoever chose "friendship" here was told it's with their own gender. Only when they were: it answers for them.
    var friendsOwnGender: Bool = false
}

extension Profile {
    /// Chose friendship when it still meant the opposite gender, and hasn't answered since.
    var friendshipUnanswered: Bool { lookingFor == "friendship" && friends == false }

    /// The whole profile as it is, to save it again.
    var asInput: ProfileInput {
        ProfileInput(displayName: displayName, gender: gender, birthDate: birthDate ?? "", atoll: atoll, island: island, job: job,
                     education: education, heightCm: heightCm, maritalStatus: maritalStatus, about: about, lookingFor: lookingFor,
                     nameHidden: nameHidden, art: art, artHue: artHue)
    }
}

struct Me: Codable {
    var userId: String
    var profile: Profile?
    var matrixUserId: String
    /// Agreed to the current terms of use. Missing from a server without terms.
    var termsAccepted: Bool?
    /// The platforms this server can send notifications to. An older server doesn't say.
    var notifications: [String]?
    /// Nil when this server doesn't offer ID checks.
    var idCheck: IdCheckOffer?
}

/// Who does the ID check, and what someone agrees to before one. Both come from the server, so another company can take over without a new app.
struct IdCheckOffer: Codable {
    var by: String
    var about: String
    /// The card someone needs. An older server doesn't say.
    var card: String?
    /// False while this month's checks are used up: then nobody is led to one.
    var left: Bool?
}

/// "none", "failed", "mismatch" (with what they gave), "checked", or "open" with the `url` of its page.
struct IdCheck: Codable {
    var state: String
    var url: String?
    /// With "open": the full name given for it.
    var fullName: String?
    /// With "mismatch": which of name, birth_date and sex.
    var wrong: [String]?
}

struct Interest: Codable, Identifiable {
    var profile: Profile
    var status: String
    var sentAt: String
    /// What was asked along with it, one of `ContactWords.questions`.
    var question: String?
    var id: String { profile.id }
}

struct Match: Codable, Identifiable, Hashable {
    var id: String
    var profile: Profile
    var matrixUserId: String
    var roomId: String?
    var matchedAt: String
    var nameSharedByMe: Bool = false
    var nameSharedByThem: Bool = false
    /// What one of us asked with the interest that became this match.
    var myQuestion: String?
    var theirQuestion: String?
}

struct InterestResult: Codable {
    var status: String
    var matchId: String?
}

struct MatrixCredentials: Codable {
    var homeserverUrl: String
    var userId: String
    var username: String
    var password: String
}

struct DiscoverFilter: Equatable {
    /// Sent when there's no upper limit: older than anyone here.
    static let noMaxAge = 100
    /// Where the age slider ends, shown as "70+".
    static let sliderEnd = 70

    var minAge = 18
    var maxAge = noMaxAge
    var atoll: String?
    /// Any of these; empty means everyone.
    var maritalStatus: Set<String> = []
    var lookingFor: Set<String> = []
}

extension DiscoverFilter {
    /// Once: 60 used to be the highest age without anyone choosing it, and 70 now means no limit.
    static func dropOldAgeLimit() {
        let saved = UserDefaults.standard
        guard !saved.bool(forKey: "discover.noMaxAge") else { return }
        saved.set(true, forKey: "discover.noMaxAge")
        if [60, sliderEnd].contains(saved.integer(forKey: "discover.maxAge")) { saved.set(noMaxAge, forKey: "discover.maxAge") }
    }

    /// What someone looked for is theirs too: it goes with their account.
    static func forget() {
        for name in ["minAge", "maxAge", "atoll", "maritalStatus", "lookingFor", "friendsMaritalStatus", "owner", "swiped"] {
            UserDefaults.standard.removeObject(forKey: "discover.\(name)")
        }
    }

    /// Signed in as `user`: what someone else looked for on this phone goes. `last`: whose chats are still here.
    static func signedIn(as user: String, last: String?) {
        let owner = UserDefaults.standard.string(forKey: "discover.owner") ?? last
        if let owner, owner != user { forget() }
        UserDefaults.standard.set(user, forKey: "discover.owner")
    }
}

/// One page of Discover. `nextCursor` is nil on the last page.
struct DiscoverPage: Decodable {
    var profiles: [Profile]
    var nextCursor: String?
}

enum InterestBox: String { case received, sent }

/// Someone I've blocked, as they were shown at the time.
struct BlockedPerson: Codable, Identifiable, Equatable {
    var id: String
    var displayName: String
    var art: Int?
    var artHue: Int?
}

enum ReportReason: String, CaseIterable, Identifiable {
    case fakeProfile = "fake_profile"
    case hidesMarriage = "hides_marriage"
    case harassment
    case inappropriate
    case scam
    case underage
    case other

    var id: String { rawValue }

    var label: String {
        switch self {
        case .fakeProfile: "Fake profile"
        case .hidesMarriage: "Married but says they're single"
        case .harassment: "Harassment"
        case .inappropriate: "Inappropriate content"
        case .scam: "Scam or money request"
        case .underage: "Under 18"
        case .other: "Something else"
        }
    }
}

struct ChatMessage: Identifiable, Equatable {
    var id: String
    var body: String
    var isOwn: Bool
    var timestamp: Date
    /// Still sending (a local echo the server hasn't confirmed yet).
    var pending = false
    /// Sending failed (e.g. no connection); it can be retried.
    var failed = false
    /// The key for this message hasn't reached this device (yet).
    var undecryptable = false
    /// Not sent: the other person's security key changed and must be accepted first.
    var identityChanged = false
    /// Set for a photo message (then `body` is just "Photo").
    var photo: ChatPhoto? = nil
    /// Encrypted, but the app couldn't confirm it came from the sender's own phone (a device they
    /// never set up, or one that changed). Also set on my own messages: another device wrote as me. Shown with a warning; see docs/THREAT_MODEL.md.
    var unconfirmedSender = false
    /// Read with a key from the chat backup, which can't prove who sent the message.
    var fromBackup = false
    /// Taken back by whoever sent it: nothing of it is left but who and when.
    var removed = false
    /// Its text or photo was replaced after it was sent. Vindhu never does that; a modified app can.
    var edited = false
    /// What the chat server calls it, once it's there: a reply names the message it answers with it.
    var eventId: String? = nil
    /// The `mark` of the message this one answers. What that says is only ever read from the chat itself.
    var replyTo: String? = nil

    /// What's left of a message that was taken back.
    static func removed(id: String, isOwn: Bool, timestamp: Date, eventId: String?) -> ChatMessage {
        ChatMessage(id: id, body: "Message removed", isOwn: isOwn, timestamp: timestamp, removed: true, eventId: eventId)
    }

    /// Sent, readable and still there.
    var canBeAnswered: Bool { eventId != nil && !pending && !failed && !identityChanged && !undecryptable && !removed }

    /// Whether the photo waits for a tap: also one of mine, if it could be the server's or another device's.
    var coversPhoto: Bool { !isOwn || unconfirmedSender || fromBackup }

    /// What it says in one line, for the place where it's answered, after any warning. A photo stays unseen there.
    var quote: String { quote(restored: false) }

    /// Above `reply`. Under a restored reply the note about the backup is there already; a new one would hide where the
    /// quote is from.
    func quote(above reply: ChatMessage) -> String { quote(restored: fromBackup && !removed && !reply.fromBackup) }

    private func quote(restored: Bool) -> String {
        // Counted in scalars: one letter can carry thousands of marks.
        let text = photo != nil ? "Photo" : String(String.UnicodeScalarView(body.unicodeScalars.prefix(200)))
        return [unconfirmedSender ? "⚠ Sender not confirmed" : restored ? "Restored from backup" : nil, edited ? "Edited" : nil, text.replacingOccurrences(of: "\n", with: " ")]
            .compactMap { $0 }.joined(separator: " · ")
    }

    /// Names a message in a reply to it: what the server calls it, and a hash of who wrote it and what it says. The
    /// server picks the names, so without the hash it could put a reply above another message than the one it answers.
    var mark: String? { mark(byReplier: isOwn) }

    private func mark(byReplier: Bool) -> String? {
        guard let eventId else { return nil }
        let who = byReplier ? "own" : "theirs"
        // A photo says nothing itself: which one it is, is the hash of its encrypted file, from inside the message.
        let said = photo.map { "\(who) photo\n\($0.fileHash)" } ?? "\(who)\n\(body)"
        let hash = SHA256.hash(data: Data(said.utf8))
        return eventId + "/" + hash.prefix(16).map { String(format: "%02x", $0) }.joined()
    }

    /// The `eventId` in a mark.
    static func markedEvent(_ mark: String?) -> String? {
        mark.flatMap { m in m.lastIndex(of: "/").map { String(m[..<$0]) } }
    }

    /// Whether what `mark` names was changed, taken back or swapped for another message since it was picked.
    static func changed(since mark: String?, in shown: [ChatMessage]) -> Bool {
        guard let mark, let id = markedEvent(mark) else { return false }
        return shown.contains { $0.eventId == id && (!$0.canBeAnswered || $0.mark != mark) }
    }

    /// What each reply in `shown` answers, by the reply's `id`, among the messages that passed the chat's own checks.
    /// Left out: one that isn't here, or changed since.
    static func answered(in shown: [ChatMessage]) -> [String: ChatMessage] {
        guard shown.contains(where: { $0.replyTo != nil }) else { return [:] }
        let byEvent = Dictionary(shown.filter { !$0.undecryptable }.compactMap { m in m.eventId.map { ($0, m) } }, uniquingKeysWith: { first, _ in first })
        var answered: [String: ChatMessage] = [:]
        for reply in shown {
            guard let id = markedEvent(reply.replyTo), let found = byEvent[id] else { continue }
            if found.removed || found.mark(byReplier: found.isOwn == reply.isOwn) == reply.replyTo { answered[reply.id] = found }
        }
        return answered
    }

    /// A mark as it travels: in the formatted part of the message, which is encrypted with the text and which the apps
    /// never show. The usual place for it (m.relates_to) lies outside the encryption: the server could read it, and
    /// make any message look like a reply. The Android app writes and reads the same.
    static func html(mark: String) -> String { "<a href=\"https://matrix.to/#/\(mark)\"></a>" }

    static func mark(html: String?) -> String? {
        // By hand, and nothing long: it runs for every loaded message each time the chat changes.
        guard let html, html.utf8.count < 1500 else { return nil }
        let text = html.trimmingCharacters(in: .whitespacesAndNewlines), start = "<a href=\"https://matrix.to/#/", end = "\"></a>"
        guard text.count > start.count + end.count, text.hasPrefix(start), text.hasSuffix(end) else { return nil }
        let mark = text.dropFirst(start.count).dropLast(end.count)
        guard let slash = mark.lastIndex(of: "/") else { return nil }
        let id = mark[..<slash], hash = mark[mark.index(after: slash)...]
        guard (1...255).contains(id.count), !id.contains(where: { $0.isWhitespace || "\"<>".contains($0) }),
              hash.utf8.count == 32, hash.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else { return nil }
        return String(mark)
    }
}

/// A photo in a chat. `source` and `thumbnail` are opaque keys the chat service turns back into
/// the (encrypted) files; the apps never show a photo before it's decrypted on the phone.
struct ChatPhoto: Equatable, Hashable {
    var source: String
    var thumbnail: String?
    var width: Int
    var height: Int

    /// The hash of the encrypted file, which is the same on both phones.
    var fileHash: String {
        let json = (try? JSONSerialization.jsonObject(with: Data(source.utf8))) as? [String: Any]
        let hashes = (json?["file"] as? [String: Any])?["hashes"] as? [String: Any]
        return hashes?["sha256"] as? String ?? source
    }
}

/// A photo ready to send: already resized and re-encoded, so no location or camera data is left in it.
struct PreparedPhoto {
    var jpeg: Data
    var width: Int
    var height: Int
    var thumb: Data
    var thumbWidth: Int
    var thumbHeight: Int
}

/// Dhivehi labels shown beside English ones. Have a native speaker review before release.
enum Dv {
    static let app = "ވިންދު"
    static let marriage = "ކައިވެނި"
    static let name = "ނަން"
    static let gender = "ޖިންސު"
    static let birthDate = "އުފަން ތާރީޚު"
    static let atoll = "އަތޮޅު"
    static let island = "ރަށް"
    static let job = "ވަޒީފާ"
    static let education = "ތަޢުލީމު"
    static let height = "އިސްކޮޅު"
    static let status = "ހާލަތު"
    static let about = "ތަޢާރަފު"
    static let lookingFor = "ހޯދަނީ"
    static let art = "ކާޑު"
    static let colour = "ކުލަ"
}

let atolls = [
    "Kaafu", "Haa Alifu", "Haa Dhaalu", "Shaviyani", "Noonu", "Raa", "Baa", "Lhaviyani",
    "Alifu Alifu", "Alifu Dhaalu", "Vaavu", "Meemu", "Faafu", "Dhaalu", "Thaa", "Laamu",
    "Gaafu Alifu", "Gaafu Dhaalu", "Gnaviyani", "Seenu",
]

/// Standard atoll codes, as written in addresses ("Gn. Fuvahmulah").
let atollCodes: [String: String] = [
    "Haa Alifu": "HA", "Haa Dhaalu": "HDh", "Shaviyani": "Sh", "Noonu": "N", "Raa": "R",
    "Baa": "B", "Lhaviyani": "Lh", "Kaafu": "K", "Alifu Alifu": "AA", "Alifu Dhaalu": "ADh",
    "Vaavu": "V", "Meemu": "M", "Faafu": "F", "Dhaalu": "Dh", "Thaa": "Th", "Laamu": "L",
    "Gaafu Alifu": "GA", "Gaafu Dhaalu": "GDh", "Gnaviyani": "Gn", "Seenu": "S",
]

extension Profile {
    /// "K. Malé"; just the atoll when no island was given.
    var islandAddress: String {
        if island.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return atoll }
        return atollCodes[atoll].map { "\($0). \(island)" } ?? island
    }

    /// "K. Malé", or "" when no place was given.
    var place: String { islandAddress.trimmingCharacters(in: .whitespacesAndNewlines) }
}

/// Offers the "Married" status and, to men, second/third/fourth wife, so nobody has to hide a
/// marriage to use the app. Turn it off where that isn't wanted.
let showMultipleWivesOptions = true

let maritalOptions: [(String, String)] = [
    ("never_married", "Never married"),
    ("divorced", "Divorced"),
    ("widowed", "Widowed"),
] + (showMultipleWivesOptions ? [("married", "Married")] : [])

/// Wife options only make sense for men, and a married woman can only look for friends; the API enforces the same rules.
func lookingForOptions(gender: String, maritalStatus: String = "") -> [(String, String)] {
    if gender == "female" && maritalStatus == "married" { return [("friendship", "Friendship")] }
    let wives: [(String, String)] = showMultipleWivesOptions && gender == "male"
        ? [("second_wife", "Second wife"), ("third_wife", "Third wife"), ("fourth_wife", "Fourth wife")]
        : []
    return [("marriage", "Marriage")] + wives + [("not_sure", "Not sure yet"), ("friendship", "Friendship")]
}

/// Men who are married, and men looking for another wife: a woman can leave each out of Discover with one switch.
let marriedAnswers: Set<String> = ["married"]
let anotherWifeAnswers: Set<String> = ["second_wife", "third_wife", "fourth_wife"]

/// Whether a filter leaves everyone with these answers out. An empty filter shows everyone.
func leavesOut(_ answers: Set<String>, chosen: Set<String>) -> Bool {
    !chosen.isEmpty && chosen.isDisjoint(with: answers)
}

/// The filter after switching that on or off; `offered` are all the answers it can have.
func leaveOut(_ answers: Set<String>, chosen: Set<String>, offered: Set<String>, on: Bool) -> Set<String> {
    if on {
        let rest = (chosen.isEmpty ? offered : chosen).subtracting(answers)
        return rest.isEmpty ? offered.subtracting(answers) : rest
    }
    let all = chosen.union(answers)
    return all.isSuperset(of: offered) ? [] : all
}

/// Said under "Looking for" when it's friendship; nil when there's nothing to say.
func friendshipNote(gender: String, maritalStatus: String, lookingFor: String) -> String? {
    guard lookingFor == "friendship", !gender.isEmpty else { return nil }
    if gender == "male" { return "You'll see other men looking for friends, and they'll see you. People state their own gender, so look for the Verified badge." }
    return (maritalStatus == "married" ? "Married women can make friends here. " : "")
        + "You'll see other women looking for friends, and they'll see you. People state their own gender, so look for the Verified badge."
}

/// The same for someone who chose it when it still meant the opposite gender, and hasn't said yet what they want now.
let oldFriendshipNote = "Friendship is now with your own gender. Tap it again to go ahead, or choose something else. Until then, nothing changes for you."

/// What asking someone, and being answered, is called. Two people of the same gender only ever meet
/// to be friends, so for them it isn't an interest and a match.
struct ContactWords {
    var friends: Bool

    /// The words between two people. The viewer isn't known outside the tabs.
    init(friends: Bool) { self.friends = friends }
    init(_ other: Profile, viewer: Profile?) { friends = other.gender == viewer?.gender }

    private func say(_ marriage: String, _ friends: String) -> String { self.friends ? friends : marriage }

    var tab: String { say("Interests", "Hellos") }
    /// The button on someone's profile.
    var ask: String { say("I'm interested", "Say hello") }
    var sent: String { say("Interest sent. If they feel the same, it's a match", "Hello sent. If they say hello back, you can chat") }
    /// On the profile of someone already asked.
    var sentLine: String { say("Interest sent", "Hello sent") }
    var matched: String { say("It's a match. Say salaam in Chats", "You're connected. Say salaam in Chats") }
    var matchedLine: String { say("You're matched. Say salaam in Chats", "You're connected. Say salaam in Chats") }
    var tooMany: String { say("You've sent a lot of interests today. You can send more tomorrow.", "You've said hello to a lot of people today. You can say hello to more people tomorrow.") }
    var withdraw: String { say("Withdraw interest", "Take back hello") }
    var withdrawn: String { say("Interest withdrawn.", "Hello taken back.") }
    var gone: String { say("This interest is no longer waiting.", "This hello is no longer waiting.") }
    var answerHint: String { say("Accept an interest to start chatting", "Say hello back to start chatting") }
    var noneReceived: String { say("No new interests", "No new hellos") }
    var aboutReceived: String { say("When someone sends you an interest, it shows up here.", "When someone says hello to you, it shows up here.") }
    var aboutSent: String { say("Interests you send wait here until they're answered. Not everyone says yes.", "Your hellos wait here until they're answered. Not everyone says hello back.") }
    var accept: String { say("Accept", "Say hello back") }
    /// What happens after accepting.
    var accepted: String { say("You'll be matched and can chat.", "You'll be connected and can chat.") }
    var noChats: String { say("No matches yet", "No chats yet") }
    var aboutChats: String { say("When an interest is accepted, you can chat here for free.", "When a hello is answered, you can chat here for free.") }
    var newChat: String { say("New match · say salaam", "Connected · say salaam") }
    var safety: String { say("Never send money to a match.", "Never send money to someone you only know from Vindhu.") }
    var notAccepted: String { say("Couldn't accept. Check your connection and try again.", "Couldn't say hello. Check your connection and try again.") }
    var notWithdrawn: String { say("Couldn't withdraw. Check your connection and try again.", "Couldn't take that back. Check your connection and try again.") }
    var shownTo: String { say("Shown to people you might match with.", "Shown to people you might meet.") }
    var idNote: String { say("Their name, age and sex match their ID card. That doesn't show they're single or honest.", "Their name, age and sex are the ones on their ID card. That doesn't show they're honest.") }
    var leave: String { say("Unmatch", "Disconnect") }
    var leaveFailed: String { say("Couldn't unmatch. Try again.", "Couldn't disconnect. Try again.") }
    var onBreak: String { say("You're hidden from Discover. Only your matches, and people you've sent an interest to or got one from, still see you.", "You're hidden from Discover. Only people you can chat with, and people you've said hello to or got a hello from, still see you.") }
    var takeBreak: String { say("Hides you from Discover until you come back. Your matches and chats stay.", "Hides you from Discover until you come back. Your chats stay.") }
    var verifiedOnly: String { say("You and people without the badge can't find each other. Your matches, and interests still waiting for an answer, stay.", "You and people without the badge can't find each other. Your chats, and hellos still waiting for an answer, stay.") }

    /// What can be asked along with it: ready-made ones only. Keep in step with the API's list.
    var questions: [(String, String)] { friends ? friendQuestions : marriageQuestions }
    var askHint: String { say("It's sent with your interest. They can answer in the chat if you match.", "It's sent with your hello. They can answer in the chat if they say hello back.") }
    var send: String { say("Send interest", "Send hello") }

    func acceptTitle(_ name: String) -> String { say("Accept \(name)'s interest?", "Say hello back to \(name)?") }
    func acceptLabel(_ name: String) -> String { say("Accept \(name)", "Say hello back to \(name)") }
    func leaveTitle(_ name: String) -> String { say("Unmatch \(name)?", "Disconnect from \(name)?") }
    func over(_ name: String) -> String { say("\(name) is no longer your match", "You and \(name) are no longer connected") }

    /// Shown instead of `ask` to someone already asked or matched.
    func line(_ contact: String?) -> String? {
        switch contact {
        case "matched": matchedLine
        case "sent": sentLine
        default: nil
        }
    }

    /// Why it couldn't be sent: the daily limit isn't a connection problem.
    func notSent(_ error: Error) -> String {
        if let e = error as? APIError, e.status == 429 { return tooMany }
        if isGone(error) { return "This person isn't available any more." }
        return friendlyMessage(error, fallback: "Couldn't send. Check your connection and try again.")
    }
}

private let marriageQuestions: [(String, String)] = [
    ("happy_home", "What does a happy home mean to you?"),
    ("where_live", "Where would you like to live after marriage?"),
    ("free_day", "What do you enjoy on a free day?"),
    ("families", "How should our families be involved?"),
    ("disagreement", "How do you handle a disagreement?"),
    ("partner", "What are you looking for in a partner?"),
]

private let friendQuestions: [(String, String)] = [
    ("free_day", "What do you enjoy on a free day?"),
    ("reading_watching", "What are you reading or watching now?"),
    ("island", "Which island do you love most?"),
    ("talk_for_hours", "What could you talk about for hours?"),
]

/// The words of a question someone sent. Nil for one this version doesn't know: then it isn't shown.
func questionText(_ id: String?) -> String? { (marriageQuestions + friendQuestions).first { $0.0 == id }?.1 }

let maxAnswers = 3
let answerLength = 150

/// What the short answers on a profile are to. Keep in step with the API's list.
let allPrompts: [(String, String)] = [
    ("matters_most", "What matters most to me in a marriage"),
    ("free_day", "On a free day you'll find me"),
    ("family_says", "My family would say I'm"),
    ("home_feels_right", "A home feels right when"),
    ("grateful_for", "I'm grateful for"),
    ("love_to_learn", "I'd love to learn"),
]

/// The ones to choose from. The one about marriage isn't for people looking for friends.
func answerPrompts(friends: Bool) -> [(String, String)] { friends ? allPrompts.filter { $0.0 != "matters_most" } : allPrompts }

/// What to ask before saving when status and "looking for" don't fit together; nil when they do.
func statusMismatch(gender: String, maritalStatus: String, lookingFor: String) -> String? {
    guard showMultipleWivesOptions else { return nil }
    if maritalStatus == "married" && lookingFor == "marriage" {
        return "You said you're married. If you're looking for a second, third or fourth wife, choose that under Looking for, so people know before they match with you."
    }
    if maritalStatus != "married" && ["second_wife", "third_wife", "fourth_wife"].contains(lookingFor) {
        return "You're looking for another wife, but your status isn't Married. If you're married, choose that, so people know before they match with you."
    }
    return nil
}

/// One answer: `choice` on the edit form, `phrase` on someone's profile.
struct DetailOption {
    let value: String
    let choice: String
    let phrase: String
}

struct DetailField {
    let key: String
    let label: String
    let icon: String
    let options: [DetailOption]
}

/// Optional "more about you" questions, asked after sign-up. Keep keys and values in step with the
/// API (backend/src/app.ts DETAILS) and Android. Nothing that clashes with local norms or the faith.
let detailFields: [DetailField] = [
    DetailField(key: "smoking", label: "Smoking", icon: "lungs", options: [
        DetailOption(value: "no", choice: "No", phrase: "Doesn't smoke"),
        DetailOption(value: "sometimes", choice: "Sometimes", phrase: "Smokes sometimes"),
        DetailOption(value: "yes", choice: "Yes", phrase: "Smokes"),
    ]),
    DetailField(key: "children", label: "Children", icon: "figure.and.child.holdinghands", options: [
        DetailOption(value: "none", choice: "None", phrase: "No children"),
        DetailOption(value: "have", choice: "Have children", phrase: "Has children"),
    ]),
    DetailField(key: "wantsChildren", label: "Want children", icon: "figure.2.and.child.holdinghands", options: [
        DetailOption(value: "yes", choice: "Yes", phrase: "Wants children"),
        DetailOption(value: "not_sure", choice: "Not sure", phrase: "Not sure about children"),
        DetailOption(value: "no", choice: "No", phrase: "Doesn't want children"),
    ]),
    DetailField(key: "moveIsland", label: "Move islands after marriage", icon: "ferry", options: [
        DetailOption(value: "yes", choice: "Happy to", phrase: "Happy to move islands"),
        DetailOption(value: "maybe", choice: "Maybe", phrase: "Open to moving islands"),
        DetailOption(value: "no", choice: "Rather not", phrase: "Would rather not move islands"),
    ]),
    DetailField(key: "livesWith", label: "Lives with", icon: "house", options: [
        DetailOption(value: "family", choice: "Family", phrase: "Lives with family"),
        DetailOption(value: "alone", choice: "Alone", phrase: "Lives alone"),
        DetailOption(value: "others", choice: "Housemates", phrase: "Lives with housemates"),
    ]),
    DetailField(key: "exercise", label: "Exercise", icon: "figure.run", options: [
        DetailOption(value: "often", choice: "Often", phrase: "Exercises often"),
        DetailOption(value: "sometimes", choice: "Sometimes", phrase: "Exercises sometimes"),
        DetailOption(value: "rarely", choice: "Rarely", phrase: "Rarely exercises"),
    ]),
    DetailField(key: "schedule", label: "Early bird or night owl", icon: "sun.horizon", options: [
        DetailOption(value: "early", choice: "Early bird", phrase: "Early bird"),
        DetailOption(value: "night", choice: "Night owl", phrase: "Night owl"),
    ]),
    DetailField(key: "personality", label: "Personality", icon: "face.smiling", options: [
        DetailOption(value: "introvert", choice: "Introvert", phrase: "Introvert"),
        DetailOption(value: "between", choice: "In between", phrase: "Between introvert and extrovert"),
        DetailOption(value: "extrovert", choice: "Extrovert", phrase: "Extrovert"),
    ]),
]

extension Profile {
    /// The answered ones, as icon and phrase, in `detailFields` order.
    var detailFacts: [(icon: String, text: String)] {
        detailFields.compactMap { f in
            f.options.first { $0.value == details?[f.key] }.map { (icon: f.icon, text: $0.phrase) }
        }
    }
}

let maxInterests = 5

/// Interests to pick from (no free text, so nothing to moderate). Keep in step with the API and Android.
let interestOptions: [(String, String)] = [
    ("fishing", "Fishing"), ("diving", "Diving"), ("snorkelling", "Snorkelling"), ("surfing", "Surfing"),
    ("swimming", "Swimming"), ("football", "Football"), ("volleyball", "Volleyball"), ("badminton", "Badminton"),
    ("gym", "Gym"), ("running", "Running"), ("cycling", "Cycling"), ("reading", "Reading"), ("writing", "Writing"),
    ("cooking", "Cooking"), ("baking", "Baking"), ("travel", "Travel"), ("photography", "Photography"), ("art", "Art"),
    ("music", "Music"), ("bodu_beru", "Bodu beru"), ("gaming", "Gaming"), ("films", "Films"), ("gardening", "Gardening"),
    ("volunteering", "Volunteering"), ("tech", "Tech"), ("business", "Business"), ("fashion", "Fashion"), ("coffee", "Coffee"),
]

func interestLabel(_ key: String) -> String? { interestOptions.first { $0.0 == key }?.1 }

extension String {
    /// The first `count` characters as the server counts them, not as they look: thousands of accents on
    /// one letter look like one character, and would all get through `prefix`.
    func start(_ count: Int) -> String { String(unicodeScalars.prefix(count)) }

    /// All of it in pieces of at most `size` characters as the server counts them (UTF-16), never cut in the
    /// middle of one. An empty text is one empty piece.
    func pieces(_ size: Int) -> [String] {
        var all: [String] = [], piece = String.UnicodeScalarView(), length = 0
        for c in unicodeScalars {
            let width = UTF16.width(c)
            if length + width > size {
                all.append(String(piece))
                piece = String.UnicodeScalarView()
                length = 0
            }
            piece.append(c)
            length += width
        }
        all.append(String(piece))
        return all
    }
}

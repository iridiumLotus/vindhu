import Foundation

/// Everything the screens need. The live app talks to the API; demo mode runs on sample data.
protocol VindhuRepository: AnyObject {
    var isDemo: Bool { get }
    func me() async throws -> Me
    /// "I agree" to the current terms of use.
    func acceptTerms() async throws
    func saveProfile(_ input: ProfileInput) async throws -> Profile
    /// Take a break (hidden from everyone new), or come back.
    func setPaused(_ paused: Bool) async throws
    /// How my ID check stands.
    func idCheck() async throws -> IdCheck
    /// Agrees to the ID check and starts one, or goes on with the one that's open.
    func startIdCheck(fullName: String) async throws -> IdCheck
    /// See, and be seen by, verified people only.
    func setCheckedOnly(_ on: Bool) async throws
    /// `cursor` is the previous page's `nextCursor`; nil starts from the top.
    func discover(_ filter: DiscoverFilter, cursor: String?) async throws -> DiscoverPage
    /// `question`: what to ask along with it, if anything.
    func sendInterest(_ id: String, question: String?) async throws -> InterestResult
    func interests(_ box: InterestBox) async throws -> [Interest]
    func accept(_ id: String) async throws -> InterestResult
    func decline(_ id: String) async throws
    /// Right after declining: their interest waits for an answer again.
    func undoDecline(_ id: String) async throws
    /// Take back an interest I sent that hasn't been answered.
    func withdrawInterest(_ id: String) async throws
    func setFavorite(_ id: String, _ on: Bool) async throws
    func favorites() async throws -> [Profile]
    func matches() async throws -> [Match]
    func unmatch(_ matchId: String) async throws
    /// Share my hidden name with this match.
    func shareName(_ matchId: String) async throws
    func block(_ userId: String) async throws
    /// People I've blocked.
    func blocked() async throws -> [BlockedPerson]
    func unblock(_ userId: String) async throws
    /// "Not for me": leaves them out of Discover for a while.
    func setHidden(_ userId: String, _ on: Bool) async throws
    /// `details` is the reporter's own words (up to 2000 characters); evidence is only what they ticked.
    func report(_ userId: String, reason: ReportReason, details: String, evidence: [ChatMessage]) async throws
    /// To the people who make Vindhu, with the app's version and the phone's model. `email` is for an answer.
    func sendFeedback(_ message: String, email: String?) async throws
    func deleteAccount() async throws
}

final class RemoteRepository: VindhuRepository {
    let api: APIClient
    init(api: APIClient) { self.api = api }

    var isDemo: Bool { false }
    func me() async throws -> Me { try await api.me() }
    func acceptTerms() async throws { try await api.acceptTerms() }
    func saveProfile(_ input: ProfileInput) async throws -> Profile { try await api.saveProfile(input) }
    func setPaused(_ paused: Bool) async throws { try await api.setPaused(paused) }
    func idCheck() async throws -> IdCheck { try await api.idCheck() }
    func startIdCheck(fullName: String) async throws -> IdCheck { try await api.startIdCheck(fullName: fullName) }
    func setCheckedOnly(_ on: Bool) async throws { try await api.setCheckedOnly(on) }
    func discover(_ filter: DiscoverFilter, cursor: String?) async throws -> DiscoverPage { try await api.discover(filter, cursor: cursor) }
    func sendInterest(_ id: String, question: String?) async throws -> InterestResult { try await api.sendInterest(id, question: question) }
    func interests(_ box: InterestBox) async throws -> [Interest] { try await api.interests(box) }
    func accept(_ id: String) async throws -> InterestResult { try await api.accept(id) }
    func decline(_ id: String) async throws { try await api.decline(id) }
    func undoDecline(_ id: String) async throws { try await api.undoDecline(id) }
    func withdrawInterest(_ id: String) async throws { try await api.withdrawInterest(id) }
    func setFavorite(_ id: String, _ on: Bool) async throws { try await api.setFavorite(id, on) }
    func favorites() async throws -> [Profile] { try await api.favorites() }
    func matches() async throws -> [Match] { try await api.matches() }
    func unmatch(_ matchId: String) async throws { try await api.unmatch(matchId) }
    func shareName(_ matchId: String) async throws { try await api.shareName(matchId) }
    func block(_ userId: String) async throws { try await api.block(userId) }
    func blocked() async throws -> [BlockedPerson] { try await api.blocked() }
    func unblock(_ userId: String) async throws { try await api.unblock(userId) }
    func setHidden(_ userId: String, _ on: Bool) async throws { try await api.setHidden(userId, on) }
    func report(_ userId: String, reason: ReportReason, details: String, evidence: [ChatMessage]) async throws {
        // The server keeps 4,000 characters of a message, and 50 messages. A longer one goes in pieces, so nothing
        // that can be read in the chat is missing. If that makes too many, the longest lose their ends first.
        let pieces = evidence.suffix(50).map { ($0, $0.body.pieces(4000)) }
        var most = pieces.map { $0.1.count }.max() ?? 0
        while most > 1, pieces.reduce(0, { $0 + min($1.1.count, most) }) > 50 { most -= 1 }
        // Who reads the report should know that there was more.
        let cut = "… [the message goes on, the app cut it here]"
        let ev = pieces.flatMap { m, parts in
            parts.prefix(most).enumerated().map { i, part -> APIClient.Evidence in
                let wasCut = i == most - 1 && parts.count > most
                let body: String = wasCut ? part.pieces(4000 - cut.utf16.count)[0] + cut : part
                return APIClient.Evidence(sender: m.isOwn ? "me" : "them", body: body,
                                   timestamp: Int64(m.timestamp.timeIntervalSince1970 * 1000), edited: m.edited ? true : nil)
            }
        }
        try await api.report(userId, reason: reason, details: details.start(2000), evidence: ev.isEmpty ? nil : ev)
    }
    func sendFeedback(_ message: String, email: String?) async throws { try await api.sendFeedback(message, email: email) }
    func deleteAccount() async throws { try await api.deleteAccount() }
}

final class DemoRepository: VindhuRepository {
    private var myProfile: Profile? = {
        var p = DemoData.me
        p.paused = false
        return p
    }()
    private var profiles = DemoData.profiles
    private var friendProfiles = DemoData.friendProfiles
    private var favoriteIds: Set<String> = [DemoData.profiles[1].id]
    /// What I asked with each interest I sent; empty for nothing.
    private var sent: [String: String] = [:]
    private var received = DemoData.received
    private var receivedAsFriend = [Interest(profile: DemoData.friendProfiles[2], status: "pending", sentAt: "")]
    private var matchList = DemoData.matches
    private var blockedPeople: [Profile] = []
    private var hidden: Set<String> = []

    /// Looking for friends: true with their own gender, false from before that. Nil: not looking for friends.
    init(friends: Bool? = nil) {
        guard let friends else { return }
        myProfile?.lookingFor = "friendship"
        myProfile?.friends = friends
    }

    private var waiting: [Interest] {
        get { myProfile?.friends == true ? receivedAsFriend : received }
        set { if myProfile?.friends == true { receivedAsFriend = newValue } else { received = newValue } }
    }

    var isDemo: Bool { true }
    private func pause() async { try? await Task.sleep(for: .milliseconds(250)) }

    func acceptTerms() async throws { await pause() }

    func me() async throws -> Me {
        await pause()
        return Me(userId: "demo-me", profile: myProfile, matrixUserId: "@demo:vindhu.local", idCheck: DemoData.idCheck)
    }

    func saveProfile(_ i: ProfileInput) async throws -> Profile {
        await pause()
        var p = Profile(id: "demo-me", displayName: i.displayName, gender: i.gender, age: DemoData.age(from: i.birthDate),
                        atoll: i.atoll, island: i.island, job: i.job, education: i.education, heightCm: i.heightCm,
                        maritalStatus: i.maritalStatus, about: i.about, lookingFor: i.lookingFor,
                        nameHidden: i.nameHidden, art: i.art, artHue: i.artHue, birthDate: i.birthDate,
                        details: i.details ?? myProfile?.details, interests: i.interests ?? myProfile?.interests, answers: i.answers ?? myProfile?.answers)
        p.paused = myProfile?.paused ?? false
        p.idChecked = myProfile?.idChecked
        p.checkedOnly = myProfile?.checkedOnly
        p.fullName = myProfile?.fullName
        p.friends = i.lookingFor == "friendship"
        myProfile = p
        return p
    }

    func setPaused(_ paused: Bool) async throws {
        await pause()
        myProfile?.paused = paused
    }

    func idCheck() async throws -> IdCheck {
        await pause()
        return IdCheck(state: myProfile?.idChecked == true ? "checked" : "none")
    }

    /// Passes at once: there's no page to open in the demo.
    func startIdCheck(fullName: String) async throws -> IdCheck {
        await pause()
        myProfile?.fullName = fullName
        myProfile?.idChecked = true
        myProfile?.checkedOnly = false
        return IdCheck(state: "checked")
    }

    func setCheckedOnly(_ on: Bool) async throws {
        await pause()
        myProfile?.checkedOnly = on
    }

    func discover(_ f: DiscoverFilter, cursor: String?) async throws -> DiscoverPage {
        await pause()
        let matched = Set(matchList.map(\.profile.id))
        let page: [Profile] = (myProfile?.friends == true ? friendProfiles : profiles)
            .filter { p in !receivedAsFriend.contains { $0.profile.id == p.id } }
            .filter { sent[$0.id] == nil && !hidden.contains($0.id) && !matched.contains($0.id) }
            .filter { (f.minAge...f.maxAge).contains($0.age) }
            .filter { myProfile?.checkedOnly != true || $0.idChecked == true }
            .filter { f.atoll == nil || $0.atoll == f.atoll }
            .filter { f.maritalStatus.isEmpty || f.maritalStatus.contains($0.maritalStatus) }
            .filter { f.lookingFor.isEmpty || f.lookingFor.contains($0.lookingFor) }
            .map { var p = $0; p.favorite = favoriteIds.contains(p.id); return p }
        return DiscoverPage(profiles: page, nextCursor: nil)
    }

    func sendInterest(_ id: String, question: String?) async throws -> InterestResult {
        await pause()
        sent[id] = question ?? ""
        return InterestResult(status: "sent")
    }

    func interests(_ box: InterestBox) async throws -> [Interest] {
        await pause()
        switch box {
        case .received: return waiting
        case .sent: return (myProfile?.friends == true ? friendProfiles : profiles).filter { sent[$0.id] != nil }.map { Interest(profile: $0, status: "pending", sentAt: "", question: sent[$0.id]) }
        }
    }

    func accept(_ id: String) async throws -> InterestResult {
        await pause()
        guard let i = waiting.firstIndex(where: { $0.profile.id == id }) else { return InterestResult(status: "declined") }
        let interest = waiting.remove(at: i)
        let m = Match(id: "m-\(id)", profile: interest.profile, matrixUserId: "@demo-\(id):vindhu.local", roomId: nil, matchedAt: "", theirQuestion: interest.question)
        matchList.insert(m, at: 0)
        return InterestResult(status: "matched", matchId: m.id)
    }

    private var declined: [Interest] = []
    func decline(_ id: String) async throws {
        declined += waiting.filter { $0.profile.id == id }
        waiting.removeAll { $0.profile.id == id }
        hidden.insert(id)
    }
    func undoDecline(_ id: String) async throws {
        waiting += declined.filter { $0.profile.id == id }
        declined.removeAll { $0.profile.id == id }
        hidden.remove(id)
    }
    func withdrawInterest(_ id: String) async throws { await pause(); sent[id] = nil }
    func setFavorite(_ id: String, _ on: Bool) async throws { if on { favoriteIds.insert(id) } else { favoriteIds.remove(id) } }
    func favorites() async throws -> [Profile] { (myProfile?.friends == true ? friendProfiles : profiles).filter { favoriteIds.contains($0.id) } }
    func matches() async throws -> [Match] { await pause(); return matchList }
    func unmatch(_ matchId: String) async throws { matchList.removeAll { $0.id == matchId } }
    func shareName(_ matchId: String) async throws {
        await pause()
        if let i = matchList.firstIndex(where: { $0.id == matchId }) { matchList[i].nameSharedByMe = true }
    }
    func block(_ userId: String) async throws {
        let everyone = profiles + friendProfiles + received.map(\.profile) + matchList.map(\.profile)
        if let p = everyone.first(where: { $0.id == userId }) { blockedPeople.append(p) }
        matchList.removeAll { $0.profile.id == userId }
        profiles.removeAll { $0.id == userId }
        friendProfiles.removeAll { $0.id == userId }
        received.removeAll { $0.profile.id == userId }
        receivedAsFriend.removeAll { $0.profile.id == userId }
    }
    func blocked() async throws -> [BlockedPerson] {
        await pause()
        return blockedPeople.map { BlockedPerson(id: $0.id, displayName: $0.displayName, art: $0.art, artHue: $0.artHue) }
    }
    func unblock(_ userId: String) async throws {
        await pause()
        guard let i = blockedPeople.firstIndex(where: { $0.id == userId }) else { return }
        let p = blockedPeople.remove(at: i)
        if p.gender == myProfile?.gender { friendProfiles.append(p) } else { profiles.append(p) }
    }
    func setHidden(_ userId: String, _ on: Bool) async throws { if on { hidden.insert(userId) } else { hidden.remove(userId) } }
    func report(_ userId: String, reason: ReportReason, details: String, evidence: [ChatMessage]) async throws { await pause() }
    func sendFeedback(_ message: String, email: String?) async throws { await pause() }
    func deleteAccount() async throws { myProfile = nil }
}

/// Sample people for demo mode, screenshots and store review. All fictional.
enum DemoData {
    static func age(from birthDate: String) -> Int {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        guard let d = f.date(from: birthDate) else { return 0 }
        return Calendar.current.dateComponents([.year], from: d, to: .now).year ?? 0
    }

    static let idCheck = IdCheckOffer(by: "Didit", about: "Didit, a company that checks IDs, looks at your national ID card and a selfie. You send them to Didit, not to us. "
        + "We get the result and compare the card with the full name you type here, and with the birth date and sex on your profile. Then we ask Didit to delete everything.", card: "national ID card")

    static let me = Profile(
        id: "demo-me", displayName: "Ahmed", gender: "male", age: 30, atoll: "Kaafu", island: "Malé",
        job: "Software engineer", education: "Degree", heightCm: 175, maritalStatus: "never_married",
        about: "Quiet weekends, early fishing trips and good books. Looking for someone kind to build a home with.",
        birthDate: "1996-02-14")

    /// The others looking for friends, for a man.
    static let friendProfiles: [Profile] = [
        Profile(id: "f1", displayName: "Ibrahim", gender: "male", age: 31, atoll: "Seenu", island: "Hithadhoo",
                job: "Marine engineer", education: "Degree", heightCm: 178, maritalStatus: "married",
                about: "New in the capital and looking for people to fish and play football with.", lookingFor: "friendship"),
        Profile(id: "f2", displayName: "Yoosuf", gender: "male", age: 28, atoll: "Kaafu", island: "Malé",
                job: "Teacher", education: "Degree", heightCm: 171, maritalStatus: "never_married",
                about: "Coffee, books and long walks. Always up for a game of chess.", lookingFor: "friendship"),
        Profile(id: "f3", displayName: "Naseem", gender: "male", age: 33, atoll: "Baa", island: "Eydhafushi",
                job: "Electrician", education: "Diploma", heightCm: 174, maritalStatus: "divorced",
                about: "Fishing on weekends, football on Thursdays. Tea any time.", lookingFor: "friendship"),
    ]

    static let profiles: [Profile] = [
        Profile(id: "p1", displayName: "Aishath", gender: "female", age: 28, atoll: "Gnaviyani", island: "Fuvahmulah",
                job: "Teacher", education: "Degree", heightCm: 160, maritalStatus: "never_married",
                about: "Happiest by the sea with a good book. Teaching is my calling, and family comes first.",
                details: ["smoking": "no", "children": "none", "wantsChildren": "yes", "moveIsland": "maybe", "livesWith": "family", "schedule": "early"],
                interests: ["reading", "snorkelling", "baking", "travel"],
                answers: [Answer(question: "matters_most", answer: "Kindness when things are hard, not only when they're easy."),
                          Answer(question: "free_day", answer: "Baking for my nieces, then a swim before sunset.")], idChecked: true),
        Profile(id: "p2", displayName: "Mariyam", gender: "female", age: 27, atoll: "Seenu", island: "Hithadhoo",
                job: "Nurse", education: "Diploma", heightCm: 158, maritalStatus: "never_married",
                about: "Night shifts taught me patience. Family means everything to me. I make the best mas huni on Addu."),
        Profile(id: "p3", displayName: "Fathimath", gender: "female", age: 31, atoll: "Kaafu", island: "Malé",
                job: "Civil servant", education: "Master's", heightCm: 163, maritalStatus: "divorced",
                about: "Calm, organised and a big believer in second chances. Weekend snorkeler.", idChecked: true),
        Profile(id: "p4", displayName: "Hawwa", gender: "female", age: 26, atoll: "Haa Dhaalu", island: "Kulhudhuffushi",
                job: "Accountant", education: "Degree", heightCm: 155, maritalStatus: "never_married",
                about: "Numbers by day, baking by night. Looking for someone ready to settle down."),
        Profile(id: "p5", displayName: "Aminath", gender: "female", age: 29, atoll: "Gaafu Dhaalu", island: "Thinadhoo",
                job: "Doctor", education: "MBBS", heightCm: 165, maritalStatus: "never_married",
                about: "Working at the regional hospital. I want a partner who supports each other's goals."),
        Profile(id: "p6", displayName: "Shifa", gender: "female", age: 25, atoll: "Kaafu", island: "Hulhumalé",
                job: "Designer", education: "Degree", heightCm: 157, maritalStatus: "never_married",
                about: "Sketchbook always in my bag. Sunsets at the beach, long talks and kindness."),
    ]

    static let received: [Interest] = [
        Interest(profile: Profile(id: "r1", displayName: "Nashwa", gender: "female", age: 27, atoll: "Laamu", island: "Gan",
                                  job: "Pharmacist", education: "Degree", heightCm: 159, maritalStatus: "never_married",
                                  about: "Simple, honest and close to my family."), status: "pending", sentAt: "", question: "happy_home"),
        Interest(profile: Profile(id: "r2", displayName: "Raheema", gender: "female", age: 30, atoll: "Raa", island: "Ungoofaaru",
                                  job: "Island council officer", education: "Diploma", heightCm: 161, maritalStatus: "widowed",
                                  about: "Strong faith, warm heart. Looking for a respectful, patient partner."), status: "pending", sentAt: ""),
        Interest(profile: Profile(id: "r3", displayName: "Zahura", gender: "female", age: 29, atoll: "Baa", island: "Eydhafushi",
                                  job: "Primary teacher", education: "Degree", heightCm: 158, maritalStatus: "never_married",
                                  about: "Patient, cheerful and happiest around children and good food.", art: 1), status: "pending", sentAt: ""),
        Interest(profile: Profile(id: "r4", displayName: "Nahula", gender: "female", age: 32, atoll: "Seenu", island: "Hithadhoo",
                                  job: "Bank officer", education: "Degree", heightCm: 164, maritalStatus: "divorced",
                                  about: "Steady, honest and ready for a fresh start.", art: 8), status: "pending", sentAt: ""),
        Interest(profile: Profile(id: "r5", displayName: "Ziyana", gender: "female", age: 26, atoll: "Kaafu", island: "Hulhumalé",
                                  job: "Dental nurse", education: "Diploma", heightCm: 157, maritalStatus: "never_married",
                                  about: "Morning walks, strong tea and long phone calls with my mother.", art: 0), status: "pending", sentAt: ""),
    ]

    static let matches: [Match] = [
        Match(id: "m1", profile: Profile(id: "q1", displayName: "Shaha", gender: "female", age: 28, atoll: "Alifu Alifu", island: "Rasdhoo",
                                         job: "Resort HR manager", education: "Degree", heightCm: 162, maritalStatus: "never_married",
                                         about: "Island girl working on resorts. Love diving and family dinners."),
              matrixUserId: "@demo-q1:vindhu.local", roomId: "!demo1:vindhu.local", matchedAt: ""),
        Match(id: "m2", profile: Profile(id: "q2", displayName: "Liusha", gender: "female", age: 26, atoll: "Kaafu", island: "Malé",
                                         job: "Lawyer", education: "LLB", heightCm: 156, maritalStatus: "never_married",
                                         about: "Coffee, books and debates I usually win."),
              matrixUserId: "@demo-q2:vindhu.local", roomId: nil, matchedAt: ""),
    ]

    /// This morning, so the sample chat never looks old.
    private static func today(_ minutes: Double) -> Date { Calendar.current.startOfDay(for: .now).addingTimeInterval(8 * 3600 + minutes * 60) }

    static let conversations: [String: [ChatMessage]] = [
        "m1": [
            ChatMessage(id: "1", body: "Assalaamu alaikum! Thank you for accepting 🙂", isOwn: true, timestamp: today(0)),
            ChatMessage(id: "2", body: "Wa alaikumussalaam! Nice to meet you, Ahmed.", isOwn: false, timestamp: today(5)),
            ChatMessage(id: "3", body: "Your profile says you dive. Where's your favourite spot?", isOwn: true, timestamp: today(10)),
            ChatMessage(id: "4", body: "Rasdhoo Madivaru, hammerheads in the early morning. You should try it!", isOwn: false, timestamp: today(15)),
            ChatMessage(id: "5", body: "That sounds amazing. Maybe our families could meet first 😄", isOwn: true, timestamp: today(20)),
            ChatMessage(id: "6", body: "I'd like that. Let's plan it for Friday.", isOwn: false, timestamp: today(25)),
        ],
        "m2": [
            ChatMessage(id: "1", body: "Assalaamu alaikum! How was the trip?", isOwn: true, timestamp: today(0)),
            ChatMessage(id: "2", body: "Wa alaikumussalaam! Calm sea the whole way. Look:", isOwn: false, timestamp: today(4)),
            ChatMessage(id: "3", body: "Photo", isOwn: false, timestamp: today(5),
                        photo: ChatPhoto(source: "demo-theirs", thumbnail: nil, width: 1200, height: 900)),
            ChatMessage(id: "4", body: "Beautiful. This was my evening:", isOwn: true, timestamp: today(9)),
            ChatMessage(id: "5", body: "Photo", isOwn: true, timestamp: today(10),
                        photo: ChatPhoto(source: "demo-mine", thumbnail: nil, width: 900, height: 1200)),
        ],
    ]
}

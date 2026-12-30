package org.vindhu.app.data

import kotlinx.coroutines.delay

/** Everything the screens need. The live app talks to the API; demo mode runs on sample data. */
interface VindhuRepository {
    suspend fun me(): Me
    /** "I agree" to the current terms of use. */
    suspend fun acceptTerms()
    suspend fun saveProfile(input: ProfileInput): Profile
    /** Take a break (hidden from everyone new), or come back. */
    suspend fun setPaused(paused: Boolean)
    /** How my ID check stands. */
    suspend fun idCheck(): IdCheck
    /** Agrees to the ID check and starts one, or goes on with the one that's open. */
    suspend fun startIdCheck(fullName: String): IdCheck
    /** See, and be seen by, verified people only. */
    suspend fun setCheckedOnly(on: Boolean)
    /** One page of people; pass the page's [DiscoverPage.nextCursor] back for the next one. */
    suspend fun discover(filter: DiscoverFilter, cursor: String? = null): DiscoverPage
    /** [question]: what to ask along with it, if anything. */
    suspend fun sendInterest(userId: String, question: String? = null): InterestResult
    /** Whom an interest is being sent to: a second tap would ask the question again, also after a look at another tab. */
    val interestsOnTheirWay: MutableSet<String>
    suspend fun interests(box: InterestBox): List<Interest>
    suspend fun accept(userId: String): InterestResult
    suspend fun decline(userId: String)
    /** Right after declining: their interest waits for an answer again. */
    suspend fun undoDecline(userId: String)
    /** Take back an interest I sent that hasn't been answered. */
    suspend fun withdrawInterest(userId: String)
    suspend fun setFavorite(userId: String, favorite: Boolean)
    suspend fun favorites(): List<Profile>
    suspend fun matches(): List<Match>
    suspend fun unmatch(matchId: String)
    /** Share my real name with this match (shown once they've shared theirs, or never hid it). */
    suspend fun shareName(matchId: String)
    suspend fun block(userId: String)
    /** People I've blocked. */
    suspend fun blocked(): List<BlockedPerson>
    suspend fun unblock(userId: String)
    /** "Not for me": leaves them out of Discover for a while (or takes that back). They aren't told. */
    suspend fun setHidden(userId: String, hidden: Boolean)
    suspend fun report(userId: String, reason: ReportReason, details: String, evidence: List<ChatMessage>)
    /** To the people who make Vindhu, with the app's version and the phone's model. [email] is for an answer. */
    suspend fun sendFeedback(message: String, email: String?)
    suspend fun deleteAccount()
}

class RemoteRepository(private val api: ApiClient) : VindhuRepository {
    override suspend fun me() = api.me()
    override suspend fun acceptTerms() = api.acceptTerms()
    override suspend fun saveProfile(input: ProfileInput) = api.saveProfile(input)
    override suspend fun setPaused(paused: Boolean) = api.setPaused(paused)
    override suspend fun idCheck() = api.idCheck()
    override suspend fun startIdCheck(fullName: String) = api.startIdCheck(fullName)
    override suspend fun setCheckedOnly(on: Boolean) = api.setCheckedOnly(on)
    override suspend fun discover(filter: DiscoverFilter, cursor: String?) = api.discover(filter, cursor)
    override val interestsOnTheirWay = mutableSetOf<String>()
    override suspend fun sendInterest(userId: String, question: String?) = api.sendInterest(userId, question)
    override suspend fun interests(box: InterestBox) = api.interests(box)
    override suspend fun accept(userId: String) = api.accept(userId)
    override suspend fun decline(userId: String) = api.decline(userId)
    override suspend fun undoDecline(userId: String) = api.undoDecline(userId)
    override suspend fun withdrawInterest(userId: String) = api.withdrawInterest(userId)
    override suspend fun setFavorite(userId: String, favorite: Boolean) = api.setFavorite(userId, favorite)
    override suspend fun favorites() = api.favorites()
    override suspend fun matches() = api.matches()
    override suspend fun unmatch(matchId: String) = api.unmatch(matchId)
    override suspend fun shareName(matchId: String) = api.shareName(matchId)
    override suspend fun block(userId: String) = api.block(userId)
    override suspend fun blocked() = api.blocked()
    override suspend fun unblock(userId: String) = api.unblock(userId)
    override suspend fun setHidden(userId: String, hidden: Boolean) = api.setHidden(userId, hidden)
    override suspend fun report(userId: String, reason: ReportReason, details: String, evidence: List<ChatMessage>) =
        api.report(
            userId, reason, details,
            evidence.takeIf { it.isNotEmpty() }?.let(::evidencePieces),
        )
    override suspend fun sendFeedback(message: String, email: String?) = api.sendFeedback(message, email)
    override suspend fun deleteAccount() = api.deleteAccount()
}

/** The server keeps this much of a message in a report, and this many of them. */
private const val EVIDENCE_BODY_MAX = 4000
private const val EVIDENCE_MAX = 50

/**
 * [messages] as a report sends them. A longer one goes in pieces, so nothing that can be read in the
 * chat is missing from the report. If that makes too many, the longest lose their ends first.
 */
internal fun evidencePieces(messages: List<ChatMessage>): List<ApiClient.Evidence> {
    val pieces = messages.map { m -> m to m.body.inPieces(EVIDENCE_BODY_MAX) }
    var most = pieces.maxOfOrNull { it.second.size } ?: 0
    while (most > 1 && pieces.sumOf { minOf(it.second.size, most) } > EVIDENCE_MAX) most--
    return pieces.flatMap { (m, parts) ->
        parts.take(most).mapIndexed { i, part ->
            // Who reads the report should know that there was more.
            val text = if (i == most - 1 && parts.size > most) part.inPieces(EVIDENCE_BODY_MAX - EVIDENCE_CUT.length).first() + EVIDENCE_CUT else part
            ApiClient.Evidence(if (m.isOwn) "me" else "them", text, m.timestamp, true.takeIf { _ -> m.edited })
        }
    }
}

private const val EVIDENCE_CUT = "… [the message goes on, the app cut it here]"

/** Whether a report with [messages] would leave out the ends of long ones. */
internal fun evidenceIsCut(messages: List<ChatMessage>) = messages.sumOf { it.body.inPieces(EVIDENCE_BODY_MAX).size } > EVIDENCE_MAX

/** Never cut in the middle of an emoji. An empty text is one empty piece. */
private fun String.inPieces(size: Int): List<String> = buildList {
    var from = 0
    do {
        var to = minOf(from + size, this@inPieces.length)
        if (to < this@inPieces.length && this@inPieces[to - 1].isHighSurrogate()) to--
        add(substring(from, to))
        from = to
    } while (from < this@inPieces.length)
}

class DemoRepository : VindhuRepository {
    private var myProfile: Profile? = DemoData.me.copy(paused = false)
    private val profiles = DemoData.profiles.toMutableList()
    private val friendProfiles = DemoData.friendProfiles.toMutableList()
    private val favorites = mutableSetOf(DemoData.profiles[1].id)
    /** What I asked with each interest I sent. */
    private val sent = mutableMapOf<String, String?>()
    private val received = DemoData.received.toMutableList()
    private val receivedAsFriend = mutableListOf(DemoData.receivedAsFriend)
    private val waiting get() = if (myProfile?.friends == true) receivedAsFriend else received
    private val matches = DemoData.matches.toMutableList()
    private val hidden = mutableSetOf<String>()
    private val blockedPeople = mutableListOf<Profile>()

    private suspend fun pause() = delay(250)

    override suspend fun acceptTerms() = pause()

    override suspend fun me(): Me { pause(); return Me("demo-me", myProfile, "@demo:vindhu.local", idCheck = DemoData.idCheck) }

    override suspend fun saveProfile(input: ProfileInput): Profile {
        pause()
        val p = Profile(
            id = "demo-me", displayName = input.displayName, gender = input.gender,
            age = DemoData.ageFrom(input.birthDate), atoll = input.atoll, island = input.island,
            job = input.job, education = input.education, heightCm = input.heightCm,
            maritalStatus = input.maritalStatus, about = input.about, birthDate = input.birthDate,
            lookingFor = input.lookingFor, nameHidden = input.nameHidden, art = input.art, artHue = input.artHue,
            details = input.details ?: myProfile?.details.orEmpty(), interests = input.interests ?: myProfile?.interests.orEmpty(), answers = input.answers ?: myProfile?.answers.orEmpty(),
            paused = myProfile?.paused ?: false, idChecked = myProfile?.idChecked ?: false, checkedOnly = myProfile?.checkedOnly, fullName = myProfile?.fullName,
            friends = input.lookingFor == "friendship",
        )
        myProfile = p
        return p
    }

    override suspend fun setPaused(paused: Boolean) {
        pause()
        myProfile = myProfile?.copy(paused = paused)
    }

    override suspend fun idCheck(): IdCheck { pause(); return IdCheck(if (myProfile?.idChecked == true) "checked" else "none") }

    /** Passes at once: there's no page to open in the demo. */
    override suspend fun startIdCheck(fullName: String): IdCheck {
        pause()
        myProfile = myProfile?.copy(idChecked = true, checkedOnly = false, fullName = fullName)
        return IdCheck("checked")
    }

    override suspend fun setCheckedOnly(on: Boolean) {
        pause()
        myProfile = myProfile?.copy(checkedOnly = on)
    }

    override suspend fun discover(filter: DiscoverFilter, cursor: String?): DiscoverPage {
        pause()
        val matched = matches.map { it.profile.id }.toSet()
        return DiscoverPage(
            (if (myProfile?.friends == true) friendProfiles - receivedAsFriend.map { it.profile }.toSet() else profiles)
                .filter { it.id !in sent && it.id !in matched && it.id !in hidden && it.age in filter.minAge..filter.maxAge }
                .filter { myProfile?.checkedOnly != true || it.idChecked }
                .filter { filter.atoll == null || it.atoll == filter.atoll }
                .filter { filter.maritalStatus.isEmpty() || it.maritalStatus in filter.maritalStatus }
                .filter { filter.lookingFor.isEmpty() || it.lookingFor in filter.lookingFor }
                .map { it.copy(favorite = it.id in favorites) },
            nextCursor = null,
        )
    }

    override val interestsOnTheirWay = mutableSetOf<String>()
    override suspend fun sendInterest(userId: String, question: String?): InterestResult {
        pause()
        sent[userId] = question
        return InterestResult("sent")
    }

    override suspend fun interests(box: InterestBox): List<Interest> {
        pause()
        return when (box) {
            InterestBox.Received -> waiting.toList()
            InterestBox.Sent -> (if (myProfile?.friends == true) friendProfiles else profiles).filter { it.id in sent }.map { Interest(it, "pending", "2026-11-28T10:00:00Z", sent[it.id]) }
        }
    }

    override suspend fun accept(userId: String): InterestResult {
        pause()
        val interest = waiting.firstOrNull { it.profile.id == userId } ?: return InterestResult("declined")
        waiting.remove(interest)
        val match = Match("m-$userId", interest.profile, "@demo-$userId:vindhu.local", null, "2026-11-29T09:00:00Z", theirQuestion = interest.question)
        matches.add(0, match)
        return InterestResult("matched", match.id)
    }

    private val declined = mutableListOf<Interest>()

    override suspend fun decline(userId: String) {
        pause()
        declined += waiting.filter { it.profile.id == userId }
        waiting.removeAll { it.profile.id == userId }
        hidden += userId
    }

    override suspend fun undoDecline(userId: String) {
        waiting += declined.filter { it.profile.id == userId }
        declined.removeAll { it.profile.id == userId }
        hidden -= userId
    }

    override suspend fun withdrawInterest(userId: String) { pause(); sent -= userId }

    override suspend fun setFavorite(userId: String, favorite: Boolean) {
        if (favorite) favorites += userId else favorites -= userId
    }

    override suspend fun favorites(): List<Profile> = (if (myProfile?.friends == true) friendProfiles else profiles).filter { it.id in favorites }

    override suspend fun matches(): List<Match> { pause(); return matches.toList() }

    override suspend fun unmatch(matchId: String) { matches.removeAll { it.id == matchId } }

    override suspend fun shareName(matchId: String) {
        val i = matches.indexOfFirst { it.id == matchId }
        if (i >= 0) matches[i] = matches[i].copy(nameSharedByMe = true)
    }

    override suspend fun blocked(): List<BlockedPerson> {
        pause()
        return blockedPeople.map { BlockedPerson(it.id, it.displayName, it.art, it.artHue) }
    }

    override suspend fun unblock(userId: String) {
        val p = blockedPeople.firstOrNull { it.id == userId } ?: return
        blockedPeople.remove(p)
        if (p.gender == myProfile?.gender) friendProfiles += p else profiles += p
    }

    override suspend fun setHidden(userId: String, hidden: Boolean) {
        if (hidden) this.hidden += userId else this.hidden -= userId
    }

    override suspend fun block(userId: String) {
        (profiles + friendProfiles + received.map { it.profile } + matches.map { it.profile }).firstOrNull { it.id == userId }?.let { blockedPeople.add(0, it) }
        matches.removeAll { it.profile.id == userId }
        profiles.removeAll { it.id == userId }
        friendProfiles.removeAll { it.id == userId }
        received.removeAll { it.profile.id == userId }
        receivedAsFriend.removeAll { it.profile.id == userId }
    }

    override suspend fun report(userId: String, reason: ReportReason, details: String, evidence: List<ChatMessage>) = pause()
    override suspend fun sendFeedback(message: String, email: String?) = pause()

    override suspend fun deleteAccount() { myProfile = null }
}

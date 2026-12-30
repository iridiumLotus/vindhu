package org.vindhu.app.data

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.security.MessageDigest
import kotlinx.serialization.Serializable

@Serializable
data class Profile(
    val id: String,
    val displayName: String,
    val gender: String,
    val age: Int,
    val atoll: String,
    val island: String,
    val job: String = "",
    val education: String = "",
    val heightCm: Int? = null,
    val maritalStatus: String,
    val about: String = "",
    val lookingFor: String = "marriage",
    /** Others see "Anonymous" (the API already swaps the name) until both people share names. */
    val nameHidden: Boolean = false,
    /** Flower art the person picked (0 until ART_STYLES); null means art generated from their id. */
    val art: Int? = null,
    /** Hue rotation in degrees for the art; null keeps its original colours. */
    val artHue: Int? = null,
    val favorite: Boolean? = null,
    val birthDate: String? = null,
    /** Optional answers keyed by [org.vindhu.app.ui.DetailFields] (smoking, children, ...). */
    val details: Map<String, String> = emptyMap(),
    val interests: List<String> = emptyList(),
    /** Up to three short answers, in the order they chose (see [org.vindhu.app.ui.AnswerPrompts]). */
    val answers: List<Answer> = emptyList(),
    /** In Favourites: "matched", or "sent" when I've already asked them. */
    val contact: String? = null,
    /** In Favourites: their interest already waits for my answer. */
    val askedMe: Boolean = false,
    /** Only on my own profile: I'm taking a break. Null from a server that doesn't know breaks. */
    val paused: Boolean? = null,
    /** Has the "Verified" badge. */
    val idChecked: Boolean = false,
    /** Only on my own profile: I only see, and am only seen by, people with the badge. */
    val checkedOnly: Boolean? = null,
    /** Only on my own profile, with the badge: the full name I gave for it. Others never get it. */
    val fullName: String? = null,
    /**
     * Only on my own profile: I'm among those looking for friends, who only meet others there of their
     * own gender. False with "friendship" for someone who chose it when it still meant the opposite one.
     */
    val friends: Boolean? = null,
) {
    /** In a chat a hidden name can have been shared: then "Name hidden" beside it would be wrong. */
    fun asInChat() = if (displayName == "Anonymous") this else copy(nameHidden = false)
}

@Serializable
data class Answer(val question: String, val answer: String)

@Serializable
data class ProfileInput(
    val displayName: String,
    val gender: String,
    val birthDate: String,
    val atoll: String,
    val island: String,
    val job: String,
    val education: String,
    val heightCm: Int?,
    val maritalStatus: String,
    val about: String,
    val lookingFor: String = "marriage",
    val nameHidden: Boolean = false,
    val art: Int? = null,
    val artHue: Int? = null,
    /** Null keeps what is saved (the sign-up form doesn't ask for these). */
    val details: Map<String, String>? = null,
    val interests: List<String>? = null,
    val answers: List<Answer>? = null,
    /** Tells the server that whoever chose "friendship" here was told it's with their own gender. Only when they were: it answers for them. */
    val friendsOwnGender: Boolean = false,
)

/** Chose friendship when it still meant the opposite gender, and hasn't answered since. */
val Profile.friendshipUnanswered get() = lookingFor == "friendship" && friends == false

/** The whole profile as it is, to save it again. */
fun Profile.toInput() = ProfileInput(
    displayName, gender, birthDate.orEmpty(), atoll, island, job, education, heightCm, maritalStatus, about, lookingFor, nameHidden, art, artHue,
)

@Serializable
data class Me(
    val userId: String,
    val profile: Profile?,
    val matrixUserId: String,
    /** Agreed to the current terms of use. A server without terms doesn't send it. */
    val termsAccepted: Boolean = true,
    /** The platforms this server can send notifications to. An older server doesn't say. */
    val notifications: List<String> = emptyList(),
    /** Null when this server doesn't offer ID checks. */
    val idCheck: IdCheckOffer? = null,
)

/** Who does the ID check, and what someone agrees to before one. Both come from the server, so another company can take over without a new app. */
@Serializable
data class IdCheckOffer(
    val by: String, val about: String,
    /** The card someone needs. An older server doesn't say. */
    val card: String = "",
    /** False while this month's checks are used up: then nobody is led to one. */
    val left: Boolean = true,
)

/** "none", "failed", "mismatch" (with what they gave), "checked", or "open" with the [url] of its page. */
@Serializable
data class IdCheck(
    val state: String,
    val url: String? = null,
    /** With "open": the full name given for it. */
    val fullName: String? = null,
    /** With "mismatch": which of name, birth_date and sex. */
    val wrong: List<String> = emptyList(),
)

@Serializable
data class Interest(
    val profile: Profile, val status: String, val sentAt: String,
    /** What was asked along with it, one of [org.vindhu.app.ui.ContactWords.questions]. */
    val question: String? = null,
)

@Serializable
data class Match(
    val id: String,
    val profile: Profile,
    val matrixUserId: String,
    val roomId: String? = null,
    val matchedAt: String,
    val nameSharedByMe: Boolean = false,
    val nameSharedByThem: Boolean = false,
    /** What one of us asked with the interest that became this match. */
    val myQuestion: String? = null,
    val theirQuestion: String? = null,
)

@Serializable
data class InterestResult(val status: String, val matchId: String? = null)

@Serializable
data class MatrixCredentials(val homeserverUrl: String, val userId: String, val username: String, val password: String)

/** The oldest age the API filters on: sending it means no upper limit. */
const val NO_MAX_AGE = 100

data class DiscoverFilter(
    val minAge: Int = 18,
    /** No upper limit unless one is chosen. */
    val maxAge: Int = NO_MAX_AGE,
    val atoll: String? = null,
    /** Any of these; empty means everyone. */
    val maritalStatus: Set<String> = emptySet(),
    val lookingFor: Set<String> = emptySet(),
)

/** One page of Discover. [nextCursor] is opaque (passed back as is); null when there's nothing more. */
@Serializable
data class DiscoverPage(val profiles: List<Profile>, val nextCursor: String? = null)

enum class InterestBox { Received, Sent }

/** Someone I've blocked, as they were shown at the time. */
@Serializable
data class BlockedPerson(val id: String, val displayName: String, val art: Int? = null, val artHue: Int? = null)

enum class ReportReason(val wire: String, val label: String) {
    FakeProfile("fake_profile", "Fake profile"),
    HidesMarriage("hides_marriage", "Married but says they're single"),
    Harassment("harassment", "Harassment"),
    Inappropriate("inappropriate", "Inappropriate content"),
    Scam("scam", "Scam or money request"),
    Underage("underage", "Under 18"),
    Other("other", "Something else"),
}

data class ChatMessage(
    val id: String,
    val body: String,
    val isOwn: Boolean,
    val timestamp: Long,
    /** Still sending (a local echo the server hasn't confirmed yet). */
    val pending: Boolean = false,
    /** Sending failed (e.g. no connection); it can be retried. */
    val failed: Boolean = false,
    /** The key for this message hasn't arrived on this device (yet). */
    val undecryptable: Boolean = false,
    /** Not sent: the other person's security key changed and must be accepted first. */
    val identityChanged: Boolean = false,
    /** Set for a photo message (then [body] is just "Photo"). */
    val photo: ChatPhoto? = null,
    /**
     * Encrypted, but the app couldn't confirm it came from the sender's own phone (a device they
     * never set up, or one that changed). Also set on my own messages: another device wrote as me. Shown with a warning; see docs/THREAT_MODEL.md.
     */
    val unconfirmedSender: Boolean = false,
    /** Read with a key from the chat backup, which can't prove who sent the message. */
    val fromBackup: Boolean = false,
    /** Taken back by whoever sent it: nothing of it is left but who and when. */
    val removed: Boolean = false,
    /** I'm taking it back, and the server hasn't confirmed yet. */
    val removing: Boolean = false,
    /** Its text or photo was replaced after it was sent. Vindhu never does that; a modified app can. */
    val edited: Boolean = false,
    /** What the chat server calls it, once it's there: a reply names the message it answers with it. */
    val eventId: String? = null,
    /** The [mark] of the message this one answers. What that says is only ever read from the chat itself. */
    val replyTo: String? = null,
)

/** Whether [ChatMessage.photo] waits for a tap: also one of mine, if it could be the server's or another device's. */
val ChatMessage.coversPhoto: Boolean get() = !isOwn || unconfirmedSender || fromBackup

/** The message a reply answers; null when this chat doesn't have it (not loaded yet, left out, or changed since). */
data class Answered(val message: ChatMessage?)

/**
 * Names a message in a reply to it: what the server calls it, and a hash of who wrote it and what it says. The
 * server picks the names, so without the hash it could put a reply above another message than the one it answers.
 */
fun ChatMessage.mark(): String? = markFor(byReplier = isOwn)

private fun ChatMessage.markFor(byReplier: Boolean): String? {
    val who = if (byReplier) "own" else "theirs"
    // A photo says nothing itself: which one it is, is the hash of its encrypted file, from inside the message.
    val said = if (photo == null) "$who\n$body" else "$who photo\n${photo.fileHash}"
    val hash = MessageDigest.getInstance("SHA-256").digest(said.toByteArray())
    return eventId?.let { id -> id + "/" + hash.take(16).joinToString("") { "%02x".format(it) } }
}

private val ChatPhoto.fileHash: String
    get() = runCatching {
        Json.parseToJsonElement(source).jsonObject["file"]!!.jsonObject["hashes"]!!.jsonObject["sha256"]!!.jsonPrimitive.content
    }.getOrDefault(source)

/** The [ChatMessage.eventId] in a [mark]. */
fun markedEvent(mark: String?): String? = mark?.substringBeforeLast('/')

/** Looks up what this answers among [shown], the messages that passed the chat's own checks. */
fun ChatMessage.answers(shown: List<ChatMessage>): Answered {
    val id = markedEvent(replyTo)
    val found = shown.firstOrNull { it.eventId == id && !it.undecryptable }
    return Answered(found?.takeIf { it.removed || it.markFor(byReplier = it.isOwn == isOwn) == replyTo })
}

/** Whether what [mark] names was changed, taken back or swapped for another message since it was picked. */
fun List<ChatMessage>.changedSince(mark: String?): Boolean =
    mark != null && any { it.eventId == markedEvent(mark) && (!it.canBeAnswered || it.mark() != mark) }

/**
 * A [mark] as it travels: in the formatted part of the message, which is encrypted with the text and which the apps
 * never show. The usual place for it (m.relates_to) lies outside the encryption: the server could read it, and make
 * any message look like a reply.
 */
fun markToHtml(mark: String) = "<a href=\"https://matrix.to/#/$mark\"></a>"

fun markFromHtml(html: String?): String? = html?.let { MARK.matchEntire(it.trim())?.groupValues?.get(1) }

private val MARK = Regex("<a href=\"https://matrix\\.to/#/([^\"<>\\s]{1,255}/[0-9a-f]{32})\"></a>")

/** Sent, readable and still there. */
val ChatMessage.canBeAnswered get() = eventId != null && !pending && !failed && !identityChanged && !undecryptable && !removed && !removing

/**
 * A photo in a chat. [source] and [thumbnail] are opaque keys the chat service turns back into
 * the (encrypted) files; the apps never show a photo before it's decrypted on the phone.
 */
data class ChatPhoto(val source: String, val thumbnail: String?, val width: Int, val height: Int)

/** A photo ready to send: already resized and re-encoded, so no location or camera data is left in it. */
class PreparedPhoto(val jpeg: ByteArray, val width: Int, val height: Int, val thumb: ByteArray, val thumbWidth: Int, val thumbHeight: Int)

fun Profile.maritalLabel(): String = when (maritalStatus) {
    "never_married" -> "Never married"
    "divorced" -> "Divorced"
    "widowed" -> "Widowed"
    "married" -> "Married"
    else -> maritalStatus
}

fun Profile.lookingForLabel(): String = lookingForLabel(lookingFor)

fun lookingForLabel(value: String): String = when (value) {
    "marriage" -> "Marriage"
    "second_wife" -> "Second wife"
    "third_wife" -> "Third wife"
    "fourth_wife" -> "Fourth wife"
    "not_sure" -> "Not sure yet"
    "friendship" -> "Friendship"
    else -> value
}

/** "K. Malé", or "" when no place was given. */
fun Profile.place(): String = org.vindhu.app.ui.islandAddress(atoll, island).trim()


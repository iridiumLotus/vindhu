package org.vindhu.app.ui

import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.Composable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ChildCare
import androidx.compose.material.icons.outlined.DirectionsBoat
import androidx.compose.material.icons.outlined.FamilyRestroom
import androidx.compose.material.icons.outlined.FitnessCenter
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Mood
import androidx.compose.material.icons.outlined.SmokeFree
import androidx.compose.material.icons.outlined.WbTwilight
import androidx.compose.ui.graphics.vector.ImageVector
import org.vindhu.app.data.Profile

/** Dhivehi labels shown next to the English ones. */
object Dv {
    const val APP = "ވިންދު"
    const val MARRIAGE = "ކައިވެނި"
    const val NAME = "ނަން"
    const val GENDER = "ޖިންސު"
    const val BIRTH_DATE = "އުފަން ތާރީޚު"
    const val ATOLL = "އަތޮޅު"
    const val ISLAND = "ރަށް"
    const val JOB = "ވަޒީފާ"
    const val EDUCATION = "ތަޢުލީމު"
    const val HEIGHT = "އިސްކޮޅު"
    const val STATUS = "ހާލަތު"
    const val ABOUT = "ތަޢާރަފު"
    const val LOOKING_FOR = "ހޯދަނީ"
    const val ART = "ކާޑު"
    const val COLOUR = "ކުލަ"
}

/** Administrative atolls plus Malé City, in the order people expect them. */
val Atolls = listOf(
    "Kaafu", "Haa Alifu", "Haa Dhaalu", "Shaviyani", "Noonu", "Raa", "Baa", "Lhaviyani",
    "Alifu Alifu", "Alifu Dhaalu", "Vaavu", "Meemu", "Faafu", "Dhaalu", "Thaa", "Laamu",
    "Gaafu Alifu", "Gaafu Dhaalu", "Gnaviyani", "Seenu",
)

/** Standard atoll codes, as written in addresses ("Gn. Fuvahmulah"). */
val AtollCodes = mapOf(
    "Haa Alifu" to "HA", "Haa Dhaalu" to "HDh", "Shaviyani" to "Sh", "Noonu" to "N", "Raa" to "R",
    "Baa" to "B", "Lhaviyani" to "Lh", "Kaafu" to "K", "Alifu Alifu" to "AA", "Alifu Dhaalu" to "ADh",
    "Vaavu" to "V", "Meemu" to "M", "Faafu" to "F", "Dhaalu" to "Dh", "Thaa" to "Th", "Laamu" to "L",
    "Gaafu Alifu" to "GA", "Gaafu Dhaalu" to "GDh", "Gnaviyani" to "Gn", "Seenu" to "S",
)

fun islandAddress(atoll: String, island: String): String = when {
    island.isBlank() -> atoll
    else -> AtollCodes[atoll]?.let { "$it. $island" } ?: island
}

/**
 * Offers the "Married" status and, to men, second/third/fourth wife, so nobody has to hide a
 * marriage to use the app. Turn it off where that isn't wanted.
 */
const val SHOW_MULTIPLE_WIVES_OPTIONS = true

val MaritalOptions = listOf(
    "never_married" to "Never married",
    "divorced" to "Divorced",
    "widowed" to "Widowed",
) + if (SHOW_MULTIPLE_WIVES_OPTIONS) listOf("married" to "Married") else emptyList()

/** Wife options only make sense for men, and a married woman can only look for friends; the API enforces the same rules. */
fun lookingForOptions(gender: String, maritalStatus: String = ""): List<Pair<String, String>> {
    if (gender == "female" && maritalStatus == "married") return listOf("friendship" to "Friendship")
    val wives = if (SHOW_MULTIPLE_WIVES_OPTIONS && gender == "male") {
        listOf("second_wife" to "Second wife", "third_wife" to "Third wife", "fourth_wife" to "Fourth wife")
    } else {
        emptyList()
    }
    return listOf("marriage" to "Marriage") + wives + listOf("not_sure" to "Not sure yet", "friendship" to "Friendship")
}

/** Men who are married, and men looking for another wife: a woman can leave each out of Discover with one switch. */
val MarriedAnswers = setOf("married")
val AnotherWifeAnswers = setOf("second_wife", "third_wife", "fourth_wife")

/** Whether a filter leaves everyone with these answers out. An empty filter shows everyone. */
fun leavesOut(answers: Set<String>, chosen: Set<String>) = chosen.isNotEmpty() && chosen.none { it in answers }

/** The filter after switching that on or off; [offered] are all the answers it can have. */
fun leaveOut(answers: Set<String>, chosen: Set<String>, offered: Set<String>, on: Boolean): Set<String> =
    if (on) {
        (chosen.ifEmpty { offered } - answers).ifEmpty { offered - answers }
    } else {
        (chosen + answers).let { if (it.containsAll(offered)) emptySet() else it }
    }

/** Said under "Looking for" when it's friendship; null when there's nothing to say. */
fun friendshipNote(gender: String, maritalStatus: String, lookingFor: String): String? = when {
    lookingFor != "friendship" || gender.isEmpty() -> null
    gender == "male" -> "You'll see other men looking for friends, and they'll see you. People state their own gender, so look for the Verified badge."
    maritalStatus == "married" -> "Married women can make friends here. You'll see other women looking for friends, and they'll see you. People state their own gender, so look for the Verified badge."
    else -> "You'll see other women looking for friends, and they'll see you. People state their own gender, so look for the Verified badge."
}

/** The same for someone who chose it when it still meant the opposite gender, and hasn't said yet what they want now. */
const val OLD_FRIENDSHIP_NOTE = "Friendship is now with your own gender. Tap it again to go ahead, or choose something else. Until then, nothing changes for you."

/**
 * What asking someone, and being answered, is called. Two people of the same gender only ever meet
 * to be friends, so for them it isn't an interest and a match.
 */
class ContactWords(val friends: Boolean) {
    private fun say(marriage: String, friends: String) = if (this.friends) friends else marriage

    val tab get() = say("Interests", "Hellos")
    /** The button on someone's profile. */
    val ask get() = say("I'm interested", "Say hello")
    val sent get() = say("Interest sent. If they feel the same, it's a match", "Hello sent. If they say hello back, you can chat")
    /** On the profile of someone already asked. */
    val sentLine get() = say("Interest sent", "Hello sent")
    val matched get() = say("It's a match. Say salaam in Chats", "You're connected. Say salaam in Chats")
    val matchedLine get() = say("You're matched. Say salaam in Chats", "You're connected. Say salaam in Chats")
    val tooMany get() = say("You've sent a lot of interests today. You can send more tomorrow.", "You've said hello to a lot of people today. You can say hello to more people tomorrow.")
    val withdraw get() = say("Withdraw interest", "Take back hello")
    val withdrawn get() = say("Interest withdrawn.", "Hello taken back.")
    val gone get() = say("This interest is no longer waiting.", "This hello is no longer waiting.")
    val answerHint get() = say("Accept an interest to start chatting", "Say hello back to start chatting")
    val noneReceived get() = say("No new interests", "No new hellos")
    val aboutReceived get() = say("When someone sends you an interest, it shows up here.", "When someone says hello to you, it shows up here.")
    val aboutSent get() = say("Interests you send wait here until they're answered. Not everyone says yes.", "Your hellos wait here until they're answered. Not everyone says hello back.")
    val accept get() = say("Accept", "Say hello back")
    /** What happens after accepting. */
    val accepted get() = say("You'll be matched and can chat.", "You'll be connected and can chat.")
    val noChats get() = say("No matches yet", "No chats yet")
    val aboutChats get() = say("When an interest is accepted, you can chat here for free.", "When a hello is answered, you can chat here for free.")
    val newChat get() = say("New match · say salaam", "Connected · say salaam")
    val safety get() = say("Never send money to a match.", "Never send money to someone you only know from Vindhu.")
    val notAccepted get() = say("Couldn't accept. Check your connection and try again.", "Couldn't say hello. Check your connection and try again.")
    val notWithdrawn get() = say("Couldn't withdraw. Check your connection and try again.", "Couldn't take that back. Check your connection and try again.")
    val shownTo get() = say("Shown to people you might match with.", "Shown to people you might meet.")
    val idNote get() = say("Their name, age and sex match their ID card. That doesn't show they're single or honest.", "Their name, age and sex are the ones on their ID card. That doesn't show they're honest.")
    val leave get() = say("Unmatch", "Disconnect")
    val leaveFailed get() = say("Couldn't unmatch. Try again.", "Couldn't disconnect. Try again.")
    val onBreak get() = say("You're hidden from Discover. Only your matches, and people you've sent an interest to or got one from, still see you.", "You're hidden from Discover. Only people you can chat with, and people you've said hello to or got a hello from, still see you.")
    val takeBreak get() = say("Hides you from Discover until you come back. Your matches and chats stay.", "Hides you from Discover until you come back. Your chats stay.")
    val verifiedOnly get() = say("You and people without the badge can't find each other. Your matches, and interests still waiting for an answer, stay.", "You and people without the badge can't find each other. Your chats, and hellos still waiting for an answer, stay.")

    /** What can be asked along with it: ready-made ones only. Keep in step with the API's list. */
    val questions get() = if (friends) FriendQuestions else MarriageQuestions
    val askHint get() = say("It's sent with your interest. They can answer in the chat if you match.", "It's sent with your hello. They can answer in the chat if they say hello back.")
    val send get() = say("Send interest", "Send hello")

    fun acceptTitle(name: String) = say("Accept ${name}'s interest?", "Say hello back to $name?")
    fun acceptLabel(name: String) = say("Accept $name", "Say hello back to $name")
    fun leaveTitle(name: String) = say("Unmatch $name?", "Disconnect from $name?")
    fun over(name: String) = say("$name is no longer your match", "You and $name are no longer connected")

    /** Shown instead of [ask] to someone already asked or matched. */
    fun line(contact: String?): String? = when (contact) {
        "matched" -> matchedLine
        "sent" -> sentLine
        else -> null
    }
}

private val MarriageQuestions = listOf(
    "happy_home" to "What does a happy home mean to you?",
    "where_live" to "Where would you like to live after marriage?",
    "free_day" to "What do you enjoy on a free day?",
    "families" to "How should our families be involved?",
    "disagreement" to "How do you handle a disagreement?",
    "partner" to "What are you looking for in a partner?",
)

private val FriendQuestions = listOf(
    "free_day" to "What do you enjoy on a free day?",
    "reading_watching" to "What are you reading or watching now?",
    "island" to "Which island do you love most?",
    "talk_for_hours" to "What could you talk about for hours?",
)

/** The words of a question someone sent. Null for one this version doesn't know: then it isn't shown. */
fun questionText(id: String?): String? = (MarriageQuestions + FriendQuestions).firstOrNull { it.first == id }?.second

const val MAX_ANSWERS = 3
const val ANSWER_LENGTH = 150

/** What the short answers on a profile are to. Keep in step with the API's list. */
val AnswerPrompts = listOf(
    "matters_most" to "What matters most to me in a marriage",
    "free_day" to "On a free day you'll find me",
    "family_says" to "My family would say I'm",
    "home_feels_right" to "A home feels right when",
    "grateful_for" to "I'm grateful for",
    "love_to_learn" to "I'd love to learn",
)

/** The ones to choose from. The one about marriage isn't for people looking for friends. */
fun answerPrompts(friends: Boolean) = if (friends) AnswerPrompts.filter { it.first != "matters_most" } else AnswerPrompts

/** The gender of the person using the app. Empty outside the tabs. */
val LocalMyGender = staticCompositionLocalOf { "" }

/** The words between the person using the app and [other]. */
@Composable
fun contactWords(other: Profile) = ContactWords(friends = other.gender == LocalMyGender.current)

/** What to ask before saving when status and "looking for" don't fit together; null when they do. */
fun statusMismatch(gender: String, maritalStatus: String, lookingFor: String): String? = when {
    !SHOW_MULTIPLE_WIVES_OPTIONS -> null
    maritalStatus == "married" && lookingFor == "marriage" ->
        "You said you're married. If you're looking for a second, third or fourth wife, choose that under Looking for, so people know before they match with you."
    maritalStatus != "married" && lookingFor in setOf("second_wife", "third_wife", "fourth_wife") ->
        "You're looking for another wife, but your status isn't Married. If you're married, choose that, so people know before they match with you."
    else -> null
}

/** One answer: [choice] on the edit form, [phrase] on someone's profile. */
class DetailOption(val value: String, val choice: String, val phrase: String)

class DetailField(val key: String, val label: String, val icon: ImageVector, val options: List<DetailOption>)

/**
 * Optional "more about you" questions, asked after sign-up. Keep keys and values in step with the
 * API (backend/src/app.ts DETAILS) and iOS. Nothing that clashes with local norms or the faith.
 */
val DetailFields = listOf(
    DetailField("smoking", "Smoking", Icons.Outlined.SmokeFree, listOf(
        DetailOption("no", "No", "Doesn't smoke"),
        DetailOption("sometimes", "Sometimes", "Smokes sometimes"),
        DetailOption("yes", "Yes", "Smokes"),
    )),
    DetailField("children", "Children", Icons.Outlined.ChildCare, listOf(
        DetailOption("none", "None", "No children"),
        DetailOption("have", "Have children", "Has children"),
    )),
    DetailField("wantsChildren", "Want children", Icons.Outlined.FamilyRestroom, listOf(
        DetailOption("yes", "Yes", "Wants children"),
        DetailOption("not_sure", "Not sure", "Not sure about children"),
        DetailOption("no", "No", "Doesn't want children"),
    )),
    DetailField("moveIsland", "Move islands after marriage", Icons.Outlined.DirectionsBoat, listOf(
        DetailOption("yes", "Happy to", "Happy to move islands"),
        DetailOption("maybe", "Maybe", "Open to moving islands"),
        DetailOption("no", "Rather not", "Would rather not move islands"),
    )),
    DetailField("livesWith", "Lives with", Icons.Outlined.Home, listOf(
        DetailOption("family", "Family", "Lives with family"),
        DetailOption("alone", "Alone", "Lives alone"),
        DetailOption("others", "Housemates", "Lives with housemates"),
    )),
    DetailField("exercise", "Exercise", Icons.Outlined.FitnessCenter, listOf(
        DetailOption("often", "Often", "Exercises often"),
        DetailOption("sometimes", "Sometimes", "Exercises sometimes"),
        DetailOption("rarely", "Rarely", "Rarely exercises"),
    )),
    DetailField("schedule", "Early bird or night owl", Icons.Outlined.WbTwilight, listOf(
        DetailOption("early", "Early bird", "Early bird"),
        DetailOption("night", "Night owl", "Night owl"),
    )),
    DetailField("personality", "Personality", Icons.Outlined.Mood, listOf(
        DetailOption("introvert", "Introvert", "Introvert"),
        DetailOption("between", "In between", "Between introvert and extrovert"),
        DetailOption("extrovert", "Extrovert", "Extrovert"),
    )),
)

/** The answered ones, as icon and phrase, in [DetailFields] order. */
fun Profile.detailFacts(): List<Pair<ImageVector, String>> = DetailFields.mapNotNull { f ->
    f.options.firstOrNull { it.value == details[f.key] }?.let { f.icon to it.phrase }
}

const val MAX_INTERESTS = 5

/** Interests to pick from (no free text, so nothing to moderate). Keep in step with the API and iOS. */
val InterestOptions = listOf(
    "fishing" to "Fishing", "diving" to "Diving", "snorkelling" to "Snorkelling", "surfing" to "Surfing",
    "swimming" to "Swimming", "football" to "Football", "volleyball" to "Volleyball", "badminton" to "Badminton",
    "gym" to "Gym", "running" to "Running", "cycling" to "Cycling", "reading" to "Reading", "writing" to "Writing",
    "cooking" to "Cooking", "baking" to "Baking", "travel" to "Travel", "photography" to "Photography", "art" to "Art",
    "music" to "Music", "bodu_beru" to "Bodu beru", "gaming" to "Gaming", "films" to "Films", "gardening" to "Gardening",
    "volunteering" to "Volunteering", "tech" to "Tech", "business" to "Business", "fashion" to "Fashion", "coffee" to "Coffee",
)

fun interestLabel(key: String) = InterestOptions.firstOrNull { it.first == key }?.second

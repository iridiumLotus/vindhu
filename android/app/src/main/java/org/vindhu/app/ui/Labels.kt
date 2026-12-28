package org.vindhu.app.ui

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

/** Said under "Looking for" when it's friendship; null when there's nothing to say. */
fun friendshipNote(gender: String, maritalStatus: String, lookingFor: String): String? = when {
    lookingFor != "friendship" || gender.isEmpty() -> null
    gender == "male" -> "You'll see other men looking for friends, and only they will see you."
    maritalStatus == "married" -> "Married women can make friends here. You'll see other women looking for friends, and only they will see you."
    else -> "You'll see other women looking for friends, and only they will see you."
}

/** The same for someone who chose it when it still meant the opposite gender, and hasn't said yet what they want now. */
const val OLD_FRIENDSHIP_NOTE = "Friendship is now with your own gender. Tap it again to go ahead, or choose something else. Until then, nothing changes for you."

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

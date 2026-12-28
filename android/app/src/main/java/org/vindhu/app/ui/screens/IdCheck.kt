package org.vindhu.app.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.outlined.Badge
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.vindhu.app.data.ApiException
import org.vindhu.app.data.IdCheck
import org.vindhu.app.data.IdCheckOffer
import org.vindhu.app.data.userMessage
import org.vindhu.app.ui.LocalContainer
import org.vindhu.app.ui.openOnTop
import org.vindhu.app.ui.components.CenteredMessage
import org.vindhu.app.ui.components.ErrorRetry
import org.vindhu.app.ui.components.Loading
import org.vindhu.app.ui.glass.ActionButton
import org.vindhu.app.ui.glass.GlassIconButton
import org.vindhu.app.ui.glass.Panel
import org.vindhu.app.ui.glass.TextInput
import org.vindhu.app.ui.theme.LocalPalette

/**
 * The optional "Verified" badge: what it means, what happens with someone's ID, and starting a check.
 * The check itself is a page of the company that does it, opened on top of the app. The result only ever
 * comes from Vindhu's server.
 */
@Composable
fun IdCheckScreen(
    offer: IdCheckOffer?, name: String, checked: Boolean, onChecked: suspend () -> Unit, onBack: () -> Unit,
    /** Asks whether any checks are left. */
    refresh: suspend () -> Unit = {},
) {
    val palette = LocalPalette.current
    val repo = LocalContainer.current.repository
    val uri = LocalUriHandler.current
    val context = LocalContext.current
    val scroll = rememberScrollState()
    val scope = rememberCoroutineScope()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var check by remember { mutableStateOf<IdCheck?>(null) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var retries by remember { mutableStateOf(0) }
    var starting by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var fullName by rememberSaveable { mutableStateOf("") }
    var filledIn by rememberSaveable { mutableStateOf(false) }
    val open = check?.state == "open"
    // One that's open already can still be finished.
    val noneLeft = offer?.left == false && !open
    LaunchedEffect(Unit) { refresh() }

    // How the check went is said at the top, and the button that started it is at the bottom.
    LaunchedEffect(check?.state) { if (idCheckNews(check) != null) scroll.animateScrollTo(0) }

    // Asked each time the app is back in front, and while a check is open: often at first, when the result is about to come.
    LaunchedEffect(open, retries) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            var asked = 0
            while (true) {
                try {
                    val now = repo.idCheck()
                    if (now.state == "checked" && !checked) onChecked()
                    // Closed halfway, or it ran out. Without a word it would look as if nothing had happened.
                    check = if (now.state == "none" && (check?.state == "open" || check?.state == "unfinished")) IdCheck("unfinished") else now
                    // Once, or it would come back while they're clearing it to write another.
                    if (!filledIn && fullName.isBlank()) fullName = now.fullName.orEmpty()
                    filledIn = true
                    loadError = null
                    if (now.state != "open") break
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    // With something on screen already, it's just asked again.
                    if (check == null) {
                        loadError = e.userMessage("Couldn't load this. Try again.")
                        break
                    }
                }
                delay(if (asked++ < 12) 5_000 else 60_000)
            }
        }
    }

    fun start() {
        if (starting) return
        starting = true
        error = null
        scope.launch {
            try {
                val now = repo.startIdCheck(fullName.trim())
                if (now.state == "checked") onChecked()
                check = now
                now.url?.takeIf { it.startsWith("https://") }?.let(context::openOnTop)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = e.idCheckMessage()
            } finally {
                starting = false
            }
        }
    }

    Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().imePadding()) {
        Row(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            GlassIconButton(Icons.AutoMirrored.Rounded.ArrowBack, "Back", onBack)
            Spacer(Modifier.width(12.dp))
            Text("ID check", style = MaterialTheme.typography.headlineMedium, color = palette.text)
        }
        val failed = loadError
        when {
            checked || check?.state == "checked" -> Column(Modifier.padding(horizontal = 16.dp, vertical = 10.dp)) {
                Points("You have the badge", listOf(
                    "People see \"Verified\" on your profile.",
                    "Under Me you can choose to see, and be seen by, only people who have it too.",
                ))
                Spacer(Modifier.height(20.dp))
                ActionButton("Done", onBack, Modifier.fillMaxWidth(), prominent = true)
            }
            failed != null -> ErrorRetry(failed, onRetry = { loadError = null; retries++ })
            offer == null -> CenteredMessage("Not offered right now", "ID checks aren't offered right now.")
            check == null -> Loading()
            else -> Column(Modifier.verticalScroll(scroll).padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                listOfNotNull(idCheckNews(check), NoneLeft.takeIf { noneLeft }).forEach { (title, text) ->
                    Panel(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }, shape = RoundedCornerShape(20.dp)) {
                        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text(title, style = MaterialTheme.typography.titleMedium, color = palette.text)
                            Text(text, style = MaterialTheme.typography.bodyMedium, color = palette.textMuted)
                        }
                    }
                }
                Points("The \"Verified\" badge", listOf(
                    "It shows that your ID card belongs to you, and that the name, birth date and sex on your profile are on it.",
                    "It doesn't show that someone is single or honest. Nothing else on your profile is checked.",
                    "It's your choice. Without it, only people who chose to see verified people can't find you.",
                    "Others only see the badge, not your full name. If you hide your name, it stays hidden.",
                ))
                Points("What happens with your ID", listOf(
                    offer.about,
                    "We keep that you were checked and when, your full name as you type it below, and a scrambled code made from your ID number, so one card can't be used for several accounts. If someone blocked or reported you, the code stays with that when you delete your account.",
                    "Your full name, birth date and sex can't be changed afterwards. The name others see can be any part of your full name. If the card says you're under 18, your account is closed.",
                ))
                TextButton({ uri.openUri("https://vindhu.date/privacy") }) { Text("Privacy policy") }
                if (!noneLeft) Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Your full name, as it is on your card", style = MaterialTheme.typography.titleMedium, color = palette.text, modifier = Modifier.padding(horizontal = 6.dp))
                    TextInput(fullName, { fullName = englishLetters(it).take(100) }, "Full name",
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, autoCorrectEnabled = false), label = "Your full name, as it is on your card")
                    Text(
                        "Only you see it. Your name for others, \"$name\", has to be part of it. You can change that one under Me, Edit profile.",
                        style = MaterialTheme.typography.bodySmall, color = palette.textMuted, modifier = Modifier.padding(horizontal = 6.dp),
                    )
                }
                error?.let { Text(it, color = palette.danger, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = 6.dp).semantics { liveRegion = LiveRegionMode.Polite }) }
                if (!noneLeft) ActionButton(
                    when { starting -> "Opening…"; open -> "Continue the check"; else -> "I agree, start the check" },
                    ::start, Modifier.fillMaxWidth(), prominent = true, enabled = !starting && fullName.isNotBlank(),
                )
                if (!noneLeft) Text(
                    "Opens a page of ${offer.by} here in the app. Have your card ready.",
                    style = MaterialTheme.typography.bodySmall, color = palette.textMuted, modifier = Modifier.padding(horizontal = 6.dp),
                )
                Spacer(Modifier.height(20.dp))
            }
        }
    }
}

@Composable
private fun Points(title: String, points: List<String>) {
    val palette = LocalPalette.current
    Panel(Modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp)) {
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Badge, contentDescription = null, tint = palette.textMuted, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(10.dp))
                Text(title, style = MaterialTheme.typography.titleMedium, color = palette.text)
            }
            points.forEach { Text("•  $it", style = MaterialTheme.typography.bodyMedium, color = palette.textMuted) }
        }
    }
}

/** Said at the top, before someone types their name for nothing. */
private val NoneLeft = "No ID checks right now" to "Only a few can be done each month. Try again later."

/** What to say about how the last check stands, as a title and a line; null when there's nothing to say. */
internal fun idCheckNews(check: IdCheck?): Pair<String, String>? = when (check?.state) {
    "open" -> "Your check is open" to "Finish it on the page that opens, then close it. The result shows here and can take a few minutes."
    "failed" -> "The check didn't work" to "Try again in good light, with the whole card in the picture and nothing covering your face. It has to be your own card, and one card can only be used for one account."
    "mismatch" -> "Your card doesn't match" to idCheckMismatch(check.wrong)
    "unfinished" -> "The check wasn't finished" to "There's no result, and nothing on your profile has changed. You can start again."
    else -> null
}

/** Which details differ and what to do about each. A server that doesn't say which gets the general text. */
private fun idCheckMismatch(wrong: List<String>): String {
    val named = wrong.mapNotNull { mapOf("name" to "full name", "birth_date" to "birth date", "sex" to "sex")[it] }
    val which = when (named.size) {
        0 -> "The full name, birth date or sex on your card isn't the one you gave."
        1 -> "The ${named[0]} on your card isn't the one you gave."
        else -> "The ${named.dropLast(1).joinToString()} and ${named.last()} on your card aren't the ones you gave."
    }
    return listOfNotNull(
        which,
        if (named.isEmpty() || "full name" in named) "Write your full name below exactly as it is on the card." else null,
        if (named.isEmpty() || "birth date" in named) "Correct your birth date under Me, Edit profile." else null,
        if (named.isEmpty() || "sex" in named) "If the sex on your profile is wrong, write to feedback@vindhu.date." else null,
    ).joinToString(" ")
}

/** The server says why a check can't start; the general texts for these codes are about sign-in codes. */
internal fun Throwable.idCheckMessage(): String = when ((this as? ApiException)?.code) {
    "too_many_tries" -> "You've had all your checks for now. You can try again in about a month."
    "none_left" -> "All ID checks for this month are used up. Try again next month."
    "try_later" -> "ID checks aren't working right now. Try again later."
    "not_offered" -> "ID checks aren't offered right now."
    "full_name_invalid" -> "Write your full name in English letters, as it is on your card. No numbers or emoji."
    "name_not_in_full_name" -> "The name others see has to be part of your full name. Check your full name, or change the other one first under Me, Edit profile."
    else -> userMessage("Couldn't start the check. Try again.")
}

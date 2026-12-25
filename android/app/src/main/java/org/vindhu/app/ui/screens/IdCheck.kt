package org.vindhu.app.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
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
import org.vindhu.app.ui.components.CenteredMessage
import org.vindhu.app.ui.components.ErrorRetry
import org.vindhu.app.ui.components.Loading
import org.vindhu.app.ui.glass.ActionButton
import org.vindhu.app.ui.glass.GlassIconButton
import org.vindhu.app.ui.glass.Panel
import org.vindhu.app.ui.theme.LocalPalette

/**
 * The optional "Verified" badge: what it means, what happens with someone's ID, and starting a check.
 * The check itself is a page of the company that does it, opened in the browser. The result only ever
 * comes from Vindhu's server.
 */
@Composable
fun IdCheckScreen(offer: IdCheckOffer?, name: String, checked: Boolean, onChecked: suspend () -> Unit, onBack: () -> Unit) {
    val palette = LocalPalette.current
    val repo = LocalContainer.current.repository
    val uri = LocalUriHandler.current
    val scope = rememberCoroutineScope()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var check by remember { mutableStateOf<IdCheck?>(null) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var retries by remember { mutableStateOf(0) }
    var starting by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val open = check?.state == "open"

    // Asked each time the app is back in front, and while a check is open: often at first, when the result is about to come.
    LaunchedEffect(open, retries) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            var asked = 0
            while (true) {
                try {
                    val now = repo.idCheck()
                    if (now.state == "checked" && !checked) onChecked()
                    check = now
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
                val now = repo.startIdCheck()
                if (now.state == "checked") onChecked()
                check = now
                now.url?.takeIf { it.startsWith("https://") }?.let(uri::openUri)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = e.idCheckMessage()
            } finally {
                starting = false
            }
        }
    }

    Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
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
            else -> Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                idCheckNews(check?.state)?.let { (title, text) ->
                    Panel(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }, shape = RoundedCornerShape(20.dp)) {
                        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text(title, style = MaterialTheme.typography.titleMedium, color = palette.text)
                            Text(text, style = MaterialTheme.typography.bodyMedium, color = palette.textMuted)
                        }
                    }
                }
                Points("The \"Verified\" badge", listOf(
                    "It shows that your ID card belongs to you, and that the name, birth date and sex on it are the ones on your profile.",
                    "It doesn't show that someone is single or honest. Nothing else on your profile is checked.",
                    "It's your choice. Without it, only people who chose to see verified people can't find you.",
                    "Others only see the badge. If you hide your name, it stays hidden.",
                ))
                Points("What happens with your ID", listOf(
                    offer.about,
                    "We keep that you were checked and when, and a scrambled code made from your ID number, so one card can't be used for several accounts. If someone blocked or reported you, the code stays with that when you delete your account.",
                    "Your name, birth date and sex can't be changed afterwards. If the card says you're under 18, your account is closed.",
                ))
                TextButton({ uri.openUri("https://vindhu.date/privacy") }) { Text("Privacy policy") }
                Text(
                    "Your name on Vindhu is \"$name\". Every part of it has to be on your card. A first name alone is fine. A nickname, a number or an emoji isn't. You can change it first under Edit profile.",
                    style = MaterialTheme.typography.bodyMedium, color = palette.text, modifier = Modifier.padding(horizontal = 6.dp),
                )
                error?.let { Text(it, color = palette.danger, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = 6.dp).semantics { liveRegion = LiveRegionMode.Polite }) }
                ActionButton(
                    when { starting -> "Opening…"; open -> "Continue the check"; else -> "I agree, start the check" },
                    ::start, Modifier.fillMaxWidth(), prominent = true, enabled = !starting,
                )
                Text(
                    "Opens a page of ${offer.by} in your browser. Have your card ready.",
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

/** What to say about how the last check stands, as a title and a line; null when there's nothing to say. */
internal fun idCheckNews(state: String?): Pair<String, String>? = when (state) {
    "open" -> "Your check is open" to "Finish it on the page in your browser, then come back here. The result can take a few minutes."
    "failed" -> "The check didn't work" to "Try again in good light, with the whole card in the picture and nothing covering your face. It has to be your own card, and one card can only be used for one account."
    "mismatch" -> "Your card and your profile don't match" to "The name, birth date or sex on the card isn't the one on your profile. Correct your name or birth date under Edit profile and try again. If the sex is wrong, write to feedback@vindhu.date."
    else -> null
}

/** The server says why a check can't start; the general texts for these codes are about sign-in codes. */
internal fun Throwable.idCheckMessage(): String = when ((this as? ApiException)?.code) {
    "too_many_tries" -> "You've had all your checks for now. You can try again in about a month."
    "none_left" -> "All ID checks for this month are used up. Try again next month."
    "try_later" -> "ID checks aren't working right now. Try again later."
    "not_offered" -> "ID checks aren't offered right now."
    else -> userMessage("Couldn't start the check. Try again.")
}

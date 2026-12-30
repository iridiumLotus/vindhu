package org.vindhu.app.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.vindhu.app.data.ApiException
import org.vindhu.app.data.isConnectionProblem
import org.vindhu.app.data.userMessage
import org.vindhu.app.ui.LocalContainer
import org.vindhu.app.ui.glass.ActionButton
import org.vindhu.app.ui.glass.GlassIconButton
import org.vindhu.app.ui.glass.TextInput
import org.vindhu.app.ui.theme.LocalPalette

/** The longest feedback the API keeps whole. */
private const val FEEDBACK_MAX = 2000

/** A note to the people who make Vindhu, with an address only if they'd like an answer. */
@Composable
fun FeedbackScreen(onBack: () -> Unit) {
    val palette = LocalPalette.current
    val repo = LocalContainer.current.repository
    val scope = rememberCoroutineScope()
    var message by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    var sent by rememberSaveable { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    fun send() {
        busy = true
        error = null
        scope.launch {
            runCatching { repo.sendFeedback(message.trim(), email.trim().ifEmpty { null }) }
                .onSuccess { sent = true }
                .onFailure { error = it.feedbackMessage() }
            busy = false
        }
    }

    Column(
        Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().imePadding()
            .verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
    ) {
        Row(Modifier.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            GlassIconButton(Icons.AutoMirrored.Rounded.ArrowBack, "Back", onBack)
            Spacer(Modifier.width(12.dp))
            Text("Send feedback", style = MaterialTheme.typography.headlineMedium, color = palette.text)
        }
        if (sent) {
            Text("Thank you", style = MaterialTheme.typography.titleMedium, color = palette.text, modifier = Modifier.padding(start = 6.dp, top = 16.dp, end = 6.dp))
            Text(
                if (email.isBlank()) "Your feedback was sent." else "Your feedback was sent. If we have an answer, we'll write to ${email.trim()}.",
                style = MaterialTheme.typography.bodyMedium, color = palette.textMuted, modifier = Modifier.padding(horizontal = 6.dp, vertical = 8.dp).semantics { liveRegion = LiveRegionMode.Polite },
            )
            Spacer(Modifier.height(12.dp))
            ActionButton("Done", onBack, Modifier.fillMaxWidth())
            return@Column
        }
        Text(
            "Something broken, missing or good? Tell us. To report a person, use Report on their profile or in the chat.",
            style = MaterialTheme.typography.bodyMedium, color = palette.textMuted, modifier = Modifier.padding(horizontal = 6.dp, vertical = 8.dp),
        )
        Label("Your feedback")
        TextInput(
            message, { message = it.upTo(FEEDBACK_MAX) }, "What happened, or what would you change?",
            singleLine = false, minLines = 5, maxLines = 12, label = "Your feedback",
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        )
        if (message.length > FEEDBACK_MAX - 200) {
            Text("${FEEDBACK_MAX - message.length} left", style = MaterialTheme.typography.labelMedium, color = palette.textMuted, modifier = Modifier.padding(start = 6.dp, top = 6.dp))
        }
        Label("Email (optional)")
        TextInput(
            email, { email = it.take(254) }, "Only if you'd like an answer", label = "Email, only if you'd like an answer",
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, autoCorrectEnabled = false),
        )
        Text(
            "We also get the app's version, your phone's model and system version, and which account it's from. Never your chats.",
            style = MaterialTheme.typography.bodySmall, color = palette.textMuted, modifier = Modifier.padding(horizontal = 6.dp, vertical = 12.dp),
        )
        error?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = palette.danger, modifier = Modifier.padding(start = 6.dp, end = 6.dp, bottom = 12.dp).semantics { liveRegion = LiveRegionMode.Polite }) }
        ActionButton(if (busy) "Sending…" else "Send", ::send, Modifier.fillMaxWidth(), prominent = true, enabled = !busy && message.isNotBlank())
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun Label(text: String) = Text(
    text, style = MaterialTheme.typography.labelLarge, color = LocalPalette.current.textMuted, modifier = Modifier.padding(start = 6.dp, top = 12.dp, bottom = 8.dp),
)

private fun Throwable.feedbackMessage(): String = when {
    this is ApiException && code == "email_invalid" -> "Check the email address, or leave it empty."
    this is ApiException && status == 429 -> "That's all the feedback we can take today. Try again tomorrow, or write to feedback@vindhu.date."
    isConnectionProblem -> userMessage()
    else -> userMessage("Couldn't send it. You can also write to feedback@vindhu.date.")
}

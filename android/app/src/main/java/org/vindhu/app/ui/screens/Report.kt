package org.vindhu.app.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.vindhu.app.data.ChatMessage
import org.vindhu.app.data.Profile
import org.vindhu.app.data.ReportReason
import org.vindhu.app.data.userMessage
import org.vindhu.app.ui.LocalContainer

/** Longest report description the API accepts. */
private const val REPORT_DETAILS_MAX = 2000

/**
 * Reports [profile], and blocks them too if ticked. With [messages] (from a chat), some of them can
 * be added. [onDone] gets whether they were blocked, and what to tell the user.
 */
@Composable
fun ReportDialog(profile: Profile, messages: List<ChatMessage>? = null, onDismiss: () -> Unit, onDone: (blocked: Boolean, message: String) -> Unit) {
    val repo = LocalContainer.current.repository
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    // Nothing is chosen for them: a report should say what they meant.
    var reason by rememberSaveable { mutableStateOf<ReportReason?>(null) }
    var details by rememberSaveable { mutableStateOf("") }
    var alsoBlock by rememberSaveable { mutableStateOf(false) }
    // Evidence is opt-in: nothing is ticked until the user picks it.
    var picked by remember { mutableStateOf(setOf<String>()) }
    val detailsRequired = reason == ReportReason.Other

    fun send(why: ReportReason) {
        busy = true
        error = null
        scope.launch {
            runCatching { repo.report(profile.id, why, details.trim(), messages.orEmpty().filter { it.id in picked }) }
                .onSuccess {
                    val blocked = alsoBlock && runCatching { repo.block(profile.id) }.isSuccess
                    onDone(
                        blocked,
                        if (alsoBlock && !blocked) "Your report was sent, but we couldn't block ${profile.displayName}. Try again."
                        else "Thanks. We'll review your report. You may not hear back from us.",
                    )
                }
                .onFailure { error = it.userMessage("Couldn't send your report. Check your connection and try again.") }
            busy = false
        }
    }

    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        // It can list decrypted messages: no screenshots, like the chat itself.
        properties = SecureDialog,
        title = { Text("Report ${profile.displayName}") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Column(Modifier.selectableGroup()) {
                    ReportReason.entries.forEach { r ->
                        Row(
                            Modifier.fillMaxWidth().heightIn(min = 48.dp).selectable(r == reason, role = Role.RadioButton) { reason = r },
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            RadioButton(r == reason, onClick = null, modifier = Modifier.padding(end = 12.dp))
                            Text(r.label)
                        }
                    }
                }
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(
                    value = details,
                    onValueChange = { details = it.take(REPORT_DETAILS_MAX) },
                    label = { Text(if (detailsRequired) "What happened" else "Details (optional)") },
                    minLines = 2,
                    maxLines = 6,
                    modifier = Modifier.fillMaxWidth(),
                )
                Spacer(Modifier.height(8.dp))
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(alsoBlock, role = Role.Checkbox) { alsoBlock = it },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Checkbox(alsoBlock, onCheckedChange = null, modifier = Modifier.padding(end = 12.dp))
                    Column {
                        Text("Also block ${profile.displayName}")
                        Text("You won't see each other in Vindhu again.", style = MaterialTheme.typography.bodySmall, color = muted)
                    }
                }
                if (messages != null) {
                    Spacer(Modifier.height(12.dp))
                    Text("Share messages (optional)", style = MaterialTheme.typography.titleSmall)
                    Text(
                        "Chats are encrypted, so we only see the messages you tick here. We can't see photos.",
                        style = MaterialTheme.typography.bodySmall,
                        color = muted,
                    )
                    if (messages.isEmpty()) {
                        Text("No messages to share.", style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 8.dp))
                    }
                    messages.asReversed().forEach { m ->
                        val on = m.id in picked
                        Row(
                            Modifier.fillMaxWidth().heightIn(min = 48.dp)
                                .toggleable(on, role = Role.Checkbox) { picked = if (it) picked + m.id else picked - m.id },
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Checkbox(on, onCheckedChange = null, modifier = Modifier.padding(end = 12.dp))
                            Column(Modifier.weight(1f)) {
                                Text(if (m.isOwn) "You" else profile.displayName, style = MaterialTheme.typography.labelMedium, color = muted)
                                // A photo itself is never shared with us, only the fact that one was sent.
                                Text(
                                    if (m.photo != null) "📷 Photo" else m.body,
                                    style = MaterialTheme.typography.bodyMedium, maxLines = 3, overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                }
                error?.let {
                    Spacer(Modifier.height(10.dp))
                    Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error)
                }
            }
        },
        confirmButton = {
            TextButton(
                { reason?.let(::send) },
                enabled = !busy && reason != null && (!detailsRequired || details.isNotBlank()),
            ) {
                Text(if (busy) "Sending…" else "Send report")
            }
        },
        dismissButton = { TextButton(onDismiss, enabled = !busy) { Text("Cancel") } },
    )
}

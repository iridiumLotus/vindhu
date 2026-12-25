package org.vindhu.app.ui.screens

import android.Manifest
import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.vindhu.app.data.userMessage
import org.vindhu.app.ui.LocalContainer
import org.vindhu.app.ui.glass.Panel
import org.vindhu.app.ui.theme.LocalPalette

/**
 * Asks for the phone's permission when it's needed, then turns notifications on. [onNotAllowed] when
 * the phone says no.
 */
@Composable
private fun rememberTurnOn(onNotAllowed: () -> Unit, onProblem: (String) -> Unit, onBusy: (Boolean) -> Unit = {}): () -> Unit {
    val notifications = LocalContainer.current.notifications
    val scope = rememberCoroutineScope()
    fun turnOn() {
        if (!notifications.allowed()) return onNotAllowed()
        scope.launch {
            onBusy(true)
            try {
                notifications.turnOn()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                onProblem(e.userMessage("Couldn't turn on notifications. Try again."))
            } finally {
                onBusy(false)
            }
        }
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { turnOn() }
    return { if (Build.VERSION.SDK_INT >= 33 && !notifications.allowed()) permission.launch(Manifest.permission.POST_NOTIFICATIONS) else turnOn() }
}

/** The switch on the Me screen. Nothing at all when this build or the server can't do notifications. */
@Composable
fun NotificationSwitch(modifier: Modifier = Modifier) {
    val container = LocalContainer.current
    if (container.demo) return
    val palette = LocalPalette.current
    val notifications = container.notifications
    val offered by notifications.offered.collectAsState()
    val on by notifications.on.collectAsState()
    var notAllowed by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val turnOn = rememberTurnOn(onNotAllowed = { notAllowed = true }, onProblem = { problem = it }, onBusy = { busy = it })
    if (!offered) return

    Panel(modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp)) {
        Row(
            Modifier.fillMaxWidth()
                .toggleable(on || busy, enabled = !busy, role = Role.Switch) { if (it) turnOn() else notifications.turnOff() }
                .padding(horizontal = 22.dp, vertical = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text("Notifications", style = MaterialTheme.typography.bodyLarge, color = palette.text)
                Text(
                    "For new interests, matches and messages. They only say there's something new in Vindhu, never who or what.",
                    style = MaterialTheme.typography.labelMedium,
                    color = palette.textMuted,
                )
            }
            Spacer(Modifier.width(12.dp))
            Switch(checked = on || busy, onCheckedChange = null, colors = SwitchDefaults.colors(checkedTrackColor = palette.accent))
        }
    }

    if (notAllowed) {
        val context = LocalContext.current
        AlertDialog(
            onDismissRequest = { notAllowed = false },
            title = { Text("Notifications are blocked") },
            text = { Text("Your phone doesn't let Vindhu show notifications. You can allow them in the phone's settings.") },
            confirmButton = {
                TextButton({
                    notAllowed = false
                    notifications.wantOnceAllowed()
                    runCatching {
                        context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName))
                    }
                }) { Text("Open settings") }
            },
            dismissButton = { TextButton({ notAllowed = false }) { Text("Cancel") } },
        )
    }
    problem?.let { message -> ProblemDialog(message) { problem = null } }
}

/** Asked once, after signing in. "Not now" is final: from then on there's only the switch. */
@Composable
fun AskAboutNotifications() {
    val container = LocalContainer.current
    if (container.demo) return
    val notifications = container.notifications
    val asking by notifications.asking.collectAsState()
    var problem by remember { mutableStateOf<String?>(null) }
    // Someone who says no to the phone's own question has just answered: don't ask again.
    val turnOn = rememberTurnOn(onNotAllowed = {}, onProblem = { problem = it })
    if (asking) {
        AlertDialog(
            onDismissRequest = notifications::answered,
            title = { Text("Turn on notifications?") },
            text = {
                Text(
                    "Vindhu can tell you about new interests, matches and messages.\n\n" +
                        "A notification shows the name Vindhu and that there's something new, never who or what. You can turn them off any time under Me.",
                )
            },
            confirmButton = { TextButton({ notifications.answered(); turnOn() }) { Text("Turn on") } },
            dismissButton = { TextButton(notifications::answered) { Text("Not now") } },
        )
    }
    problem?.let { message -> ProblemDialog(message) { problem = null } }
}

@Composable
private fun ProblemDialog(message: String, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        text = { Text(message) },
        confirmButton = { TextButton(onDismiss) { Text("OK") } },
    )
}

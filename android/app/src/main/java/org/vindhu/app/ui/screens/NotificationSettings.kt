package org.vindhu.app.ui.screens

import android.Manifest
import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.LocalActivity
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import org.vindhu.app.ui.LocalContainer
import org.vindhu.app.ui.glass.Panel
import org.vindhu.app.ui.theme.LocalPalette

/** Asks for the phone's permission when it's needed, then turns notifications on. */
@Composable
private fun rememberTurnOn(): () -> Unit {
    val notifications = LocalContainer.current.notifications
    val activity = LocalActivity.current
    fun saidNoBefore() = Build.VERSION.SDK_INT >= 33 && activity?.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS) == true
    var hadSaidNo by remember { mutableStateOf(false) }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        when {
            notifications.allowed() -> notifications.turnOn()
            // Android asked, and they've just said no: that's an answer. Otherwise it didn't even ask.
            !notifications.phoneAsked || hadSaidNo || saidNoBefore() -> notifications.answered()
            else -> notifications.isBlocked()
        }
        notifications.phoneAsked = true
    }
    return {
        when {
            notifications.allowed() -> notifications.turnOn()
            Build.VERSION.SDK_INT >= 33 -> {
                hadSaidNo = saidNoBefore()
                permission.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
            else -> notifications.isBlocked()
        }
    }
}

/** The switch on the Me screen. Nothing at all when this build or the server can't do notifications. */
@Composable
fun NotificationSwitch(modifier: Modifier = Modifier) {
    val container = LocalContainer.current
    if (container.demo) return
    val notifications = container.notifications
    val offered by notifications.offered.collectAsState()
    val on by notifications.on.collectAsState()
    val busy by notifications.busy.collectAsState()
    val turnOn = rememberTurnOn()
    if (!offered) return

    SwitchPanel(
        "Notifications",
        "For new interests, matches and messages. They only say there's something new in Vindhu, never who or what.",
        on = on || busy, enabled = !busy, onChange = { if (it) turnOn() else notifications.turnOff() }, modifier = modifier,
    )
}

/** A setting on the Me screen that's on or off. The whole panel is the switch. */
@Composable
internal fun SwitchPanel(title: String, about: String, on: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit, modifier: Modifier = Modifier) {
    val palette = LocalPalette.current
    Panel(modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp)) {
        Row(
            Modifier.fillMaxWidth()
                .toggleable(on, enabled = enabled, role = Role.Switch, onValueChange = onChange)
                .padding(horizontal = 22.dp, vertical = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.bodyLarge, color = palette.text)
                Text(about, style = MaterialTheme.typography.labelMedium, color = palette.textMuted)
            }
            Spacer(Modifier.width(12.dp))
            Switch(checked = on, onCheckedChange = null, colors = SwitchDefaults.colors(checkedTrackColor = palette.accent))
        }
    }
}

/**
 * The one question after signing in ("Not now" is final: from then on there's only the switch), and
 * what went wrong when turning them on. Over every signed-in screen, as people may have moved on.
 */
@Composable
fun NotificationDialogs() {
    val container = LocalContainer.current
    if (container.demo) return
    val notifications = container.notifications
    val asking by notifications.asking.collectAsState()
    val blocked by notifications.blocked.collectAsState()
    val problem by notifications.problem.collectAsState()
    val turnOn = rememberTurnOn()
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
    if (blocked) {
        val context = LocalContext.current
        val close = { notifications.blocked.value = false }
        AlertDialog(
            onDismissRequest = close,
            title = { Text("Notifications are blocked") },
            text = { Text("Your phone doesn't let Vindhu show notifications. You can allow them in the phone's settings.") },
            confirmButton = {
                TextButton({
                    close()
                    notifications.wantOnceAllowed()
                    runCatching {
                        context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName))
                    }
                }) { Text("Open settings") }
            },
            dismissButton = { TextButton(close) { Text("Cancel") } },
        )
    }
    problem?.let { message ->
        val close = { notifications.problem.value = null }
        AlertDialog(onDismissRequest = close, text = { Text(message) }, confirmButton = { TextButton(close) { Text("OK") } })
    }
}

package org.vindhu.app.ui.screens

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CloudDone
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import androidx.credentials.CreatePasswordRequest
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPasswordOption
import androidx.credentials.PasswordCredential
import kotlinx.coroutines.launch
import org.vindhu.app.chat.BackupStatus
import org.vindhu.app.chat.ChatService
import org.vindhu.app.data.userMessage
import org.vindhu.app.ui.components.SecureWindow
import org.vindhu.app.ui.glass.Panel
import org.vindhu.app.ui.glass.ActionButton
import org.vindhu.app.ui.glass.TextInput
import org.vindhu.app.ui.theme.LocalPalette
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.produceState

/** Keeps the recovery key in Google Password Manager, which syncs it to the user's new phone. */
object RecoveryKeyVault {
    /** Saved before keys were per account; still accepted when restoring. */
    private const val LEGACY_ID = "Vindhu chat recovery key"

    /** One entry per chat account, so two accounts on one Google account don't replace each other's key. */
    private fun id(userId: String?) = if (userId == null) LEGACY_ID else "$LEGACY_ID ($userId)"

    suspend fun save(context: Context, key: String, userId: String?): Boolean = runCatching {
        CredentialManager.create(context).createCredential(context, CreatePasswordRequest(id(userId), key))
        true
    }.getOrDefault(false)

    /** Asks the user to pick the saved key. Null if there's none, they cancel, or it's another account's. */
    suspend fun load(context: Context, userId: String?): String? = runCatching {
        val result = CredentialManager.create(context).getCredential(context, GetCredentialRequest(listOf(GetPasswordOption())))
        (result.credential as? PasswordCredential)?.takeIf { it.id == id(userId) || it.id == LEGACY_ID }?.password
    }.getOrNull()
}

private const val KEY_CLIP_LABEL = "Vindhu recovery key"

/** Copies the key, and clears it from the clipboard a minute later. */
private fun copyKey(context: Context, key: String) {
    val clipboard = context.applicationContext.getSystemService(ClipboardManager::class.java)
    val clip = ClipData.newPlainText(KEY_CLIP_LABEL, key)
    // Keeps the key out of the clipboard preview and suggestions on Android 13+.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        clip.description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
    }
    clipboard.setPrimaryClip(clip)
    Handler(Looper.getMainLooper()).postDelayed({
        // In the background Android hides the clipboard (null here), so clear it then too;
        // only leave it if we can see the user has copied something else since.
        val label = runCatching { clipboard.primaryClipDescription?.label }.getOrNull()
        if (label == null || label == KEY_CLIP_LABEL) {
            runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) clipboard.clearPrimaryClip()
                else clipboard.setPrimaryClip(ClipData.newPlainText("", ""))
            }
        }
    }, 60_000)
}

/** Dialogs get their own window, so they need FLAG_SECURE separately from the screen. */
internal val SecureDialog = DialogProperties(securePolicy = SecureFlagPolicy.SecureOn)

/**
 * Shown over a chat: offer to save a new recovery key, or ask for it on a new phone. Not over the rest
 * of the app, where chat may have been set up in the background and the question would come from nowhere.
 */
@Composable
fun BackupPrompts(
    chat: ChatService,
    restoreDismissed: Boolean,
    onRestoreDismissed: () -> Unit,
    newStartDismissed: Boolean,
    onNewStartDismissed: () -> Unit,
) {
    val keyToSave by chat.recoveryKeyToSave.collectAsState()
    val status by chat.backup.collectAsState()

    keyToSave?.let { key -> SaveKeyDialog(chat, key) }
    if (status == BackupStatus.NeedsKey && !restoreDismissed) {
        RestoreDialog(chat, onDismiss = onRestoreDismissed)
    }
    if (status == BackupStatus.NeedsNewStart && !newStartDismissed) NewStartDialog(chat, onDismiss = onNewStartDismissed)
}

/** Above the message box while this phone can't read what's sent to it (see [BackupStatus]). */
@Composable
fun LockedNotice(chat: ChatService) {
    val palette = LocalPalette.current
    val status by chat.backup.collectAsState()
    var fixing by remember { mutableStateOf(false) }
    // What it opened belongs to the status it was opened for.
    LaunchedEffect(status) { fixing = false }
    // Rarely only the backup is unusable, and new messages can be read all the same.
    val signed by produceState(initialValue = true, status) { value = chat.phoneIsSigned() }
    if (signed || (status != BackupStatus.NeedsKey && status != BackupStatus.NeedsNewStart)) return
    Panel(Modifier.fillMaxWidth(), tint = palette.danger.copy(alpha = 0.1f)) {
        Column(Modifier.padding(16.dp)) {
            Text("New messages stay locked", style = MaterialTheme.typography.titleSmall, color = palette.text)
            Spacer(Modifier.height(4.dp))
            Text(
                "This phone can't open messages sent to you until chat is fully set up.",
                style = MaterialTheme.typography.bodySmall,
                color = palette.textMuted,
            )
            Spacer(Modifier.height(10.dp))
            ActionButton("Fix it", { fixing = true }, Modifier.fillMaxWidth())
        }
    }
    Spacer(Modifier.height(8.dp))
    if (fixing) {
        if (status == BackupStatus.NeedsKey) RestoreDialog(chat, onDismiss = { fixing = false })
        else NewStartDialog(chat, onDismiss = { fixing = false })
    }
}

/** For [BackupStatus.NeedsNewStart]: no recovery key can help, so it isn't asked for. */
@Composable
private fun NewStartDialog(chat: ChatService, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        properties = SecureDialog,
        title = { Text("Set up chat again") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Chat wasn't fully set up before, so this phone can't open messages sent to you. Starting over fixes that.")
                Text(
                    "Messages that are locked now stay locked, so ask for them again. Your matches will see that your " +
                        "security key changed. Tell them it's you, by call or in person.",
                )
                error?.let { Text(it, color = LocalPalette.current.danger, style = MaterialTheme.typography.bodySmall) }
                if (busy) Text("Setting up…", style = MaterialTheme.typography.labelMedium)
            }
        },
        confirmButton = {
            TextButton(enabled = !busy, onClick = {
                busy = true
                error = null
                scope.launch {
                    runCatching { chat.startFresh() }
                        .onSuccess { onDismiss() }
                        .onFailure { error = it.userMessage("Couldn't start over.") }
                    busy = false
                }
            }) { Text("Start over") }
        },
        dismissButton = { TextButton(enabled = !busy, onClick = onDismiss) { Text("Not now") } },
    )
}

@Composable
private fun SaveKeyDialog(chat: ChatService, key: String) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var note by remember { mutableStateOf<String?>(null) }
    // Copying alone doesn't save it: the question stays until they say they've put it somewhere.
    var copied by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = {},
        properties = SecureDialog,
        title = { Text("Save your recovery key") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Without this key you can't read your old chats on a new phone. We can't recover it for you.")
                Text(key, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall)
                note?.let { Text(it, style = MaterialTheme.typography.labelMedium) }
                Text("You can find it any time in Me > Privacy & security.", style = MaterialTheme.typography.bodySmall)
            }
        },
        confirmButton = {
            if (copied) {
                TextButton(onClick = chat::recoveryKeySaveHandled) { Text("I've saved it") }
            } else {
                TextButton(onClick = {
                    scope.launch {
                        if (RecoveryKeyVault.save(context, key, chat.myUserId())) {
                            chat.recoveryKeySaveHandled()
                        } else {
                            note = "Couldn't save it to Google. Tap Copy key and keep it somewhere safe."
                        }
                    }
                }) { Text("Save to Google Password Manager") }
            }
        },
        dismissButton = {
            TextButton(onClick = {
                copyKey(context, key)
                copied = true
                note = "Copied. Paste it somewhere safe within a minute, then it's cleared."
            }) { Text(if (copied) "Copy again" else "Copy key") }
            TextButton(onClick = chat::recoveryKeyLater) { Text("Later") }
        },
    )
}

@Composable
fun RestoreDialog(chat: ChatService, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var typing by remember { mutableStateOf(false) }
    var typed by remember { mutableStateOf("") }
    var confirmFresh by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    fun restore(key: String) {
        busy = true
        error = null
        scope.launch {
            runCatching { chat.restoreBackup(key) }
                .onSuccess { onDismiss() }
                .onFailure { error = it.userMessage("Couldn't restore your chats.") }
            busy = false
        }
    }

    if (confirmFresh) {
        AlertDialog(
            onDismissRequest = { confirmFresh = false },
            title = { Text("Start over without old chats?") },
            text = {
                Text(
                    "Your earlier messages stay unreadable on this phone. Your matches will see that your security key " +
                        "changed and should check with you by call or in person.",
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    confirmFresh = false
                    busy = true
                    scope.launch {
                        runCatching { chat.startFresh() }
                            .onSuccess { onDismiss() }
                            .onFailure { error = it.userMessage("Couldn't start over.") }
                        busy = false
                    }
                }) { Text("Start over") }
            },
            dismissButton = { TextButton(onClick = { confirmFresh = false }) { Text("Cancel") } },
        )
        return
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        properties = SecureDialog,
        title = { Text("Restore your chats") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    "This phone needs your recovery key to read your chats and to show your matches it's still you. " +
                        "Until then, new messages stay locked too.",
                )
                if (typing) {
                    TextInput(typed, { typed = it }, "Recovery key", singleLine = false, minLines = 2, label = "Recovery key",
                        // Keyboards don't learn or suggest what's typed in a password field.
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false),
                    )
                }
                error?.let { Text(it, color = LocalPalette.current.danger, style = MaterialTheme.typography.bodySmall) }
                if (busy) Text("Restoring…", style = MaterialTheme.typography.labelMedium)
            }
        },
        confirmButton = {
            if (typing) {
                TextButton(enabled = !busy && typed.isNotBlank(), onClick = { restore(typed) }) { Text("Restore") }
            } else {
                TextButton(enabled = !busy, onClick = {
                    scope.launch {
                        val saved = RecoveryKeyVault.load(context, chat.myUserId())
                        if (saved != null) restore(saved) else typing = true
                    }
                }) { Text("Use saved key") }
            }
        },
        dismissButton = {
            Row {
                if (!typing) TextButton(enabled = !busy, onClick = { typing = true }) { Text("Type key") }
                TextButton(enabled = !busy, onClick = { confirmFresh = true }) { Text("Start over") }
            }
        },
    )
}

/** The "Chat backup" card on the Privacy & security screen. */
@Composable
fun BackupSection(chat: ChatService) {
    val palette = LocalPalette.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val status by chat.backup.collectAsState()
    var shown by remember { mutableStateOf<String?>(null) }
    var restoring by remember { mutableStateOf(false) }
    var startingOver by remember { mutableStateOf(false) }
    var note by remember { mutableStateOf<String?>(null) }
    // The recovery key can be shown here: keep it out of screenshots and the recent-apps preview.
    SecureWindow()

    // The key is on this phone, also while chats aren't connected (offline, or no match right now).
    val hasKey by produceState(false, status) { value = chat.recoveryKey() != null }
    Panel(Modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp)) {
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Rounded.CloudDone, contentDescription = null, tint = palette.accent)
                Spacer(Modifier.width(10.dp))
                Text("Chat backup", style = MaterialTheme.typography.titleMedium, color = palette.text)
            }
            Text(
                when (val s = status) {
                    BackupStatus.On -> "On. Your chats are backed up, encrypted with a recovery key only you have, so a new phone can read them."
                    BackupStatus.SettingUp -> "Setting up…"
                    BackupStatus.NeedsKey -> "This phone needs your recovery key to read your chats. Until then, new messages stay locked too."
                    BackupStatus.NeedsNewStart -> "Chat isn't fully set up on this phone, so new messages stay locked. Start over to fix it."
                    BackupStatus.Off -> if (hasKey) "Your recovery key is saved on this phone." else "Turns on once you have a match."
                    is BackupStatus.Failed -> s.message
                },
                style = MaterialTheme.typography.bodyMedium,
                color = palette.textMuted,
            )
            shown?.let { Text(it, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall, color = palette.text) }
            note?.let { Text(it, style = MaterialTheme.typography.labelMedium, color = palette.textMuted) }
            when {
                status == BackupStatus.NeedsNewStart -> ActionButton("Start over", { startingOver = true }, Modifier.fillMaxWidth(), prominent = true)
                status == BackupStatus.On || hasKey && status != BackupStatus.NeedsKey -> {
                    ActionButton(if (shown == null) "Show recovery key" else "Copy recovery key", {
                        scope.launch {
                            val key = chat.recoveryKey()
                            if (key == null) note = "This phone doesn't have the key. Use the copy you saved."
                            else if (shown == null) shown = key
                            else { copyKey(context, key); note = "Copied. Paste it somewhere safe within a minute, then it's cleared." }
                        }
                    }, Modifier.fillMaxWidth())
                    ActionButton("Save to Google Password Manager", {
                        scope.launch {
                            val key = chat.recoveryKey()
                            note = when {
                                key == null -> "This phone doesn't have the key. Use the copy you saved."
                                RecoveryKeyVault.save(context, key, chat.myUserId()) -> "Saved to Google Password Manager."
                                else -> "Couldn't save it. Copy the key and keep it somewhere safe."
                            }
                        }
                    }, Modifier.fillMaxWidth())
                }
                status == BackupStatus.NeedsKey -> ActionButton("Restore chats", { restoring = true }, Modifier.fillMaxWidth(), prominent = true)
            }
        }
    }
    if (restoring) RestoreDialog(chat, onDismiss = { restoring = false })
    if (startingOver) NewStartDialog(chat, onDismiss = { startingOver = false })
}

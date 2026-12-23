package org.vindhu.app.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.rounded.GppBad
import androidx.compose.material.icons.rounded.Shield
import androidx.compose.material.icons.rounded.VerifiedUser
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.vindhu.app.chat.ChatService
import org.vindhu.app.chat.VerificationEmoji
import org.vindhu.app.chat.VerificationState
import org.vindhu.app.chat.VerificationState.Cancelled
import org.vindhu.app.chat.VerificationState.Compare
import org.vindhu.app.chat.VerificationState.Failed
import org.vindhu.app.chat.VerificationState.Idle
import org.vindhu.app.chat.VerificationState.Incoming
import org.vindhu.app.chat.VerificationState.Requesting
import org.vindhu.app.chat.VerificationState.Starting
import org.vindhu.app.chat.VerificationState.Verified
import org.vindhu.app.chat.VerificationState.WaitingForThem
import org.vindhu.app.ui.glass.Panel
import org.vindhu.app.ui.glass.ActionButton
import org.vindhu.app.ui.theme.LocalPalette

/** Shown over everything while a verification is in progress, including requests from a match. */
@Composable
fun VerificationOverlay(chat: ChatService) {
    val state by chat.verification.collectAsState()
    if (state == Idle) return
    val scope = rememberCoroutineScope()
    val finished = state is Verified || state is Cancelled || state is Failed

    fun close() {
        if (finished) chat.dismissVerification() else scope.launch { chat.cancelVerification() }
    }
    BackHandler { close() }

    Box(
        Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.45f))
            .clickable(remember { MutableInteractionSource() }, indication = null) {},
        contentAlignment = Alignment.Center,
    ) {
        Panel(Modifier.padding(20.dp).fillMaxWidth(), shape = RoundedCornerShape(28.dp)) {
          Box {
            AnimatedContent(state, transitionSpec = { fadeIn() togetherWith fadeOut() }, label = "verify") { s ->
                Column(Modifier.padding(22.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    when (s) {
                        is Requesting -> Waiting(
                            "Waiting for ${s.name}",
                            "Ask ${s.name} to open Vindhu and accept. If nothing shows there, cancel and ask again. Do this on a call or in person, so you can compare what you both see. $NOT_WHO",
                            note = SKIP_LINE,
                        ) { scope.launch { chat.cancelVerification() } }
                        is Incoming -> {
                            if (s.ownDevice) {
                                // Accepting would give it your chat keys, and moving to a new phone never asks this.
                                Header(Icons.Rounded.GppBad, "Another sign-in asked for your chat keys")
                                Body("Vindhu never needs this, so nothing was shared. Someone else may be trying to read your chats.")
                            } else {
                                Header(Icons.Rounded.Shield, "${s.name} wants to check your chat's security")
                                Body("You'll both see 7 emoji. Compare them on a call or in person. If they match, nobody is listening in. $NOT_WHO")
                                Note(SKIP_LINE)
                            }
                            Spacer(Modifier.height(18.dp))
                            if (!s.ownDevice) {
                                ActionButton("Start", { scope.launch { chat.acceptVerification() } }, Modifier.fillMaxWidth(), prominent = true)
                                Spacer(Modifier.height(10.dp))
                            }
                            ActionButton(if (s.ownDevice) "Close" else "Not now", { scope.launch { chat.cancelVerification() } }, Modifier.fillMaxWidth())
                        }
                        is Starting -> Waiting("Connecting securely…", "Setting up the comparison with ${s.name}. This can take a minute: keep Vindhu open on both phones.") {
                            scope.launch { chat.cancelVerification() }
                        }
                        is Compare -> {
                            Header(Icons.Rounded.Shield, "Compare with ${s.name}")
                            Body("Does ${s.name}'s phone show exactly these emoji, in this order?")
                            Spacer(Modifier.height(18.dp))
                            EmojiGrid(s.emoji)
                            Note("Every emoji has a name: read them aloud on a call.")
                            Spacer(Modifier.height(18.dp))
                            ActionButton("They match", { scope.launch { chat.answerEmoji(true) } }, Modifier.fillMaxWidth(), prominent = true)
                            Spacer(Modifier.height(10.dp))
                            ActionButton("They don't match", { scope.launch { chat.answerEmoji(false) } }, Modifier.fillMaxWidth())
                        }
                        is WaitingForThem -> Waiting("Waiting for ${s.name} to confirm", "They need to tap \"They match\" too.") {
                            scope.launch { chat.cancelVerification() }
                        }
                        is Verified -> Done(Icons.Rounded.VerifiedUser, "Chat checked",
                            "Nobody, not even Vindhu's server, is in the middle of this chat. If ${s.name}'s security key ever changes, Vindhu will warn you. $NOT_WHO",
                        ) { chat.dismissVerification() }
                        is Cancelled -> if (s.mismatch) {
                            Done(Icons.Rounded.GppBad, "The emoji didn't match",
                                "Something may be intercepting this chat. Don't share anything sensitive, and report it to Vindhu from the chat menu.",
                                danger = true,
                            ) { chat.dismissVerification() }
                        } else {
                            Done(Icons.Rounded.Shield, "Check stopped", "You can try again any time from the chat menu.") {
                                chat.dismissVerification()
                            }
                        }
                        is Failed -> Done(Icons.Rounded.GppBad, "Couldn't finish the check", "Check your connection and try again from the chat menu.") {
                            chat.dismissVerification()
                        }
                        Idle -> Unit
                    }
                }
            }
            if (!finished) VerifyInfoButton(Modifier.align(Alignment.TopEnd).padding(8.dp), size = 48.dp)
          }
        }
    }
}

/** The emoji check phones, not people: said wherever the check is explained. */
private const val NOT_WHO = "This doesn't confirm who someone is."

/** Shown on the first card either way: the check is optional. */
private const val SKIP_LINE = "Can't call or meet? You can skip this. Your chat is still end-to-end encrypted."


@Composable
private fun Header(icon: ImageVector, title: String, danger: Boolean = false) {
    val palette = LocalPalette.current
    Icon(icon, contentDescription = null, tint = if (danger) palette.danger else palette.accent, modifier = Modifier.size(44.dp))
    Spacer(Modifier.height(12.dp))
    Text(title, style = MaterialTheme.typography.titleLarge, color = palette.text, textAlign = TextAlign.Center)
}

@Composable
private fun Body(text: String) {
    Spacer(Modifier.height(8.dp))
    Text(text, style = MaterialTheme.typography.bodyMedium, color = LocalPalette.current.textMuted, textAlign = TextAlign.Center)
}

/** A smaller, quieter line under the body text. */
@Composable
private fun Note(text: String) {
    Spacer(Modifier.height(12.dp))
    Text(text, style = MaterialTheme.typography.labelMedium, color = LocalPalette.current.textMuted, textAlign = TextAlign.Center)
}

@Composable
private fun Waiting(title: String, body: String, note: String? = null, onCancel: () -> Unit) {
    val palette = LocalPalette.current
    CircularProgressIndicator(color = palette.accent, strokeWidth = 3.dp, modifier = Modifier.size(40.dp))
    Spacer(Modifier.height(16.dp))
    Text(title, style = MaterialTheme.typography.titleLarge, color = palette.text, textAlign = TextAlign.Center)
    Body(body)
    note?.let { Note(it) }
    Spacer(Modifier.height(18.dp))
    ActionButton("Cancel", onCancel, Modifier.fillMaxWidth())
}

@Composable
private fun Done(icon: ImageVector, title: String, body: String, danger: Boolean = false, onClose: () -> Unit) {
    Header(icon, title, danger)
    Body(body)
    Spacer(Modifier.height(18.dp))
    ActionButton("Done", onClose, Modifier.fillMaxWidth(), prominent = !danger)
}

/** 7 emoji as 4 + 3, each with its name so people can read them out on a call. */
@Composable
private fun EmojiGrid(emoji: List<VerificationEmoji>) {
    val palette = LocalPalette.current
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        emoji.chunked(4).forEach { row ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                row.forEach { e ->
                    Column(Modifier.width(72.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(e.symbol, fontSize = 38.sp)
                        if (e.description.isNotEmpty()) {
                            Text(e.description, style = MaterialTheme.typography.labelMedium, color = palette.textMuted,
                                textAlign = TextAlign.Center, maxLines = 1)
                        }
                    }
                }
            }
        }
    }
}

/** The (i) button that explains the check; opens [VerifyInfoDialog]. */
@Composable
fun VerifyInfoButton(modifier: Modifier = Modifier, size: androidx.compose.ui.unit.Dp = 28.dp) {
    var open by remember { mutableStateOf(false) }
    Box(
        modifier
            .size(size)
            .clip(CircleShape)
            .clickable(role = Role.Button) { open = true }
            .semantics { contentDescription = "What is this check?" },
        contentAlignment = Alignment.Center,
    ) {
        Icon(Icons.Outlined.Info, contentDescription = null, tint = LocalPalette.current.textMuted, modifier = Modifier.size(size * 0.55f))
    }
    if (open) VerifyInfoDialog { open = false }
}

/** What the check is: what the 7 emoji check, and why to compare them outside the chat. */
@Composable
fun VerifyInfoDialog(onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Icon(Icons.Rounded.Shield, contentDescription = null) },
        title = { Text("Checking chat security") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    "Your messages are locked on your phone and can only be unlocked on your match's phone. Vindhu's server " +
                        "passes the locks between your phones, so in theory someone who controlled the server could swap in " +
                        "their own and read along without either of you noticing.",
                )
                Text(
                    "This check looks for that. Both phones turn the locks they actually have into 7 emoji. If you see the " +
                        "same 7 emoji, nobody is in between. If anyone were, the emoji wouldn't match.",
                )
                Text(
                    "Compare them on a call or in person, not in the Vindhu chat, so the check can't be faked through the " +
                        "same server. You only need to do it once. If your match's security key ever changes later, Vindhu warns you.",
                )
                Text("It's optional. Without it your chat is still end-to-end encrypted. $NOT_WHO")
                Text("Tip: every emoji has a name, so you can read them aloud on a call.", style = MaterialTheme.typography.labelLarge)
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Got it") } },
    )
}

/** Header badge: "Chat checked" once compared, "Encrypted" otherwise. The (i) hints that tapping the header explains it. */
@Composable
fun VerifiedBadge(verified: Boolean) {
    val palette = LocalPalette.current
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(
            if (verified) Icons.Rounded.VerifiedUser else Icons.Rounded.Shield,
            contentDescription = null,
            tint = if (verified) palette.accent else palette.textMuted,
            modifier = Modifier.size(13.dp),
        )
        Spacer(Modifier.width(4.dp))
        Text(
            if (verified) "Chat checked" else "Encrypted",
            style = MaterialTheme.typography.labelMedium,
            color = if (verified) palette.accent else palette.textMuted,
        )
        Spacer(Modifier.width(4.dp))
        Icon(Icons.Outlined.Info, contentDescription = null, tint = palette.textMuted, modifier = Modifier.size(14.dp))
    }
}

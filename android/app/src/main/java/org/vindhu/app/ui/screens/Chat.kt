package org.vindhu.app.ui.screens

import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.material.icons.rounded.AddPhotoAlternate
import androidx.compose.material.icons.rounded.BrokenImage
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.Icon
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.vindhu.app.chat.preparePhoto
import org.vindhu.app.data.ChatPhoto
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.launch
import org.vindhu.app.chat.ChatEndedException
import org.vindhu.app.chat.ChatsOnAnotherPhoneException
import org.vindhu.app.chat.UntrustedChatException
import org.vindhu.app.chat.FreshSignInRequiredException
import org.vindhu.app.data.ChatMessage
import org.vindhu.app.data.Match
import org.vindhu.app.data.ReportReason
import org.vindhu.app.data.userMessage
import org.vindhu.app.ui.LocalContainer
import org.vindhu.app.ui.components.Avatar
import org.vindhu.app.ui.components.EncryptedBadge
import org.vindhu.app.ui.components.Loading
import org.vindhu.app.ui.components.SecureWindow
import org.vindhu.app.ui.glass.AppBackground
import org.vindhu.app.ui.glass.Panel
import org.vindhu.app.ui.glass.ActionButton
import org.vindhu.app.ui.glass.GlassIconButton
import org.vindhu.app.ui.glass.TextInput
import org.vindhu.app.ui.glass.LocalHazeState
import org.vindhu.app.ui.theme.LocalPalette

/** Longest report description the API accepts. */
private const val REPORT_DETAILS_MAX = 2000

@Composable
fun ChatScreen(match: Match, onBack: () -> Unit, autoVerify: Boolean = false, onSignInAgain: () -> Unit = {}) {
    val container = LocalContainer.current
    val palette = LocalPalette.current
    val scope = rememberCoroutineScope()
    // Messages stay out of screenshots and the recent-apps preview.
    SecureWindow()
    var error by remember { mutableStateOf<String?>(null) }
    // Opening the chat failed (offline, server down): offered again with Try again.
    var openError by remember { mutableStateOf<String?>(null) }
    // The chat isn't one the app will use (see UntrustedChatException): it can only be reported or left.
    var untrusted by remember { mutableStateOf(false) }
    var askMove by remember { mutableStateOf(false) }
    var moving by remember { mutableStateOf(false) }
    var needsSignIn by remember { mutableStateOf(false) }
    var ended by remember { mutableStateOf(false) }
    var reload by remember { mutableIntStateOf(0) }
    val messages by remember(match.id, reload) {
        container.chat.messages(match).catch {
            when (it) {
                is ChatsOnAnotherPhoneException -> askMove = true
                is ChatEndedException -> ended = true
                is UntrustedChatException -> untrusted = true
                is FreshSignInRequiredException -> needsSignIn = true
                else -> openError = it.userMessage("Couldn't open this chat. Check your connection and try again.")
            }
        }
    }.collectAsState(initial = emptyList())
    // Opens by itself once the connection is back.
    val online by container.connectivity.online.collectAsState()
    LaunchedEffect(online) {
        if (online && openError != null) {
            openError = null
            reload++
        }
    }
    val keyChanged by container.chat.keyChanged.collectAsState()
    // Their key changed: either the SDK held a message, or this phone saw a key it hadn't accepted.
    val keyHold = match.id in keyChanged
    val identityChanged = keyHold || messages.any { it.identityChanged }
    val verifyState by container.chat.verification.collectAsState()
    var verified by remember { mutableStateOf(false) }
    val backupStatus by container.chat.backup.collectAsState()
    LaunchedEffect(match.id, verifyState, backupStatus, keyHold) {
        // A changed key is no longer the one that was verified.
        if (keyHold) verified = false
        // Right after a verification the signature can take a few seconds to reach this phone.
        // (Only reads what's on this phone: it never sets chat up or asks the API for anything.)
        repeat(6) {
            verified = runCatching { container.chat.isVerified(match) }.getOrDefault(false)
            if (verified) return@LaunchedEffect
            delay(2000)
        }
    }
    // Hold the composer until the match has opened chat (their phone has no keys before that).
    // Null until that's known: right after opening a first chat, this phone's own chat is still being set up.
    var theyHaveChat by remember(match.id) { mutableStateOf<Boolean?>(null) }
    LaunchedEffect(match.id) {
        while (true) {
            theyHaveChat = container.chat.matchHasChat(match)
            if (theyHaveChat == true) break
            delay(if (theyHaveChat == null) 1000 else 5000)
        }
    }
    var confirmBlock by remember { mutableStateOf(false) }
    var confirmUnmatch by remember { mutableStateOf(false) }
    LaunchedEffect(autoVerify) { if (autoVerify) container.chat.startVerification(match) }
    // Kept through rotation.
    var draft by rememberSaveable(match.id) { mutableStateOf("") }
    var menu by remember { mutableStateOf(false) }
    var reporting by rememberSaveable { mutableStateOf(false) }
    var reportBusy by remember { mutableStateOf(false) }
    var reportError by remember { mutableStateOf<String?>(null) }
    var reportThanks by remember { mutableStateOf(false) }
    // Hidden names: either person can share theirs; a hidden name shows once both have shared.
    var sharedByMe by remember(match.id) { mutableStateOf(match.nameSharedByMe) }
    // The match as the server sees it now: the other person can share their name while this chat is open.
    var live by remember(match.id) { mutableStateOf(match) }
    suspend fun refreshMatch() {
        runCatching { container.repository.matches().firstOrNull { it.id == match.id } }.getOrNull()?.let {
            live = it
            sharedByMe = sharedByMe || it.nameSharedByMe
        }
    }
    LaunchedEffect(match.id) {
        while (true) {
            delay(20_000)
            refreshMatch()
        }
    }
    var myNameHidden by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { myNameHidden = runCatching { container.repository.me().profile?.nameHidden == true }.getOrDefault(false) }
    var nameShared by remember { mutableStateOf(false) }
    val listState = rememberLazyListState()
    // The system photo picker: Vindhu sees only the one photo picked, and needs no storage permission.
    val context = LocalContext.current
    var preparingPhoto by remember { mutableStateOf(false) }
    var viewing by remember { mutableStateOf<ChatPhoto?>(null) }
    val pickPhoto = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        preparingPhoto = true
        scope.launch {
            // "Preparing" covers only the resize: once sending starts, the photo shows in the chat as "Sending…".
            val prepared = runCatching { preparePhoto(context, uri) }
            preparingPhoto = false
            prepared.mapCatching { container.chat.sendPhoto(match, it) }.onFailure {
                if (it is ChatEndedException) ended = true
                else error = it.userMessage("Photo not sent. Check your connection and try again.")
            }
        }
    }

    // Bubbles refract the bloom; header and composer refract bloom + messages scrolling under them.
    val bubbleHaze = rememberHazeState()
    val chromeHaze = rememberHazeState()

    // The list leaves room for the header and the composer (which grows with the text and keyboard).
    val density = LocalDensity.current
    var headerPx by remember { mutableIntStateOf(0) }
    var composerPx by remember { mutableIntStateOf(0) }
    val topPad = if (headerPx == 0) 84.dp else with(density) { headerPx.toDp() } + 20.dp
    val bottomPad = if (composerPx == 0) 110.dp else with(density) { composerPx.toDp() } + 8.dp

    LaunchedEffect(messages.size, composerPx) { if (messages.isNotEmpty()) listState.animateScrollToItem(messages.lastIndex) }

    Box(Modifier.fillMaxSize()) {
        AppBackground(Modifier.fillMaxSize().hazeSource(bubbleHaze).hazeSource(chromeHaze, zIndex = 0f))
        CompositionLocalProvider(LocalHazeState provides bubbleHaze) {
            LazyColumn(
                state = listState,
                // Below the status bar, so scrolled messages never show behind it.
                modifier = Modifier.fillMaxSize().statusBarsPadding().hazeSource(chromeHaze, zIndex = 1f),
                contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = topPad, bottom = bottomPad),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                item {
                    Column(Modifier.fillMaxWidth().padding(bottom = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        EncryptedBadge("Messages are end-to-end encrypted. Vindhu can't read them.")
                        // Encryption only keeps others out if this really is the match's phone.
                        if (!verified && !ended) {
                            Text(
                                "To be sure it's really ${live.profile.displayName}'s phone, verify them from the menu and compare emojis.",
                                style = MaterialTheme.typography.labelMedium,
                                color = palette.textMuted,
                                textAlign = TextAlign.Center,
                                modifier = Modifier.padding(top = 6.dp, start = 24.dp, end = 24.dp),
                            )
                        }
                        nameHint(live.profile.nameHidden, myNameHidden, sharedByMe, live.nameSharedByThem)?.let { hint ->
                            Text(
                                hint,
                                style = MaterialTheme.typography.labelMedium,
                                color = palette.textMuted,
                                modifier = Modifier.padding(top = 6.dp, start = 24.dp, end = 24.dp),
                            )
                        }
                    }
                }
                itemsIndexed(messages, key = { _, m -> m.id }) { i, m ->
                    // One note under each run of restored messages, not one per message.
                    val backupNote = m.fromBackup && messages.getOrNull(i + 1)?.fromBackup != true
                    Bubble(m, backupNote, onOpenPhoto = { viewing = it }, onRetry = {
                        scope.launch {
                            runCatching { container.chat.retrySend(match, m.id) }
                                .onFailure { error = it.userMessage("Couldn't send it. Check your connection and try again.") }
                        }
                    })
                }
                if (preparingPhoto) {
                    item {
                        Text(
                            "Preparing photo…",
                            style = MaterialTheme.typography.labelMedium,
                            color = palette.textMuted,
                            modifier = Modifier.fillMaxWidth().padding(end = 6.dp),
                            textAlign = TextAlign.End,
                        )
                    }
                }
            }
        }

        if (moving) Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Loading() }

        CompositionLocalProvider(LocalHazeState provides chromeHaze) {
            Panel(
                Modifier.align(Alignment.TopCenter).statusBarsPadding().padding(10.dp).fillMaxWidth()
                    .onSizeChanged { headerPx = it.height },
                shape = RoundedCornerShape(30.dp),
                glass = true,
            ) {
                Row(Modifier.padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    GlassIconButton(Icons.AutoMirrored.Rounded.ArrowBack, "Back", onBack, size = 44.dp)
                    Spacer(Modifier.width(10.dp))
                    Avatar(match.profile.id, art = match.profile.art, hue = match.profile.artHue, size = 40.dp)
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Text(live.profile.displayName, style = MaterialTheme.typography.titleMedium, color = palette.text)
                        VerifiedBadge(verified)
                    }
                    Box {
                        GlassIconButton(Icons.Rounded.MoreVert, "Options", { menu = true }, size = 44.dp)
                        DropdownMenu(menu, { menu = false }) {
                            if (!verified && !ended) {
                                DropdownMenuItem(text = { Text("Verify ${match.profile.displayName}") }, onClick = {
                                    menu = false
                                    scope.launch { container.chat.startVerification(match) }
                                })
                            }
                            // Only my own hidden name can be shared, and only once.
                            if (myNameHidden && !sharedByMe && !ended) {
                                DropdownMenuItem(text = { Text("Share my name") }, onClick = {
                                    menu = false
                                    scope.launch {
                                        runCatching { container.repository.shareName(match.id) }
                                            .onSuccess { sharedByMe = true; refreshMatch(); nameShared = true }
                                            .onFailure { error = it.userMessage("Couldn't share your name. Try again.") }
                                    }
                                })
                            }
                            DropdownMenuItem(text = { Text("Report") }, onClick = { menu = false; reportError = null; reporting = true })
                            if (!ended) {
                                DropdownMenuItem(text = { Text("Unmatch") }, onClick = { menu = false; confirmUnmatch = true })
                            }
                            DropdownMenuItem(text = { Text("Block", color = palette.danger) }, onClick = { menu = false; confirmBlock = true })
                        }
                    }
                }
            }

            Column(
                Modifier.align(Alignment.BottomCenter).onSizeChanged { composerPx = it.height }
                    .navigationBarsPadding().imePadding().padding(10.dp),
            ) {
            if (ended) {
                Panel(Modifier.fillMaxWidth()) {
                    Text(
                        "This chat has ended. ${match.profile.displayName} is no longer your match.",
                        style = MaterialTheme.typography.bodySmall,
                        color = palette.textMuted,
                        modifier = Modifier.padding(16.dp),
                    )
                }
            } else {
            if (identityChanged) {
                IdentityChangedBanner(
                    name = match.profile.displayName,
                    onTrust = {
                        scope.launch {
                            runCatching { container.chat.trustNewIdentity(match) }
                                .onFailure {
                                    if (it is ChatEndedException) ended = true
                                    else error = it.userMessage("Couldn't update ${match.profile.displayName}'s security key.")
                                }
                        }
                    },
                )
                Spacer(Modifier.height(8.dp))
            }
            if (theyHaveChat == false) {
                Panel(Modifier.fillMaxWidth()) {
                    Text(
                        "${match.profile.displayName} hasn't opened their chats yet. You can send your first message once they do, " +
                            "so it's encrypted for their phone.",
                        style = MaterialTheme.typography.bodySmall,
                        color = palette.textMuted,
                        modifier = Modifier.padding(16.dp),
                    )
                }
                Spacer(Modifier.height(8.dp))
            }
            Row(verticalAlignment = Alignment.Bottom) {
                GlassIconButton(
                    Icons.Rounded.AddPhotoAlternate, "Send a photo",
                    onClick = {
                        if (theyHaveChat == true && !keyHold && !ended && !preparingPhoto) {
                            pickPhoto.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                        }
                    },
                    size = 54.dp,
                )
                Spacer(Modifier.width(8.dp))
                // Grows to about six lines, then scrolls, so it never covers the header.
                TextInput(draft, { draft = it }, "Message", Modifier.weight(1f), singleLine = false, maxLines = 6, glass = true)
                Spacer(Modifier.width(8.dp))
                GlassIconButton(
                    Icons.AutoMirrored.Rounded.Send, "Send",
                    onClick = {
                        val text = draft.trim()
                        if (text.isNotEmpty() && theyHaveChat == null && !ended) {
                            error = "This chat isn't ready yet. Check your connection and try again in a moment."
                        } else if (text.isNotEmpty() && theyHaveChat == true && !keyHold && !ended) {
                            draft = ""
                            scope.launch {
                                runCatching { container.chat.send(match, text) }.onFailure {
                                    if (it is ChatEndedException) {
                                        ended = true
                                    } else {
                                        // Nothing was queued: give the text back so it isn't lost.
                                        if (draft.isEmpty()) draft = text
                                        error = it.userMessage("Message not sent. Check your connection and try again.")
                                    }
                                }
                            }
                        }
                    },
                    size = 54.dp,
                    iconTint = palette.accent,
                    selected = draft.isNotBlank() && theyHaveChat == true && !keyHold,
                )
            }
            }
            }
        }

        // Drawn inside this screen (not a separate window), so it stays out of screenshots too.
        viewing?.let { PhotoViewer(it, onClose = { viewing = null }) }
    }

    if (askMove) {
        AlertDialog(
            onDismissRequest = { askMove = false; onBack() },
            title = { Text("Move chats to this phone?") },
            text = {
                Text(
                    "Your chats are set up on another phone. Moving them signs that phone out of chats. " +
                        "With your recovery key, your earlier chats come with you and your matches see no change.",
                )
            },
            confirmButton = {
                TextButton({
                    askMove = false
                    moving = true
                    scope.launch {
                        runCatching { container.chat.moveChatsToThisPhone() }
                            .onSuccess { reload++ }
                            .onFailure {
                                if (it is FreshSignInRequiredException) needsSignIn = true
                                else error = it.userMessage("Couldn't move your chats. Try again.")
                            }
                        moving = false
                    }
                }) { Text("Move here") }
            },
            dismissButton = { TextButton({ askMove = false; onBack() }) { Text("Not now") } },
        )
    }

    if (needsSignIn) {
        AlertDialog(
            onDismissRequest = { needsSignIn = false },
            title = { Text("Sign in again") },
            text = {
                Text(
                    "For your safety, moving chats needs a recent sign-in. Sign in again with your email, " +
                        "then open this chat and tap Move here. Nothing on this phone is deleted.",
                )
            },
            confirmButton = { TextButton({ needsSignIn = false; onSignInAgain() }) { Text("Sign in again") } },
            dismissButton = { TextButton({ needsSignIn = false; onBack() }) { Text("Not now") } },
        )
    }

    if (ended) {
        var dismissed by remember { mutableStateOf(false) }
        if (!dismissed) {
            AlertDialog(
                onDismissRequest = { dismissed = true },
                title = { Text("This chat has ended") },
                text = { Text("${match.profile.displayName} is no longer your match, so the chat is closed.") },
                confirmButton = { TextButton({ dismissed = true; onBack() }) { Text("OK") } },
            )
        }
    }

    openError?.let {
        AlertDialog(
            onDismissRequest = { openError = null },
            text = { Text(it) },
            confirmButton = { TextButton({ openError = null; reload++ }) { Text("Try again") } },
            dismissButton = { TextButton({ openError = null; onBack() }) { Text("Back") } },
        )
    }

    if (untrusted && !reporting && !reportThanks) {
        AlertDialog(
            onDismissRequest = onBack,
            text = { Text("Something is wrong with this chat, so Vindhu won't use it. Please report it.") },
            confirmButton = { TextButton({ reportError = null; reporting = true }) { Text("Report") } },
            dismissButton = { TextButton(onBack) { Text("Back") } },
        )
    }

    error?.let {
        AlertDialog(
            onDismissRequest = { error = null },
            confirmButton = { TextButton({ error = null }) { Text("OK") } },
            text = { Text(it) },
        )
    }

    if (confirmUnmatch) {
        AlertDialog(
            onDismissRequest = { confirmUnmatch = false },
            title = { Text("Unmatch ${match.profile.displayName}?") },
            text = { Text("This chat closes for both of you and can't be reopened. You can still see each other in Discover.") },
            confirmButton = {
                TextButton({
                    confirmUnmatch = false
                    scope.launch {
                        runCatching { container.repository.unmatch(match.id) }
                            .onSuccess { onBack() }
                            .onFailure { error = it.userMessage("Couldn't unmatch. Try again.") }
                    }
                }) { Text("Unmatch") }
            },
            dismissButton = { TextButton({ confirmUnmatch = false }) { Text("Cancel") } },
        )
    }

    if (confirmBlock) {
        AlertDialog(
            onDismissRequest = { confirmBlock = false },
            title = { Text("Block ${match.profile.displayName}?") },
            text = { Text("The chat closes, and you won't see each other in Vindhu again. This can't be undone.") },
            confirmButton = {
                TextButton({
                    confirmBlock = false
                    scope.launch {
                        runCatching { container.repository.block(match.profile.id) }
                            .onSuccess { onBack() }
                            .onFailure { error = it.userMessage("Couldn't block. Try again.") }
                    }
                }) { Text("Block", color = palette.danger) }
            },
            dismissButton = { TextButton({ confirmBlock = false }) { Text("Cancel") } },
        )
    }

    if (nameShared) {
        AlertDialog(
            onDismissRequest = { nameShared = false },
            title = { Text("Name shared") },
            text = {
                Text(
                    when {
                        // They never hid theirs, so mine shows to them now.
                        !live.profile.nameHidden -> "${live.profile.displayName} can now see your name."
                        // They had already shared: both names are visible now.
                        live.nameSharedByThem -> "You've both shared your names."
                        else -> "Your name will show once they share theirs too."
                    },
                )
            },
            confirmButton = { TextButton({ nameShared = false }) { Text("OK") } },
        )
    }

    if (reporting) {
        ReportDialog(
            // Only real, readable messages can be shared, and nothing is shared unless picked.
            candidates = messages.filter { !it.pending && !it.failed && !it.undecryptable && !it.identityChanged }.takeLast(20),
            theirName = match.profile.displayName,
            busy = reportBusy,
            error = reportError,
            onDismiss = { if (!reportBusy) reporting = false },
            onSubmit = { reason, details, picked ->
                reportBusy = true
                reportError = null
                scope.launch {
                    runCatching { container.repository.report(match.profile.id, reason, details, picked) }
                        .onSuccess { reporting = false; reportThanks = true }
                        .onFailure { reportError = it.userMessage("Couldn't send your report. Check your connection and try again.") }
                    reportBusy = false
                }
            },
        )
    }

    if (reportThanks) {
        AlertDialog(
            onDismissRequest = { if (untrusted) onBack() else reportThanks = false },
            text = { Text("Thanks. We'll review this report.") },
            confirmButton = { TextButton({ if (untrusted) onBack() else reportThanks = false }) { Text("OK") } },
        )
    }
}

/** The line under "end-to-end encrypted" about hidden names, or null when nobody hides theirs. */
private fun nameHint(theyHide: Boolean, iHide: Boolean, sharedByMe: Boolean, sharedByThem: Boolean): String? = when {
    !theyHide && !iHide -> null
    theyHide && iHide -> when {
        !sharedByMe && sharedByThem -> "They've shared their name. Share yours from the ⋮ menu to see it."
        !sharedByMe -> "Names are hidden. Share yours from the ⋮ menu when you're ready."
        sharedByThem -> "You've both shared your names."
        else -> "You shared your name. Theirs shows once they share it too."
    }
    // Only they hide theirs: it shows as soon as they share it.
    theyHide -> if (sharedByThem) "They've shared their name with you." else "They keep their name hidden for now. It shows once they share it."
    // Only I hide mine.
    else -> if (sharedByMe) "You've shared your name." else "Your name is hidden. Share it from the ⋮ menu when you're ready."
}

/**
 * Shown when sending is held because the match's security key changed. Usually that means
 * they moved to a new phone; it could also mean someone else got into their account.
 */
@Composable
private fun IdentityChangedBanner(name: String, onTrust: () -> Unit) {
    val palette = LocalPalette.current
    Panel(Modifier.fillMaxWidth(), tint = palette.danger.copy(alpha = 0.1f)) {
        Column(Modifier.padding(16.dp)) {
            Text("$name's security key changed", style = MaterialTheme.typography.titleSmall, color = palette.text)
            Spacer(Modifier.height(4.dp))
            Text(
                "This usually means they moved to a new phone. Check with them by call or in person before you continue. " +
                    "Your messages are held until then.",
                style = MaterialTheme.typography.bodySmall,
                color = palette.textMuted,
            )
            Spacer(Modifier.height(10.dp))
            ActionButton("I checked, send my messages", onTrust, Modifier.fillMaxWidth())
        }
    }
}

@Composable
private fun Bubble(m: ChatMessage, backupNote: Boolean, onOpenPhoto: (ChatPhoto) -> Unit, onRetry: () -> Unit) {
    if (!m.unconfirmedSender && !backupNote) return BubbleBody(m, onOpenPhoto, onRetry)
    Column(Modifier.fillMaxWidth(), horizontalAlignment = if (m.isOwn) Alignment.End else Alignment.Start) {
        BubbleBody(m, onOpenPhoto, onRetry)
        Text(
            if (m.unconfirmedSender && m.isOwn) "⚠ Couldn't confirm this came from your phone. If you didn't write it, tell them."
            else if (m.unconfirmedSender) "⚠ Couldn't confirm this came from their phone. Check with them before you trust it."
            else "Restored from your chat backup, so the sender can't be confirmed.",
            style = MaterialTheme.typography.labelSmall,
            color = LocalPalette.current.textMuted,
            textAlign = if (m.isOwn) TextAlign.End else TextAlign.Start,
            modifier = Modifier.widthIn(max = 290.dp).padding(start = 6.dp, end = 6.dp, top = 4.dp),
        )
    }
}

@Composable
private fun BubbleBody(m: ChatMessage, onOpenPhoto: (ChatPhoto) -> Unit, onRetry: () -> Unit) {
    val palette = LocalPalette.current
    val shape = RoundedCornerShape(
        topStart = 18.dp, topEnd = 18.dp,
        bottomStart = if (m.isOwn) 18.dp else 6.dp, bottomEnd = if (m.isOwn) 6.dp else 18.dp,
    )
    Row(Modifier.fillMaxWidth(), horizontalArrangement = if (m.isOwn) Arrangement.End else Arrangement.Start) {
        if (m.photo != null && !m.undecryptable) {
            PhotoBubble(m, m.photo, shape, onOpen = { onOpenPhoto(m.photo) }, onRetry = onRetry)
            return@Row
        }
        val text = if (m.undecryptable) "🔒 Waiting for this message's key…" else m.body
        val style = MaterialTheme.typography.bodyLarge.let { if (m.undecryptable) it.copy(fontStyle = FontStyle.Italic) else it }
        if (m.isOwn) {
            // A failed message is tapped to try again.
            val retry = if (m.failed) Modifier.clickable(role = Role.Button, onClickLabel = "Try sending again", onClick = onRetry) else Modifier
            Box(
                Modifier.widthIn(max = 290.dp).clip(shape)
                    .background(palette.accent)
                    .then(retry)
                    .padding(horizontal = 16.dp, vertical = 12.dp),
            ) {
                Column {
                    val dim = m.pending || m.failed || m.identityChanged
                    Text(text, color = palette.onAccent.copy(alpha = if (dim) 0.7f else 1f), style = style)
                    val status = sendStatus(m)
                    if (status != null) {
                        Text(status, color = palette.onAccent.copy(alpha = 0.8f), style = MaterialTheme.typography.labelSmall)
                    }
                }
            }
        } else {
            Text(
                text, color = palette.text, style = style,
                modifier = Modifier.widthIn(max = 290.dp).background(palette.raised, shape).padding(horizontal = 16.dp, vertical = 12.dp),
            )
        }
    }
}

/** The line under one of my messages that isn't sent (yet); null once it is. */
private fun sendStatus(m: ChatMessage): String? = when {
    m.identityChanged -> "Held · not sent"
    m.failed -> "Not sent · tap to retry"
    m.pending -> "Sending…"
    else -> null
}

/**
 * Decrypted photos kept in memory while the app runs (never written to storage), so scrolling
 * back doesn't fetch and decrypt them again. Sized in kilobytes: about a sixteenth of the app's memory.
 */
internal object PhotoMemory {
    private val cache = object : LruCache<String, ImageBitmap>((Runtime.getRuntime().maxMemory() / 1024 / 16).toInt()) {
        override fun sizeOf(key: String, value: ImageBitmap) = value.width * value.height * 4 / 1024
    }

    operator fun get(key: String): ImageBitmap? = cache.get(key)
    operator fun set(key: String, value: ImageBitmap) { cache.put(key, value) }

    /** On sign-out, account deletion and account switch: no decrypted photo outlives the session. */
    fun clear() = cache.evictAll()
}

/** Loads a chat photo (or its thumbnail), decrypting it on the phone. Null while loading; [failed] if it can't be. */
@Composable
private fun rememberChatPhoto(photo: ChatPhoto, thumbnail: Boolean): Pair<ImageBitmap?, Boolean> {
    val container = LocalContainer.current
    val key = (if (thumbnail) photo.thumbnail ?: photo.source else photo.source) + if (thumbnail) "#t" else ""
    var image by remember(key) { mutableStateOf(PhotoMemory[key]) }
    var failed by remember(key) { mutableStateOf(false) }
    LaunchedEffect(key) {
        if (image != null) return@LaunchedEffect
        val decoded = runCatching {
            val bytes = container.chat.photoBytes(photo, thumbnail)
            withContext(Dispatchers.Default) { decodeScaled(bytes)?.asImageBitmap() }
        }.getOrNull()
        if (decoded != null) {
            PhotoMemory[key] = decoded
            image = decoded
        } else {
            failed = true
        }
    }
    return image to failed
}

/** Longest side a received photo is decoded at: a full-size one from another app could need over 100 MB. */
private const val PHOTO_DECODE_MAX_PX = 2048

private fun decodeScaled(bytes: ByteArray): android.graphics.Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / sample > PHOTO_DECODE_MAX_PX) sample *= 2
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
}

@Composable
private fun PhotoBubble(m: ChatMessage, photo: ChatPhoto, shape: RoundedCornerShape, onOpen: () -> Unit, onRetry: () -> Unit) {
    val palette = LocalPalette.current
    val (image, failed) = rememberChatPhoto(photo, thumbnail = true)
    // Keeps the photo's shape, within sensible limits, so very tall or wide photos don't take over the chat.
    val ratio = if (photo.width > 0 && photo.height > 0) (photo.width.toFloat() / photo.height).coerceIn(0.6f, 1.8f) else 1f
    val tap = when {
        m.isOwn && m.failed -> Modifier.clickable(role = Role.Button, onClickLabel = "Try sending again", onClick = onRetry)
        image != null -> Modifier.clickable(role = Role.Image, onClickLabel = "Open photo", onClick = onOpen)
        else -> Modifier
    }
    Box(
        Modifier.width(240.dp).aspectRatio(ratio).clip(shape)
            .background(if (m.isOwn) palette.accent else palette.raised)
            .then(tap),
        contentAlignment = Alignment.Center,
    ) {
        when {
            image != null -> Image(image, "Photo", Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            failed -> Icon(Icons.Rounded.BrokenImage, "Photo couldn't be opened", tint = palette.textMuted)
            else -> Loading()
        }
        val status = sendStatus(m)
        if (status != null) {
            Text(
                status,
                color = Color.White,
                style = MaterialTheme.typography.labelSmall,
                modifier = Modifier.align(Alignment.BottomEnd).padding(8.dp)
                    .background(Color.Black.copy(alpha = 0.5f), RoundedCornerShape(10.dp))
                    .padding(horizontal = 8.dp, vertical = 3.dp),
            )
        }
    }
}

/** A photo full screen, pinch to zoom. There's deliberately no save or share. */
@Composable
private fun PhotoViewer(photo: ChatPhoto, onClose: () -> Unit) {
    BackHandler(onBack = onClose)
    val (thumb, _) = rememberChatPhoto(photo, thumbnail = true)
    val (full, failed) = rememberChatPhoto(photo, thumbnail = false)
    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    Box(
        Modifier.fillMaxSize().background(Color.Black)
            // Swallows taps so nothing behind the viewer reacts.
            .pointerInput(Unit) { detectTapGestures(onDoubleTap = { scale = 1f; offset = Offset.Zero }) }
            .pointerInput(Unit) {
                detectTransformGestures { _, pan, zoom, _ ->
                    scale = (scale * zoom).coerceIn(1f, 5f)
                    offset = if (scale == 1f) Offset.Zero else offset + pan
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        val shown = full ?: thumb
        if (shown != null) {
            Image(
                shown, "Photo",
                Modifier.fillMaxSize().graphicsLayer {
                    scaleX = scale; scaleY = scale
                    translationX = offset.x; translationY = offset.y
                },
                contentScale = ContentScale.Fit,
            )
        }
        when {
            full == null && failed -> Text(
                "Couldn't open this photo. Check your connection and try again.",
                color = Color.White, style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.padding(32.dp), textAlign = TextAlign.Center,
            )
            full == null -> Loading()
        }
        GlassIconButton(
            Icons.Rounded.Close, "Close", onClose,
            Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(12.dp),
            size = 44.dp,
        )
    }
}

@Composable
private fun ReportDialog(
    candidates: List<ChatMessage>,
    theirName: String,
    busy: Boolean,
    error: String?,
    onDismiss: () -> Unit,
    onSubmit: (ReportReason, String, List<ChatMessage>) -> Unit,
) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    var reason by rememberSaveable { mutableStateOf(ReportReason.Harassment) }
    var details by rememberSaveable { mutableStateOf("") }
    // Evidence is opt-in: nothing is ticked until the user picks it.
    var picked by remember { mutableStateOf(setOf<String>()) }
    val detailsRequired = reason == ReportReason.Other
    AlertDialog(
        onDismissRequest = onDismiss,
        // It lists decrypted messages: no screenshots, like the chat itself.
        properties = SecureDialog,
        title = { Text("Report") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                ReportReason.entries.forEach { r ->
                    Row(Modifier.fillMaxWidth().clickable { reason = r }, verticalAlignment = Alignment.CenterVertically) {
                        RadioButton(r == reason, { reason = r })
                        Text(r.label)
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
                Spacer(Modifier.height(12.dp))
                Text("Share messages (optional)", style = MaterialTheme.typography.titleSmall)
                Text(
                    "Chats are encrypted, so moderators only see the messages you tick here.",
                    style = MaterialTheme.typography.bodySmall,
                    color = muted,
                )
                if (candidates.isEmpty()) {
                    Text("No messages to share.", style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 8.dp))
                }
                candidates.asReversed().forEach { m ->
                    val on = m.id in picked
                    fun toggle() { picked = if (on) picked - m.id else picked + m.id }
                    Row(Modifier.fillMaxWidth().clickable { toggle() }, verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(on, { toggle() })
                        Column(Modifier.weight(1f)) {
                            Text(if (m.isOwn) "You" else theirName, style = MaterialTheme.typography.labelMedium, color = muted)
                            // A photo itself is never shared with moderators, only the fact that one was sent.
                            Text(
                                if (m.photo != null) "📷 Photo" else m.body,
                                style = MaterialTheme.typography.bodyMedium, maxLines = 3, overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
                if (error != null) {
                    Spacer(Modifier.height(10.dp))
                    Text(error, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error)
                }
            }
        },
        confirmButton = {
            TextButton(
                { onSubmit(reason, details.trim(), candidates.filter { it.id in picked }) },
                enabled = !busy && (!detailsRequired || details.isNotBlank()),
            ) {
                Text(if (busy) "Sending…" else "Send report")
            }
        },
        dismissButton = { TextButton(onDismiss, enabled = !busy) { Text("Cancel") } },
    )
}

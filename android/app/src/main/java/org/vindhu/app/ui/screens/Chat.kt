package org.vindhu.app.ui.screens

import org.vindhu.app.data.changedSince
import kotlinx.coroutines.flow.update
import org.vindhu.app.chat.Unsent
import org.vindhu.app.ui.ContactWords
import org.vindhu.app.ui.contactWords
import android.graphics.BitmapFactory
import android.os.SystemClock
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
import androidx.compose.material.icons.rounded.Flag
import androidx.compose.ui.text.style.TextOverflow
import org.vindhu.app.data.Answered
import org.vindhu.app.data.answers
import org.vindhu.app.data.canBeAnswered
import org.vindhu.app.data.coversPhoto
import org.vindhu.app.data.mark
import org.vindhu.app.data.markedEvent
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import org.vindhu.app.chat.preparePhoto
import org.vindhu.app.data.ChatPhoto
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.Reply
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material.icons.automirrored.rounded.Undo
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.launch
import org.vindhu.app.chat.ChatEndedException
import org.vindhu.app.chat.ChatsOnAnotherPhoneException
import org.vindhu.app.chat.UntrustedChatException
import org.vindhu.app.chat.VerificationState
import org.vindhu.app.chat.FreshSignInRequiredException
import org.vindhu.app.data.ChatMessage
import org.vindhu.app.data.Match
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
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Date
import java.util.Locale
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.clearAndSetSemantics
import kotlinx.coroutines.NonCancellable

@Composable
fun ChatScreen(match: Match, onBack: () -> Unit, autoVerify: Boolean = false, onSignInAgain: () -> Unit = {}, onLeftMatch: () -> Unit = {}) {
    val container = LocalContainer.current
    val palette = LocalPalette.current
    val scope = rememberCoroutineScope()
    val words = contactWords(match.profile)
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
    var draft by rememberSaveable(match.id) { mutableStateOf(container.chat.drafts[match.id].orEmpty()) }
    // And while the app runs, so leaving the chat doesn't lose it.
    LaunchedEffect(draft) { if (draft.isBlank()) container.chat.drafts.remove(match.id) else container.chat.drafts[match.id] = draft }
    LaunchedEffect(messages.lastOrNull { !it.isOwn }) {
        messages.lastOrNull { !it.isOwn }?.let { container.chat.markSeen(match, it.timestamp) }
    }
    var menu by remember { mutableStateOf(false) }
    var reporting by rememberSaveable { mutableStateOf(false) }
    var reportThanks by remember { mutableStateOf<String?>(null) }
    var reportBlocked by remember { mutableStateOf(false) }
    var aboutCheck by remember { mutableStateOf(false) }
    var profileOpen by rememberSaveable(match.id) { mutableStateOf(false) }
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
    // What they changed on their profile since this chat was opened.
    LaunchedEffect(profileOpen) { if (profileOpen) refreshMatch() }
    // Also after turning the phone, when the chat doesn't know yet that it has ended.
    LaunchedEffect(ended) { if (ended) profileOpen = false }
    // A security check comes up under the profile, so make way for it.
    LaunchedEffect(verifyState) { if (verifyState !is VerificationState.Idle) profileOpen = false }
    // Only while the chat is on screen: to the server this means they're here, so it doesn't notify them.
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(match.id) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                delay(20_000)
                refreshMatch()
            }
        }
    }
    var myNameHidden by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { myNameHidden = runCatching { container.repository.me().profile?.nameHidden == true }.getOrDefault(false) }
    var nameShared by remember { mutableStateOf(false) }
    val listState = rememberLazyListState()
    // New messages scroll into view, unless you're reading earlier ones.
    var following by remember { mutableStateOf(true) }
    // The system photo picker: Vindhu sees only the one photo picked, and needs no storage permission.
    val context = LocalContext.current
    var preparingPhoto by remember { mutableStateOf(false) }
    var viewing by remember { mutableStateOf<ChatPhoto?>(null) }
    // The message I'm answering: kept through rotation and with the draft, and gone if it's changed or taken back, or the chat ends.
    var replyTo by rememberSaveable(match.id) { mutableStateOf(container.chat.replies[match.id]) }
    LaunchedEffect(replyTo) { replyTo?.let { container.chat.replies[match.id] = it } ?: container.chat.replies.remove(match.id) }
    LaunchedEffect(messages, replyTo) { if (messages.changedSince(replyTo)) replyTo = null }
    // A message that couldn't be sent, also one from before this chat was closed and opened again.
    val unsent by container.chat.unsent.collectAsState()
    LaunchedEffect(unsent[match.id]) {
        val back = unsent[match.id] ?: return@LaunchedEffect
        container.chat.unsent.update { it - match.id }
        // Before anything typed since.
        draft = if (draft.isBlank()) back.text else back.text + "\n" + draft
        // And what it answered, unless another was picked since.
        if (replyTo == null) replyTo = back.answered
        error = back.why
    }
    /** My message that was held down, to take it back. */
    var unsending by remember { mutableStateOf<ChatMessage?>(null) }
    var removing by remember { mutableStateOf(setOf<String>()) }
    // My own photos on screen, by message id: the copy shown while it was sent goes once it's sent or deleted.
    val myPhotos = remember(match.id) { mutableMapOf<String, ChatPhoto>() }
    LaunchedEffect(messages) {
        val now = messages.filter { it.isOwn && it.photo != null }.associate { it.id to it.photo!! }
        myPhotos.values.filter { it !in now.values }.forEach(PhotoMemory::forget)
        myPhotos.clear()
        myPhotos.putAll(now)
        // A photo that was taken back is forgotten here too, also when it's open.
        messages.forEach { m ->
            if (m.photo != null) PhotoMemory.seen(match, m)
            else if (m.removed && viewing in PhotoMemory.takenBack(match, m)) viewing = null
        }
    }
    val pickPhoto = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        preparingPhoto = true
        following = true
        scope.launch {
            // "Preparing" covers only the resize: once sending starts, the photo shows in the chat as "Sending…".
            val prepared = runCatching { preparePhoto(context, uri) }
            preparingPhoto = false
            // A photo can't carry what it answers (see markToHtml), so that stays picked for the next message.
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

    var scrolling by remember { mutableIntStateOf(0) }
    LaunchedEffect(listState) {
        snapshotFlow {
            val shown = listState.layoutInfo
            val atEnd = (shown.visibleItemsInfo.lastOrNull()?.index ?: 0) >= shown.totalItemsCount - 1
            // New messages are below the screen for a moment: only scrolling yourself is scrolling away.
            atEnd to (listState.isScrollInProgress && scrolling == 0)
        }.collect { (atEnd, byHand) ->
            if (atEnd) following = true else if (byHand) following = false
        }
    }
    // The earlier messages, if there are any, start with a button.
    val hasEarlier by container.chat.hasEarlier.collectAsState()
    val above = if (match.id in hasEarlier) 2 else 1
    var opened by remember(match.id) { mutableStateOf(false) }
    // When something last moved the list by itself: a tap meant for what was there could land on a hidden photo.
    val movedAt = remember(match.id) { longArrayOf(0L) }
    LaunchedEffect(messages, composerPx, headerPx) { movedAt[0] = SystemClock.elapsedRealtime() }
    LaunchedEffect(match.id, listState) {
        // Anything else counts too, such as a note that appears above the messages. Not a finger on the list.
        var places = emptyList<Pair<Any, Int>>()
        snapshotFlow { listState.layoutInfo.visibleItemsInfo.map { it.key to it.offset } }.collect {
            if (it != places && (scrolling > 0 || !listState.isScrollInProgress)) movedAt[0] = SystemClock.elapsedRealtime()
            places = it
        }
    }
    fun still() = opened && scrolling == 0 && SystemClock.elapsedRealtime() - movedAt[0] > 600
    var openingSince by remember(match.id) { mutableLongStateOf(0L) }
    // How many messages there were, and the newest one, when the list last went to its end.
    var before by remember(match.id) { mutableStateOf<Pair<Int, String?>?>(null) }
    LaunchedEffect(messages.size, messages.lastOrNull()?.id, composerPx) {
        if (messages.isEmpty()) return@LaunchedEffect
        val last = before
        before = messages.size to messages.last().id
        if (!opened) {
            // Straight to the newest message. They come in more than one go: no swiping until they're all there (at most
            // a second and a half), that could leave you at the oldest one.
            val now = SystemClock.elapsedRealtime()
            if (openingSince == 0L) openingSince = now
            following = true
            listState.requestScrollToItem(messages.size - 1 + above)
            delay((openingSince + 1500 - now).coerceIn(0, 300))
            opened = true
            return@LaunchedEffect
        }
        if (!following) return@LaunchedEffect
        val more = messages.size - (last?.first ?: messages.size)
        if (more > 3 || (more != 0 && last?.second == messages.last().id)) {
            // Many at once, or earlier ones that came in late: a finger on the list would stop an animation far from the end.
            listState.requestScrollToItem(messages.size - 1 + above)
            return@LaunchedEffect
        }
        scrolling++
        try {
            listState.animateScrollToItem(messages.size - 1 + above)
        } finally {
            scrolling--
        }
    }
    var loadingEarlier by remember { mutableStateOf(false) }
    /** Couldn't load them, said on the open report. */
    var earlierError by remember { mutableStateOf<String?>(null) }
    fun loadEarlier() {
        if (loadingEarlier) return
        loadingEarlier = true
        earlierError = null
        following = false
        val first = messages.firstOrNull()?.id
        scope.launch {
            runCatching { container.chat.loadEarlier(match) }
                .onFailure {
                    val why = it.userMessage("Couldn't load earlier messages. Check your connection and try again.")
                    if (reporting) earlierError = why else error = why
                }
            // They reach the list a moment later. A few may have come before it failed.
            withTimeoutOrNull(1000) { snapshotFlow { messages.firstOrNull()?.id }.first { it != first } }
            loadingEarlier = false
            // Stays where you were: the message that was the first.
            if (!reporting) messages.indexOfFirst { it.id == first }.takeIf { it > 0 }
                ?.let { listState.scrollToItem(it + if (match.id in container.chat.hasEarlier.value) 2 else 1) }
            if (!listState.canScrollForward) following = true
        }
    }

    Box(Modifier.fillMaxSize()) {
        AppBackground(Modifier.fillMaxSize().hazeSource(bubbleHaze).hazeSource(chromeHaze, zIndex = 0f))
        CompositionLocalProvider(LocalHazeState provides bubbleHaze) {
            LazyColumn(
                state = listState,
                userScrollEnabled = opened || messages.isEmpty(),
                // Below the status bar, so scrolled messages never show behind it.
                modifier = Modifier.fillMaxSize().statusBarsPadding().hazeSource(chromeHaze, zIndex = 1f),
                contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = topPad, bottom = bottomPad),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                item {
                    Column(Modifier.fillMaxWidth().padding(bottom = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        if (!ended) SafetyNote(live.profile.idChecked, words)
                        EncryptedBadge("Messages are end-to-end encrypted. Vindhu can't read them.")
                        // Encryption only keeps others out if this really is the match's phone.
                        if (!verified && !ended && theyHaveChat == true) {
                            Text(
                                "To be sure nobody is listening in, tap Check chat security in the ⋮ menu and compare emoji with ${live.profile.displayName}.",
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
                        live.theirQuestion?.let { QuestionNote("${live.profile.displayName} asked you", it, Modifier.padding(top = 14.dp), plain = true) }
                        live.myQuestion?.let { QuestionNote("You asked", it, Modifier.padding(top = 14.dp), plain = true) }
                    }
                }
                if (match.id in hasEarlier) {
                    item(key = "earlier") {
                        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                            TextButton(::loadEarlier, enabled = !loadingEarlier) {
                                Text(if (loadingEarlier) "Loading earlier messages…" else "Show earlier messages")
                            }
                        }
                    }
                }
                itemsIndexed(messages, key = { _, m -> m.id }) { i, m ->
                    // One note under each run of restored messages, not one per message.
                    val backupNote = m.fromBackup && messages.getOrNull(i + 1)?.fromBackup != true
                    val day = m.day()
                    Column {
                        if (messages.getOrNull(i - 1)?.day() != day) DayHeading(day)
                        Bubble(match, if (m.id in removing && !m.removed) m.copy(removing = true) else m, live.profile.displayName, backupNote,
                            answered = remember(m, messages) { m.replyTo?.let { m.answers(messages) } },
                            onReply = { replyTo = m.mark() }.takeIf { m.canBeAnswered && m.id !in removing && !ended },
                            onShowPhoto = { if (still()) PhotoMemory.show(match, m) }, onOpenPhoto = { viewing = it }, onReport = { reporting = true }, onUnsend = { unsending = m }, onRetry = {
                            scope.launch {
                                runCatching { container.chat.retrySend(match, m.id) }
                                    .onFailure { error = it.userMessage("Couldn't send it. Check your connection and try again.") }
                            }
                        })
                    }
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
                // A tap beside the bar stays here too: it would uncover a hidden photo behind it.
                Modifier.align(Alignment.TopCenter).statusBarsPadding().pointerInput(Unit) {}.padding(10.dp).fillMaxWidth()
                    .onSizeChanged { headerPx = it.height },
                shape = RoundedCornerShape(30.dp),
                glass = true,
            ) {
                Row(Modifier.padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    GlassIconButton(Icons.AutoMirrored.Rounded.ArrowBack, "Back", onBack)
                    Spacer(Modifier.width(10.dp))
                    // The picture and the name open their profile, until the chat has ended. Screen readers get the name only.
                    Box(Modifier.clearAndSetSemantics {}.clip(CircleShape).clickable(enabled = !ended) { profileOpen = true }) {
                        Avatar(live.profile.id, art = live.profile.art, hue = live.profile.artHue, size = 40.dp)
                    }
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f).defaultMinSize(minHeight = 48.dp), verticalArrangement = Arrangement.Center) {
                        Text(
                            live.profile.displayName,
                            style = MaterialTheme.typography.titleMedium,
                            color = palette.text,
                            modifier = Modifier.fillMaxWidth()
                                .clickable(enabled = !ended, role = Role.Button, onClickLabel = "See profile") { profileOpen = true },
                        )
                        Box(Modifier.clickable(role = Role.Button, onClickLabel = "What this means") { aboutCheck = true }) {
                            VerifiedBadge(verified)
                        }
                    }
                    Box {
                        GlassIconButton(Icons.Rounded.MoreVert, "Options", { menu = true })
                        DropdownMenu(menu, { menu = false }) {
                            if (!ended) DropdownMenuItem(text = { Text("See profile") }, onClick = { menu = false; profileOpen = true })
                            // Their phone has nothing to compare before they've opened their chats.
                            if (!verified && !ended && theyHaveChat != false) {
                                DropdownMenuItem(text = { Text("Check chat security") }, onClick = {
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
                            DropdownMenuItem(text = { Text("Report") }, onClick = { menu = false; reporting = true })
                            if (!ended) {
                                DropdownMenuItem(text = { Text(words.leave) }, onClick = { menu = false; confirmUnmatch = true })
                            }
                            DropdownMenuItem(text = { Text("Block", color = palette.danger) }, onClick = { menu = false; confirmBlock = true })
                        }
                    }
                }
            }

            Column(
                // A tap beside the box stays here too: it would uncover a hidden photo behind it.
                Modifier.align(Alignment.BottomCenter).onSizeChanged { composerPx = it.height }.pointerInput(Unit) {}
                    .navigationBarsPadding().imePadding().padding(10.dp),
            ) {
            if (ended) {
                Panel(Modifier.fillMaxWidth()) {
                    Text(
                        "This chat has ended. ${words.over(live.profile.displayName)}.",
                        style = MaterialTheme.typography.bodySmall,
                        color = palette.textMuted,
                        modifier = Modifier.padding(16.dp),
                    )
                }
            } else {
            if (identityChanged) {
                IdentityChangedBanner(
                    name = live.profile.displayName,
                    onTrust = {
                        scope.launch {
                            runCatching { container.chat.trustNewIdentity(match) }
                                .onFailure {
                                    if (it is ChatEndedException) ended = true
                                    else error = it.userMessage("Couldn't update ${live.profile.displayName}'s security key.")
                                }
                        }
                    },
                )
                Spacer(Modifier.height(8.dp))
            } else {
                // One at a time: together they'd fill a small screen.
                LockedNotice(container.chat)
            }
            if (theyHaveChat == false) {
                Panel(Modifier.fillMaxWidth()) {
                    Text(
                        "${live.profile.displayName} hasn't opened their chats yet. You can send your first message once they do, " +
                            "so it's encrypted for their phone.",
                        style = MaterialTheme.typography.bodySmall,
                        color = palette.textMuted,
                        modifier = Modifier.padding(16.dp),
                    )
                }
                Spacer(Modifier.height(8.dp))
            }
            val notReady = "This chat isn't ready yet. Check your connection and try again in a moment."
            val length = draft.trim().length
            lengthNote(length)?.let {
                Panel(Modifier.align(Alignment.End)) {
                    Text(
                        it,
                        style = MaterialTheme.typography.bodySmall,
                        color = if (length > MESSAGE_MAX) palette.danger else palette.textMuted,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                    )
                }
                Spacer(Modifier.height(8.dp))
            }
            // Not loaded, after opening the chat again: still answered, so it still says so.
            if (replyTo != null) messages.firstOrNull { it.eventId == markedEvent(replyTo) }.let { m ->
                Panel(Modifier.fillMaxWidth()) {
                    Row(Modifier.padding(start = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f).padding(vertical = 10.dp)) {
                            Text(
                                // While the chat is still loading nothing is said yet.
                                if (m == null) (if (messages.isEmpty()) "" else "Replying to an earlier message") else if (m.isOwn) "Replying to yourself" else "Replying to ${live.profile.displayName}",
                                style = MaterialTheme.typography.labelMedium, color = palette.accent, maxLines = 1, overflow = TextOverflow.Ellipsis,
                            )
                            if (m != null) Text(m.quote(), style = MaterialTheme.typography.bodySmall, color = palette.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        IconButton({ replyTo = null }) { Icon(Icons.Rounded.Close, "Don't reply to this message", tint = palette.textMuted) }
                    }
                }
                Spacer(Modifier.height(8.dp))
            }
            Row(verticalAlignment = Alignment.Bottom) {
                GlassIconButton(
                    Icons.Rounded.AddPhotoAlternate, "Send a photo",
                    onClick = {
                        if (theyHaveChat == true && !keyHold && !ended && !preparingPhoto) {
                            pickPhoto.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                        } else if (theyHaveChat == null && !ended) {
                            error = notReady
                        }
                    },
                    size = 54.dp,
                    enabled = theyHaveChat != false && !keyHold,
                )
                Spacer(Modifier.width(8.dp))
                // Grows to about six lines, then scrolls, so it never covers the header.
                TextInput(draft, { draft = it }, "Message", Modifier.weight(1f), singleLine = false, maxLines = 6, glass = true, label = "Message")
                Spacer(Modifier.width(8.dp))
                GlassIconButton(
                    Icons.AutoMirrored.Rounded.Send, "Send",
                    onClick = {
                        val text = draft.trim()
                        if (text.isNotEmpty() && theyHaveChat == null && !ended) {
                            error = notReady
                        } else if (text.isNotEmpty() && length <= MESSAGE_MAX && theyHaveChat == true && !keyHold && !ended) {
                            // As it was when it was picked: never made anew from what stands there now.
                            val answered = replyTo
                            draft = ""
                            replyTo = null
                            container.chat.replies.remove(match.id)
                            following = true
                            scope.launch {
                                // Finished even if the chat is closed meanwhile, so the text is either sent or given back.
                                withContext(NonCancellable) {
                                    val signedIn = container.store.apiToken()
                                    runCatching { container.chat.send(match, text, answered) }.onFailure {
                                        if (it is ChatEndedException) {
                                            ended = true
                                        } else if (container.demo || (signedIn != null && container.store.apiToken() == signedIn)) { // Not after signing out, or in someone else's account.
                                            // Nothing was queued: give the text back so it isn't lost, to this chat or the next time it's opened.
                                            val why = it.userMessage("Message not sent. Check your connection and try again.")
                                            container.chat.unsent.update { all ->
                                                val before = all[match.id]
                                                all + (match.id to Unsent(listOfNotNull(before?.text, text).joinToString("\n"), before?.answered ?: answered, why))
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    },
                    size = 54.dp,
                    iconTint = palette.accent,
                    selected = draft.isNotBlank() && length <= MESSAGE_MAX && theyHaveChat == true && !keyHold,
                    enabled = theyHaveChat != false && !keyHold && length <= MESSAGE_MAX,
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

    // Not over the report form or its thanks: blocking ends the chat too.
    if (ended && !reporting && reportThanks == null) {
        var dismissed by remember { mutableStateOf(false) }
        if (!dismissed) {
            AlertDialog(
                onDismissRequest = { dismissed = true },
                title = { Text("This chat has ended") },
                text = { Text("${words.over(live.profile.displayName)}, so the chat is closed.") },
                confirmButton = { TextButton({ dismissed = true; onBack() }) { Text("OK") } },
                // The messages are still here, but can't be reached once this closes.
                dismissButton = { TextButton({ reporting = true }) { Text("Report") } },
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

    if (untrusted && !reporting && reportThanks == null) {
        AlertDialog(
            onDismissRequest = onBack,
            text = { Text("Something is wrong with this chat, so Vindhu won't use it. Please report it.") },
            confirmButton = { TextButton({ reporting = true }) { Text("Report") } },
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

    unsending?.let { m ->
        val notSent = m.failed || m.identityChanged
        AlertDialog(
            onDismissRequest = { unsending = null },
            title = { Text(if (notSent) "Delete this message?" else if (m.photo != null) "Unsend this photo?" else "Unsend this message?") },
            text = {
                Text(
                    if (notSent) "It hasn't been sent."
                    else "It's removed for both of you. ${live.profile.displayName} may have seen it already, and will see that something was removed.",
                )
            },
            confirmButton = {
                TextButton({
                    unsending = null
                    removing += m.id
                    scope.launch {
                        runCatching { container.chat.unsend(match, m.id) }
                            .onFailure { removing -= m.id; error = it.userMessage("Couldn't remove it. Check your connection and try again.") }
                    }
                }) { Text(if (notSent) "Delete" else "Unsend") }
            },
            dismissButton = { TextButton({ unsending = null }) { Text("Cancel") } },
        )
    }

    if (confirmUnmatch) {
        AlertDialog(
            onDismissRequest = { confirmUnmatch = false },
            title = { Text(words.leaveTitle(live.profile.displayName)) },
            text = { Text("This chat closes for both of you and can't be reopened. To never see each other in Discover again, block them instead.") },
            confirmButton = {
                TextButton({
                    confirmUnmatch = false
                    scope.launch {
                        runCatching { container.repository.unmatch(match.id) }
                            .onSuccess { onLeftMatch(); onBack() }
                            .onFailure { error = it.userMessage(words.leaveFailed) }
                    }
                }) { Text(words.leave) }
            },
            dismissButton = { TextButton({ confirmUnmatch = false }) { Text("Cancel") } },
        )
    }

    if (confirmBlock) {
        BlockConfirm(
            live.profile.displayName,
            onConfirm = {
                scope.launch {
                    runCatching { container.repository.block(live.profile.id) }
                        .onSuccess { onLeftMatch(); onBack() }
                        .onFailure { error = it.userMessage("Couldn't block. Try again.") }
                }
            },
            onDismiss = { confirmBlock = false },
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

    LaunchedEffect(reporting) { if (!reporting) PhotoMemory.reportable = null }
    if (reporting) {
        // As they were when the report was opened: taking one back now doesn't take it out of the report,
        // not even once the phone was turned.
        // Only real, readable messages can be shared, and nothing is shared unless picked.
        fun readable() = messages.filter { !it.pending && !it.failed && !it.undecryptable && !it.identityChanged && !it.removed }
        var shareable by remember(messages.isEmpty()) {
            mutableStateOf(PhotoMemory.reportable?.takeIf { it.first == match.id }?.second ?: readable())
        }
        // Others from before it was opened join them as they're loaded, or once they can be read.
        val until = rememberSaveable { messages.maxOfOrNull { it.timestamp } ?: Long.MAX_VALUE }
        LaunchedEffect(messages) {
            val known = shareable.mapTo(HashSet()) { it.pick() }
            val more = readable().filter { it.timestamp <= until && it.pick() !in known }
            if (more.isNotEmpty()) shareable = (more + shareable).sortedBy { it.timestamp }
            if (shareable.isNotEmpty()) PhotoMemory.reportable = match.id to shareable
        }
        ReportDialog(
            live.profile,
            messages = shareable,
            onEarlier = ::loadEarlier.takeIf { match.id in hasEarlier },
            loadingEarlier = loadingEarlier,
            earlierError = earlierError,
            onDismiss = { reporting = false },
        ) { blocked, message ->
            reporting = false
            reportBlocked = blocked
            if (blocked) onLeftMatch()
            reportThanks = message
        }
    }

    reportThanks?.let { message ->
        // Blocking closed the chat, and one that can't be trusted has nothing to go back to.
        fun close() { if (untrusted || reportBlocked) onBack() else reportThanks = null }
        AlertDialog(
            onDismissRequest = ::close,
            text = { Text(message) },
            confirmButton = { TextButton(::close) { Text("OK") } },
        )
    }

    if (aboutCheck) VerifyInfoDialog { aboutCheck = false }
    // Report, Block and the rest are in the chat's own menu.
    if (profileOpen && !ended) ProfileDetail(live.profile.asInChat(), onDismiss = { profileOpen = false }, matched = true)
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

/** At most [max] characters, without half an emoji at the end. */
internal fun String.upTo(max: Int): String = take(max).let { if (it.length < length && it.last().isHighSurrogate()) it.dropLast(1) else it }

/** The start of a message too long to show at once, which would make the chat slow; null for one that isn't. */
internal fun String.start(): String? {
    var end = minOf(length, LONG_MESSAGE)
    var lines = 0
    for (i in 0 until end) {
        // Everything that can start a new line on screen. "\r\n" is one.
        if (this[i] !in "\n\r\u000B\u000C\u0085\u2028\u2029" || (this[i] == '\n' && i > 0 && this[i - 1] == '\r')) continue
        if (++lines == LONG_MESSAGE_LINES) { end = i; break }
    }
    if (end == length) return null
    if (this[end - 1].isHighSurrogate()) end--
    return substring(0, end).trimEnd() + "…"
}

private const val LONG_MESSAGE = 800

/** The longest message that can be sent. The server refuses much longer ones too (vindhu_match_gate.py). */
internal const val MESSAGE_MAX = 2000

/** Shown above the message box once the end is near. Nothing is cut off, so a pasted text isn't lost. */
internal fun lengthNote(length: Int): String? = when {
    length > MESSAGE_MAX -> "Too long by %,d. Shorten it to send.".format(java.util.Locale.ENGLISH, length - MESSAGE_MAX)
    length > MESSAGE_MAX - 200 -> "${MESSAGE_MAX - length} left"
    else -> null
}
private const val LONG_MESSAGE_LINES = 15

private fun ChatMessage.day(): LocalDate = Instant.ofEpochMilli(timestamp).atZone(ZoneId.systemDefault()).toLocalDate()

/** "Today", "Yesterday", "Monday 21 December", with the year when it isn't this one. */
internal fun dayLabel(day: LocalDate, today: LocalDate = LocalDate.now()): String = when {
    day == today -> "Today"
    day == today.minusDays(1) -> "Yesterday"
    else -> day.format(DateTimeFormatter.ofPattern(if (day.year == today.year) "EEEE d MMMM" else "EEEE d MMMM yyyy", Locale.ENGLISH))
}

@Composable
private fun DayHeading(day: LocalDate) {
    Text(
        dayLabel(day),
        style = MaterialTheme.typography.labelMedium,
        color = LocalPalette.current.textMuted,
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth().padding(vertical = 10.dp).semantics { heading() },
    )
}

@Composable
private fun Bubble(
    match: Match, m: ChatMessage, theirName: String, backupNote: Boolean, answered: Answered?, onReply: (() -> Unit)?,
    onShowPhoto: () -> Unit, onOpenPhoto: (ChatPhoto) -> Unit, onReport: () -> Unit, onUnsend: () -> Unit, onRetry: () -> Unit,
) {
    val context = LocalContext.current
    // 12 or 24 hours, as set on the phone.
    val time = remember(m.timestamp) { android.text.format.DateFormat.getTimeFormat(context).format(Date(m.timestamp)) }
    var whole by rememberSaveable(m.id) { mutableStateOf(false) }
    val start = remember(m.body) { m.body.start() }
    val shown = if (whole || start == null) m.body else start
    // Screen readers hear who wrote it, the message and when, in one go.
    val spoken = listOfNotNull(
        answered?.let {
            if (it.message == null) "Reply to an earlier message" else if (it.message.removed) "Reply to a removed message"
            else "Reply to ${it.who(theirName)}: ${it.text(m)}"
        },
        "${if (m.isOwn) "You" else theirName}: ${if (m.undecryptable) "waiting for this message's key" else shown}",
        "Edited".takeIf { m.edited },
        sendStatus(m),
        time,
    ).joinToString(". ")
    Column(Modifier.fillMaxWidth(), horizontalAlignment = if (m.isOwn) Alignment.End else Alignment.Start) {
        if (answered != null) Quote(answered, theirName, m)
        // Held down: a sent message can be answered, and mine taken back too. One that never went out is only deleted.
        var options by remember { mutableStateOf(false) }
        val hold: (() -> Unit)? = when {
            onReply != null -> ({ options = true })
            m.isOwn && !m.removed -> onUnsend
            else -> null
        }
        val holdLabel = if (onReply != null) "Message options" else if (m.failed || m.identityChanged) "Delete" else "Unsend"
        Box(Modifier.semantics(mergeDescendants = true) { contentDescription = spoken }) {
            BubbleBody(match, m, shown, onShowPhoto, onOpenPhoto, onReport, hold, holdLabel, onRetry)
            Box(Modifier.align(if (m.isOwn) Alignment.BottomEnd else Alignment.BottomStart)) {
                DropdownMenu(options, { options = false }) {
                    if (onReply != null) DropdownMenuItem(
                        text = { Text("Reply") }, onClick = { options = false; onReply() },
                        leadingIcon = { Icon(Icons.AutoMirrored.Rounded.Reply, null) },
                    )
                    if (m.isOwn) DropdownMenuItem(
                        text = { Text("Unsend", color = LocalPalette.current.danger) }, onClick = { options = false; onUnsend() },
                        leadingIcon = { Icon(Icons.AutoMirrored.Rounded.Undo, null, tint = LocalPalette.current.danger) },
                    )
                }
            }
        }
        if (start != null) {
            TextButton({ whole = !whole }) { Text(if (whole) "Show less" else "Show all") }
        }
        Text(
            if (m.edited) "Edited · $time" else time,
            style = MaterialTheme.typography.labelSmall,
            color = LocalPalette.current.textMuted,
            modifier = Modifier.padding(start = 6.dp, end = 6.dp, top = 2.dp).clearAndSetSemantics {},
        )
        if (m.unconfirmedSender || backupNote) Text(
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

/** What a message says in one line, for the place where it's answered, after any warning. A photo stays unseen there. */
private fun ChatMessage.quote(restored: Boolean = false): String = listOfNotNull(
    "⚠ Sender not confirmed".takeIf { unconfirmedSender },
    "Restored from backup".takeIf { restored && !unconfirmedSender },
    "Edited".takeIf { edited },
    if (photo != null) "Photo" else body.take(200).replace('\n', ' '),
).joinToString(" · ")

private fun Answered.who(theirName: String) = if (message?.isOwn == true) "You" else theirName
/** Under a restored [reply] the note about the backup is there already; a new one would hide where the quote is from. */
private fun Answered.text(reply: ChatMessage) = message?.let { it.quote(restored = it.fromBackup && !it.removed && !reply.fromBackup) } ?: "Earlier message"

/** Above a reply: the message it answers, as this chat shows it now. */
@Composable
private fun Quote(answered: Answered, theirName: String, reply: ChatMessage) {
    val palette = LocalPalette.current
    Row(
        Modifier.widthIn(max = 270.dp).padding(start = 6.dp, end = 6.dp, bottom = 3.dp).height(IntrinsicSize.Min).clearAndSetSemantics {},
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(Modifier.width(3.dp).fillMaxHeight().background(palette.accent.copy(alpha = 0.6f), CircleShape))
        Column(Modifier.weight(1f, fill = false), horizontalAlignment = Alignment.Start) {
            // Nothing is left to check of one that was removed, so it doesn't say whose it was.
            if (answered.message?.removed == false) Text(
                answered.who(theirName), style = MaterialTheme.typography.labelSmall, color = palette.text, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            Text(
                answered.text(reply), color = palette.textMuted, maxLines = 2, overflow = TextOverflow.Ellipsis,
                style = MaterialTheme.typography.bodySmall.let { if (answered.message?.removed != false) it.copy(fontStyle = FontStyle.Italic) else it },
            )
        }
    }
}

@Composable
private fun BubbleBody(
    match: Match, m: ChatMessage, shown: String, onShowPhoto: () -> Unit, onOpenPhoto: (ChatPhoto) -> Unit, onReport: () -> Unit,
    /** Held down, and what screen readers call that. */
    onHold: (() -> Unit)?, holdLabel: String, onRetry: () -> Unit,
) {
    val palette = LocalPalette.current
    val shape = RoundedCornerShape(
        topStart = 18.dp, topEnd = 18.dp,
        bottomStart = if (m.isOwn) 18.dp else 6.dp, bottomEnd = if (m.isOwn) 6.dp else 18.dp,
    )
    Row(Modifier.fillMaxWidth(), horizontalArrangement = if (m.isOwn) Arrangement.End else Arrangement.Start) {
        if (m.removed) {
            Text(
                m.body, color = palette.textMuted,
                style = MaterialTheme.typography.bodyMedium.copy(fontStyle = FontStyle.Italic),
                modifier = Modifier.widthIn(max = 290.dp).border(1.dp, palette.line, shape).padding(horizontal = 16.dp, vertical = 10.dp),
            )
            return@Row
        }
        if (m.photo != null && !m.undecryptable) {
            if (m.coversPhoto && !PhotoMemory.isShown(match, m)) CoveredPhoto(m.photo, shape, onShowPhoto, onHold, holdLabel, onReport.takeIf { !m.isOwn })
            else PhotoBubble(m, m.photo, shape, onOpen = { onOpenPhoto(m.photo) }, onHold = onHold, holdLabel = holdLabel, onRetry = onRetry)
            return@Row
        }
        val text = if (m.undecryptable) "🔒 Waiting for this message's key…" else shown
        val style = MaterialTheme.typography.bodyLarge.let { if (m.undecryptable) it.copy(fontStyle = FontStyle.Italic) else it }
        if (m.isOwn) {
            // A failed message is tapped to try again.
            val taps = if (m.failed) Modifier.bubbleTaps("Try sending again", Role.Button, onRetry, onHold, holdLabel) else Modifier.bubbleHold(onHold, holdLabel)
            Box(
                Modifier.widthIn(max = 290.dp).clip(shape)
                    .background(palette.accent)
                    .then(taps)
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
                modifier = Modifier.widthIn(max = 290.dp).clip(shape).background(palette.raised).bubbleHold(onHold, holdLabel).padding(horizontal = 16.dp, vertical = 12.dp),
            )
        }
    }
}

/** Tapped, or (with [onHold]) held down. Screen readers offer both by name. */
private fun Modifier.bubbleTaps(label: String, role: Role, onClick: () -> Unit, onHold: (() -> Unit)?, holdLabel: String) =
    combinedClickable(role = role, onClickLabel = label, onLongClickLabel = holdLabel.takeIf { onHold != null }, onLongClick = onHold, onClick = onClick)

/** Only held down: a plain message does nothing when it's tapped, so it isn't announced as a button. */
@Composable
private fun Modifier.bubbleHold(onHold: (() -> Unit)?, label: String): Modifier {
    if (onHold == null) return this
    val haptics = LocalHapticFeedback.current
    val hold by rememberUpdatedState(onHold)
    return pointerInput(Unit) {
        detectTapGestures(onLongPress = { haptics.performHapticFeedback(HapticFeedbackType.LongPress); hold() })
    }.semantics { onLongClick(label) { hold(); true } }
}

/** At the top of every chat: an ID check is optional and says little about someone, so say how to stay safe. */
@Composable
private fun SafetyNote(idChecked: Boolean, words: ContactWords) {
    val palette = LocalPalette.current
    Panel(Modifier.fillMaxWidth().padding(bottom = 14.dp), shape = RoundedCornerShape(16.dp)) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("Stay safe", style = MaterialTheme.typography.labelLarge, color = palette.text)
            Text(
                (if (idChecked) "${words.idNote} " else "Vindhu hasn't checked who this person is. ") +
                    "${words.safety} Be careful if someone soon asks you to chat on another app. Meet in a public place or with family.",
                style = MaterialTheme.typography.bodySmall,
                color = palette.textMuted,
            )
        }
    }
}

/** The line under one of my messages that isn't sent (yet); null once it is. */
private fun sendStatus(m: ChatMessage): String? = when {
    m.removing -> "Removing…"
    m.identityChanged -> "Held · not sent"
    m.failed -> "Not sent · tap to retry, hold to delete"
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

    /**
     * Photos from the other person that were tapped to be seen, each with its message: the same photo in another
     * message is covered again. Until then each one is covered; see [CoveredPhoto].
     */
    private val shown = mutableStateMapOf<Pair<String, ChatPhoto>, Unit>()

    /** The match whose report is open, and the messages it was opened with. */
    var reportable: Pair<String, List<ChatMessage>>? = null

    fun isShown(match: Match, m: ChatMessage) = m.photo != null && key(match, m) to m.photo in shown
    fun show(match: Match, m: ChatMessage) { m.photo?.let { shown[key(match, m) to it] = Unit } }

    /**
     * Which photos each message had (a modified app can change one), also once its chat is closed: a message
     * that was taken back doesn't say.
     */
    private val byMessage = HashMap<String, Set<ChatPhoto>>()
    private fun key(match: Match, m: ChatMessage) = "${match.id} ${m.isOwn} ${m.timestamp}"

    fun seen(match: Match, m: ChatMessage) { m.photo?.let { byMessage[key(match, m)] = byMessage[key(match, m)].orEmpty() + it } }

    /** The photos [m] had, now forgotten. */
    fun takenBack(match: Match, m: ChatMessage): Set<ChatPhoto> =
        byMessage.remove(key(match, m)).orEmpty().onEach { gone += it.source; forget(it) }

    /** Taken back, maybe while it was still being decrypted: these aren't kept any more. */
    private val gone = HashSet<String>()
    fun keep(photo: ChatPhoto, key: String, image: ImageBitmap) { if (photo.source !in gone) cache.put(key, image) }

    fun forget(photo: ChatPhoto) {
        shown.keys.filter { it.second == photo }.forEach(shown::remove)
        listOfNotNull(photo.source, photo.thumbnail).forEach(cache::remove)
    }

    operator fun get(key: String): ImageBitmap? = cache.get(key)

    /** On sign-out, account deletion and account switch: no decrypted photo outlives the session. */
    fun clear() {
        cache.evictAll()
        shown.clear()
        byMessage.clear()
        reportable = null
        gone.clear()
    }
}

/** Loads a chat photo (or its thumbnail), decrypting it on the phone. Null while loading; [failed] if it can't be. */
@Composable
private fun rememberChatPhoto(photo: ChatPhoto, thumbnail: Boolean): LoadedPhoto {
    val container = LocalContainer.current
    val key = if (thumbnail) photo.thumbnail ?: photo.source else photo.source
    var image by remember(key) { mutableStateOf(PhotoMemory[key]) }
    var failed by remember(key) { mutableStateOf(false) }
    var attempt by remember(key) { mutableIntStateOf(0) }
    LaunchedEffect(key, attempt) {
        if (image != null) return@LaunchedEffect
        failed = false
        val decoded = runCatching {
            val bytes = container.chat.photoBytes(photo, thumbnail)
            // One at a time: several large ones at once could need too much memory.
            decoding.withLock { withContext(Dispatchers.Default) { decodeScaled(bytes)?.asImageBitmap() } }
        }.getOrNull()
        if (decoded != null) {
            PhotoMemory.keep(photo, key, decoded)
            image = decoded
        } else {
            failed = true
        }
    }
    return LoadedPhoto(image, failed) { attempt++ }
}

private data class LoadedPhoto(val image: ImageBitmap?, val failed: Boolean, val retry: () -> Unit)

/** Longest side a received photo is decoded at: a full-size one from another app could need over 100 MB. */
private const val PHOTO_DECODE_MAX_PX = 2048
/** A received photo with more pixels than this, or a longer side, isn't opened. Vindhu sends at most 1600 by 1600. */
private const val PHOTO_MAX_PIXELS = 16_000_000L
private const val PHOTO_MAX_SIDE = 8192
private val decoding = Mutex()

internal fun decodeScaled(bytes: ByteArray): android.graphics.Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    // A small file can hold a picture so large that opening it stops the app.
    if (bounds.outWidth.toLong() * bounds.outHeight > PHOTO_MAX_PIXELS || maxOf(bounds.outWidth, bounds.outHeight) > PHOTO_MAX_SIDE) return null
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / sample > PHOTO_DECODE_MAX_PX) sample *= 2
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
}

/** Keeps the photo's shape, within sensible limits, so very tall or wide photos don't take over the chat. */
private val ChatPhoto.bubbleRatio: Float
    get() = if (width > 0 && height > 0) (width.toFloat() / height).coerceIn(0.6f, 1.8f) else 1f

/**
 * A photo from the other person (or one of mine that may not be), before it's tapped: nobody should see one
 * they didn't choose to open.
 * It isn't downloaded or decrypted until then, and can be reported without being seen.
 */
@Composable
private fun CoveredPhoto(photo: ChatPhoto, shape: RoundedCornerShape, onShow: () -> Unit, onHold: (() -> Unit)?, holdLabel: String, onReport: (() -> Unit)?) {
    val palette = LocalPalette.current
    // Without the Report row the picture gets that room: it's as high as the photo will be.
    val reportHeight = if (onReport == null) 0.dp else 48.dp
    Column(Modifier.width(240.dp).clip(shape).background(palette.raised)) {
        Column(
            Modifier.fillMaxWidth()
                .heightIn(min = maxOf(240.dp / photo.bubbleRatio - reportHeight, 96.dp))
                .bubbleTaps("Show photo", Role.Button, onShow, onHold, holdLabel)
                .padding(12.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Icon(Icons.Rounded.VisibilityOff, null, tint = palette.textMuted, modifier = Modifier.size(28.dp))
            Spacer(Modifier.height(6.dp))
            Text("Hidden photo", color = palette.text, style = MaterialTheme.typography.titleSmall)
            Text("Tap to view", color = palette.textMuted, style = MaterialTheme.typography.bodySmall)
        }
        if (onReport == null) return@Column
        HorizontalDivider(color = palette.line)
        Row(
            Modifier.fillMaxWidth().heightIn(min = reportHeight).clickable(role = Role.Button, onClick = onReport),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.Center,
        ) {
            Icon(Icons.Rounded.Flag, null, tint = palette.textMuted, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(6.dp))
            Text("Report", color = palette.textMuted, style = MaterialTheme.typography.labelLarge)
        }
    }
}

@Composable
private fun PhotoBubble(m: ChatMessage, photo: ChatPhoto, shape: RoundedCornerShape, onOpen: () -> Unit, onHold: (() -> Unit)?, holdLabel: String, onRetry: () -> Unit) {
    val palette = LocalPalette.current
    val (image, failed, loadAgain) = rememberChatPhoto(photo, thumbnail = true)
    val tap = when {
        m.isOwn && m.failed -> Modifier.bubbleTaps("Try sending again", Role.Button, onRetry, onHold, holdLabel)
        image == null && failed -> Modifier.bubbleTaps("Try again", Role.Button, loadAgain, onHold, holdLabel)
        image != null -> Modifier.bubbleTaps("Open photo", Role.Image, onOpen, onHold, holdLabel)
        else -> Modifier.bubbleHold(onHold, holdLabel)
    }
    Box(
        Modifier.width(240.dp).aspectRatio(photo.bubbleRatio).clip(shape)
            .background(if (m.isOwn) palette.accent else palette.raised)
            .then(tap),
        contentAlignment = Alignment.Center,
    ) {
        when {
            image != null -> Image(image, "Photo", Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            failed -> Column(horizontalAlignment = Alignment.CenterHorizontally) {
                val tint = if (m.isOwn) palette.onAccent else palette.textMuted
                Icon(Icons.Rounded.BrokenImage, "Photo couldn't be opened", tint = tint)
                Text("Tap to try again", color = tint, style = MaterialTheme.typography.bodySmall)
            }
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
    val shown = full ?: thumb
    val picture by rememberUpdatedState(shown)
    Box(
        Modifier.fillMaxSize().background(Color.Black)
            // Swallows taps so nothing behind the viewer reacts.
            .pointerInput(Unit) { detectTapGestures(onDoubleTap = { scale = 1f; offset = Offset.Zero }) }
            .pointerInput(Unit) {
                detectTransformGestures { _, pan, zoom, _ ->
                    scale = (scale * zoom).coerceIn(1f, 5f)
                    // Not further than the photo's own edges, so it can't be dragged off the screen.
                    val image = picture
                    val fit = if (image == null) 0f else minOf(size.width / image.width.toFloat(), size.height / image.height.toFloat())
                    val x = (((image?.width ?: 0) * fit * scale - size.width) / 2).coerceAtLeast(0f)
                    val y = (((image?.height ?: 0) * fit * scale - size.height) / 2).coerceAtLeast(0f)
                    offset = Offset((offset.x + pan.x).coerceIn(-x, x), (offset.y + pan.y).coerceIn(-y, y))
                }
            },
        contentAlignment = Alignment.Center,
    ) {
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
        )
    }
}

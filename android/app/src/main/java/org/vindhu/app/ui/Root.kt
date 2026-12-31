package org.vindhu.app.ui

import androidx.compose.material.icons.rounded.WavingHand
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.ChatBubble
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.foundation.layout.statusBarsPadding
import kotlinx.serialization.json.Json
import org.vindhu.app.ui.components.ErrorRetry
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState
import org.vindhu.app.AppContainer
import org.vindhu.app.data.Match
import org.vindhu.app.ui.components.AnimatedLogo
import org.vindhu.app.ui.glass.AppBackground
import org.vindhu.app.ui.glass.LocalHazeState
import org.vindhu.app.ui.screens.ChatScreen
import org.vindhu.app.ui.screens.ChatsScreen
import org.vindhu.app.ui.screens.DiscoverScreen
import org.vindhu.app.ui.screens.FeedbackScreen
import org.vindhu.app.ui.screens.GetVerifiedScreen
import org.vindhu.app.ui.screens.IdCheckScreen
import org.vindhu.app.ui.screens.LocalGetBadge
import org.vindhu.app.ui.screens.WhatsNewSheet
import org.vindhu.app.ui.screens.InterestsScreen
import org.vindhu.app.ui.screens.MeScreen
import org.vindhu.app.ui.screens.ProfileEditScreen
import org.vindhu.app.ui.screens.SecurityScreen
import org.vindhu.app.ui.screens.SignInScreen
import org.vindhu.app.ui.screens.WelcomeScreen
import org.vindhu.app.ui.theme.LocalPalette
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.delay
import org.vindhu.app.ui.screens.BackupPrompts
import org.vindhu.app.ui.screens.BlockedScreen
import org.vindhu.app.ui.screens.DiscoverMemory
import androidx.compose.ui.window.Dialog
import androidx.compose.material3.CircularProgressIndicator
import org.vindhu.app.ui.glass.Panel
import androidx.compose.foundation.layout.Spacer
import org.vindhu.app.data.Profile
import org.vindhu.app.data.friendshipUnanswered
import androidx.activity.compose.LocalActivity
import androidx.lifecycle.compose.LifecycleEventEffect
import org.vindhu.app.data.InterestBox
import org.vindhu.app.chat.VerificationState
import androidx.compose.runtime.key
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import org.vindhu.app.ui.components.NoticeHost

val LocalContainer = staticCompositionLocalOf<AppContainer> { error("No container") }

enum class Tab(val label: String, val icon: ImageVector) {
    Discover("Discover", Icons.Rounded.AutoAwesome),
    Interests("Interests", Icons.Rounded.Favorite),
    Chats("Chats", Icons.Rounded.ChatBubble),
    Me("Me", Icons.Rounded.Person),
}

private sealed interface Overlay {
    data class Chat(val match: Match) : Overlay
    data object EditProfile : Overlay
    /** Edit profile, opened at its optional answers. */
    data object AddMore : Overlay
    data object Security : Overlay
    data object Blocked : Overlay
    data object IdCheck : Overlay
    data object Feedback : Overlay
}

@Composable
fun VindhuRoot(vm: AppViewModel) {
    // Two capture layers: the page colour (behind everything) and the screen content.
    // Floating glass buttons refract the page; the tab bar refracts both.
    val backdrop = rememberHazeState()

    CompositionLocalProvider(LocalContainer provides vm.container, LocalHazeState provides backdrop) {
        Box(Modifier.fillMaxSize()) {
            AppBackground(Modifier.fillMaxSize().hazeSource(backdrop))

            when (val s = vm.state) {
                AppState.Loading -> Unit
                is AppState.CantConnect -> Box(
                    Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding(),
                    contentAlignment = Alignment.Center,
                ) {
                    ErrorRetry(s.message, onRetry = vm::retry)
                }
                AppState.SignedOut -> SignedOutFlow(vm)
                is AppState.NeedsTerms -> org.vindhu.app.ui.screens.TermsScreen(
                    onAgree = vm::acceptTerms,
                    onSignOut = { vm.signOut() },
                    onDeleteAccount = vm::deleteAccount,
                )
                // Keyed by account: Android may bring back what was saved before the app was closed.
                AppState.NeedsProfile -> key(vm.userId) {
                    ProfileEditScreen(
                        existing = null, onSaved = vm::onProfileSaved, onBack = null,
                        onSignOut = { vm.signOut() }, onDeleteAccount = vm::deleteAccount,
                    )
                }
                is AppState.Ready -> key(vm.userId) {
                    if (vm.offeringIdCheck) {
                        GetVerifiedFlow(vm, s.me)
                    } else {
                        CompositionLocalProvider(LocalMyGender provides s.me.gender) { MainScaffold(vm, s) }
                        // Over every screen, so a match's verification request shows wherever you are.
                        org.vindhu.app.ui.screens.VerificationOverlay(vm.container.chat)
                        org.vindhu.app.ui.screens.NotificationDialogs()
                    }
                }
            }

            // While the app starts (checking the saved session, maybe over a slow connection): the flower
            // opens and then beats. Android 12+ shows its empty circle as the launch splash first.
            AnimatedVisibility(
                visible = vm.state == AppState.Loading,
                // Back here after signing out or deleting the account: that's usually over before it would open.
                enter = fadeIn(tween(300, delayMillis = 500)),
                exit = fadeOut(tween(300)) + scaleOut(tween(300), targetScale = 1.12f),
            ) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { AnimatedLogo() }
            }

            // The answer can take a few seconds, and nothing else should be tapped meanwhile.
            if (vm.deleting) {
                Dialog(onDismissRequest = {}) {
                    Panel {
                        Row(Modifier.padding(24.dp), verticalAlignment = Alignment.CenterVertically) {
                            CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.5.dp)
                            Spacer(Modifier.width(16.dp))
                            Text("Deleting your account…", color = LocalPalette.current.text)
                        }
                    }
                }
            }

            vm.error?.let { msg ->
                AlertDialog(
                    onDismissRequest = { vm.error = null },
                    confirmButton = { TextButton(onClick = { vm.error = null }) { Text("OK") } },
                    text = { Text(msg) },
                )
            }
        }
    }
}

@Composable
private fun SignedOutFlow(vm: AppViewModel) {
    var signingIn by rememberSaveable { mutableStateOf(vm.openSignIn) }
    LaunchedEffect(vm.openSignIn) {
        if (vm.openSignIn) {
            signingIn = true
            vm.openSignIn = false
        }
    }
    BackHandler(signingIn) { signingIn = false }
    AnimatedContent(signingIn, transitionSpec = { fadeIn() togetherWith fadeOut() }, label = "signin") { s ->
        if (s) {
            SignInScreen(onBack = { signingIn = false }, onSignedIn = vm::onSignedIn)
        } else {
            WelcomeScreen(onPhone = { signingIn = true })
        }
    }
}

/** Right after sign-up: the offer of a badge, and the check itself if they want it now. */
@Composable
private fun GetVerifiedFlow(vm: AppViewModel, me: Profile) {
    val close = { if (me.idChecked) vm.idCheckOfferDone() else vm.checkFromOffer(false) }
    BackHandler { if (vm.checkingFromOffer) close() else vm.idCheckOfferDone() }
    if (vm.checkingFromOffer) {
        IdCheckScreen(vm.idCheck, me.displayName, checked = me.idChecked, onChecked = vm::reloadProfile, onBack = close, refresh = vm::refreshIdCheck)
    } else {
        GetVerifiedScreen(vm.idCheck, onStart = { vm.checkFromOffer(true) }, onSkip = vm::idCheckOfferDone)
    }
}

@Composable
private fun MainScaffold(vm: AppViewModel, ready: AppState.Ready) {
    val palette = LocalPalette.current
    val initialTab = when (vm.demoStart) {
        DemoStart.Interests -> Tab.Interests
        DemoStart.Chats, DemoStart.Chat, DemoStart.Photo, DemoStart.Verify -> Tab.Chats
        DemoStart.Me, DemoStart.IdCheck, DemoStart.Feedback -> Tab.Me
        else -> Tab.Discover
    }
    // Saved with the activity, so rotating keeps the open chat or Edit profile on screen.
    var tab by rememberSaveable { mutableStateOf(initialTab) }
    var overlay by rememberSaveable(stateSaver = OverlaySaver) { 
        mutableStateOf<Overlay?>(when (vm.demoStart) { DemoStart.IdCheck -> Overlay.IdCheck; DemoStart.Feedback -> Overlay.Feedback; else -> null })
    }
    val me = ready.me
    // Which chat a demo launch opens, if any.
    var openChat by rememberSaveable {
        mutableStateOf(
            when (vm.demoStart) {
                DemoStart.Chat, DemoStart.Verify -> 0
                DemoStart.Photo -> 1
                else -> null
            },
        )
    }
    var confirmSignOut by rememberSaveable { mutableStateOf(false) }
    // Left the app, not just turned it or changed its theme.
    val activity = LocalActivity.current
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { if (activity?.isChangingConfigurations != true) vm.friendsAsked = false }

    val chat = vm.container.chat
    val repo = vm.container.repository
    // Chat gets ready on its own while the app is open, so the other person can write before a chat is opened here.
    var matchedNow by remember { mutableIntStateOf(0) }
    // Someone's interest waits for an answer: a dot on the tab.
    var waiting by remember { mutableStateOf(false) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(chat, matchedNow, me.friends) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                try {
                    runCatching { waiting = repo.interests(InterestBox.Received).isNotEmpty() }
                    chat.prepare(repo.matches())
                } catch (e: Exception) {
                    // Tried again in a minute; the screens show what's wrong when it matters.
                    if (e is kotlinx.coroutines.CancellationException) throw e
                }
                delay(60_000)
            }
        }
    }
    val unread by chat.unread.collectAsState()
    val discover = remember { DiscoverMemory() }
    // Messages, their Undo and what was tapped outlive the tab they came from: Undo is the only way back from a decline.
    val notices = remember { SnackbarHostState() }
    val work = rememberCoroutineScope()
    // Goes up when an interest came back while its list wasn't open, so that list loads again.
    var broughtBack by remember { mutableIntStateOf(0) }
    val meScroll = rememberScrollState()
    // Asked once each time the app is opened, not in every chat.
    var restoreDismissed by rememberSaveable { mutableStateOf(false) }
    var newStartDismissed by rememberSaveable { mutableStateOf(false) }
    // One thing at a time: when the app opens with the question about notifications, What's new waits for the next time.
    val askedFirst = rememberSaveable { vm.container.notifications.asking.value }

    // Back goes to Discover before it leaves the app.
    BackHandler(overlay == null && tab != Tab.Discover) { tab = Tab.Discover }
    BackHandler(overlay != null) { overlay = null }

    when (val o = overlay) {
        is Overlay.Chat -> {
            ChatScreen(
                o.match,
                onBack = { overlay = null },
                // They can be in Discover again, or (blocked) no longer.
                onLeftMatch = discover::reset,
                autoVerify = vm.demoStart == DemoStart.Verify,
                onSignInAgain = vm::signInAgain,
            )
            // Offer to save a new recovery key, or ask for it on a new phone.
            BackupPrompts(
                chat,
                restoreDismissed,
                onRestoreDismissed = { restoreDismissed = true },
                newStartDismissed,
                onNewStartDismissed = { newStartDismissed = true },
            )
            return
        }
        Overlay.EditProfile, Overlay.AddMore -> {
            ProfileEditScreen(existing = me, onSaved = {
                // Other people from now on.
                if (it.friends != me.friends) discover.startOver()
                vm.onProfileSaved(it)
                overlay = null
            }, onBack = { overlay = null }, startAtMore = o == Overlay.AddMore)
            return
        }
        Overlay.Security -> {
            SecurityScreen(onBack = { overlay = null }, idChecks = vm.idCheck != null || me.idChecked)
            return
        }
        Overlay.Blocked -> {
            BlockedScreen(onBack = { overlay = null }, onUnblocked = discover::reset)
            return
        }
        Overlay.IdCheck -> {
            IdCheckScreen(vm.idCheck, me.displayName, checked = me.idChecked, onChecked = vm::reloadProfile, onBack = { overlay = null }, refresh = vm::refreshIdCheck)
            return
        }
        Overlay.Feedback -> {
            FeedbackScreen(onBack = { overlay = null })
            return
        }
        null -> Unit
    }

    // From someone's profile: on top of it, so that Back leads there again.
    var gettingBadge by rememberSaveable { mutableStateOf(false) }

    Box(Modifier.fillMaxSize()) {
        // Under "Verified" on someone's profile. Null when there's nothing to offer.
        val getBadge = if (vm.idCheck?.left == true && !me.idChecked) ({ gettingBadge = true }) else null
        CompositionLocalProvider(LocalGetBadge provides getBadge) { Box(Modifier.fillMaxSize()) {
            AnimatedContent(tab, transitionSpec = { fadeIn() togetherWith fadeOut() }, label = "tab") { t ->
                when (t) {
                    Tab.Discover -> DiscoverScreen(
                        discover, notices, work, myGender = me.gender, onBreak = me.paused == true, checkedOnly = me.checkedOnly == true, friends = me.friends == true, openFirst = vm.demoStart == DemoStart.Detail,
                        onMatch = { matchedNow++ },
                    )
                    Tab.Interests -> InterestsScreen(
                        notices, work,
                        friends = me.friends == true,
                        reload = broughtBack,
                        onBroughtBack = { broughtBack++ },
                        onMatched = { matchedNow++; tab = Tab.Chats },
                        onAnswered = discover::remove,
                        onMatch = { matchedNow++ },
                        onUnstarred = discover::unstar,
                        onWithdrawn = discover::reset,
                        onWaiting = { waiting = it },
                    )
                    Tab.Chats -> ChatsScreen(
                        friends = me.friends == true,
                        onOpen = { overlay = Overlay.Chat(it) },
                        autoOpen = openChat,
                        onAutoOpened = { openChat = null },
                    )
                    Tab.Me -> MeScreen(
                        me = me,
                        scroll = meScroll,
                        changingBreak = vm.changingBreak,
                        onBreak = vm::setPaused,
                        idCheckOffered = vm.idCheck != null,
                        onIdCheck = { overlay = Overlay.IdCheck },
                        onOpened = vm::refreshIdCheck,
                        changingCheckedOnly = vm.changingCheckedOnly,
                        onCheckedOnly = { vm.setCheckedOnly(it, onChanged = discover::reset) },
                        onEdit = { overlay = Overlay.EditProfile },
                        onAddMore = { overlay = Overlay.AddMore },
                        onSecurity = { overlay = Overlay.Security },
                        onBlocked = { overlay = Overlay.Blocked },
                        onFeedback = { overlay = Overlay.Feedback },
                        // Leaving the demo loses nothing; a real sign-out asks first.
                        onSignOut = { if (vm.container.demo) vm.signOut() else confirmSignOut = true },
                        onDelete = vm::deleteAccount,
                    )
                }
            }
        } }
        // Content fades into the page just above the bar, so cards dissolve instead of being cut by it.
        Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth()) {
            Box(Modifier.fillMaxWidth().height(16.dp).background(Brush.verticalGradient(listOf(Color.Transparent, palette.base))))
            Box(Modifier.fillMaxWidth().background(palette.base).navigationBarsPadding().height(76.dp))
        }
        TabBar(
            selected = tab,
            friends = me.friends == true,
            onSelect = { tab = it },
            dots = buildMap {
                if (waiting) put(Tab.Interests, "waiting for your answer")
                if (unread.isNotEmpty()) put(Tab.Chats, "new messages")
            },
            modifier = Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 10.dp),
        )
        // Discover and Interests show them themselves, below or on an open profile.
        if (tab == Tab.Chats || tab == Tab.Me) NoticeHost(notices, Modifier.align(Alignment.TopCenter))
    }

    if (gettingBadge) {
        org.vindhu.app.ui.screens.FullScreenPage({ gettingBadge = false }) {
            IdCheckScreen(vm.idCheck, me.displayName, checked = me.idChecked, onChecked = vm::reloadProfile, onBack = { gettingBadge = false }, refresh = vm::refreshIdCheck)
        }
    }

    // They chose friendship when it still meant the opposite gender. Until they answer, nothing changes for them.
    if (me.friendshipUnanswered && !vm.friendsAsked && !vm.keepingFriendship && !gettingBadge) {
        val them = if (me.gender == "female") "women" else "men"
        AlertDialog(
            onDismissRequest = { vm.friendsAsked = true },
            title = { Text("Friendship has changed") },
            text = {
                // Longer than a small screen at the largest text sizes.
                Text(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    text = "You chose Friendship. It's now with your own gender: you'll see other $them looking for friends, and they'll see you. People state their own gender, so look for the Verified badge. " +
                        "Your matches and chats stay. Interests nobody has answered yet are hidden.\n\nLooking for someone to marry? Change your answer instead.",
                )
            },
            confirmButton = {
                TextButton({ vm.friendsAsked = true; vm.keepFriendship(onChanged = discover::startOver) }) { Text("Keep Friendship") }
            },
            dismissButton = { TextButton({ vm.friendsAsked = true; overlay = Overlay.EditProfile }) { Text("Change it") } },
        )
    }

    val checking by chat.verification.collectAsState()
    if (vm.whatsNew && !askedFirst && !me.friendshipUnanswered && !gettingBadge && checking is VerificationState.Idle) {
        LaunchedEffect(Unit) { vm.whatsNewShown() }
        WhatsNewSheet(vm::whatsNewRead)
    }

    if (confirmSignOut) {
        AlertDialog(
            onDismissRequest = { confirmSignOut = false },
            title = { Text("Sign out?") },
            text = { Text("Your chats stay on this phone if you sign in again with the same email. If someone else signs in here, they're removed.") },
            confirmButton = { TextButton({ confirmSignOut = false; vm.signOut() }) { Text("Sign out") } },
            dismissButton = { TextButton({ confirmSignOut = false }) { Text("Cancel") } },
        )
    }
}

/**
 * Room to leave under a tab's content so that the tab bar doesn't cover its end. The bar sits above the
 * phone's own navigation, which is twice as high with three buttons as with gestures.
 */
@Composable
internal fun underTabBar(space: Dp): Dp = space + WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()

private val overlayJson = Json { ignoreUnknownKeys = true }

/** Saves the open screen as text (a chat keeps its match), so it survives rotation and process death. */
/** Keeps a person (a report being written about them) when Android closes the app in the background. */
internal val ProfileSaver = Saver<Profile?, String>(
    save = { p -> p?.let { overlayJson.encodeToString(Profile.serializer(), it) } ?: "" },
    restore = { s -> if (s.isEmpty()) null else runCatching { overlayJson.decodeFromString(Profile.serializer(), s) }.getOrNull() },
)

private val OverlaySaver = Saver<Overlay?, String>(
    save = { o ->
        when (o) {
            is Overlay.Chat -> "chat:" + overlayJson.encodeToString(Match.serializer(), o.match)
            Overlay.EditProfile -> "edit"
            Overlay.AddMore -> "more"
            Overlay.Security -> "security"
            Overlay.Blocked -> "blocked"
            Overlay.IdCheck -> "idcheck"
            Overlay.Feedback -> "feedback"
            null -> ""
        }
    },
    restore = { s ->
        when {
            s.startsWith("chat:") -> runCatching { Overlay.Chat(overlayJson.decodeFromString(Match.serializer(), s.removePrefix("chat:"))) }.getOrNull()
            s == "edit" -> Overlay.EditProfile
            s == "more" -> Overlay.AddMore
            s == "security" -> Overlay.Security
            s == "blocked" -> Overlay.Blocked
            s == "idcheck" -> Overlay.IdCheck
            s == "feedback" -> Overlay.Feedback
            else -> null
        }
    },
)

/**
 * Floating solid capsule with a lens that slides to the selected tab. Solid, not glass: Haze glass
 * refracts more than it blurs, so text scrolling underneath stayed readable through it.
 */
@Composable
private fun TabBar(selected: Tab, friends: Boolean, onSelect: (Tab) -> Unit, dots: Map<Tab, String>, modifier: Modifier = Modifier) {
    val palette = LocalPalette.current
    // Narrower on a very small screen, so the last tab isn't squeezed.
    val itemWidth = ((LocalConfiguration.current.screenWidthDp.dp - 34.dp) / Tab.entries.size).coerceAtMost(82.dp)
    // The tabs have a fixed width: with very large text the labels stop growing before they're cut off.
    val density = LocalDensity.current
    val labelDensity = Density(density.density, density.fontScale.coerceAtMost(1.3f))
    val lensX by animateDpAsState(
        targetValue = itemWidth * selected.ordinal,
        animationSpec = spring(dampingRatio = 0.72f, stiffness = Spring.StiffnessMediumLow),
        label = "lens",
    )
    // Light: white with a soft neutral shadow. Dark: one surface step up (raised), no shadow.
    val shadow = Color.Black.copy(alpha = 0.08f)
    Box(
        modifier.height(66.dp)
            .then(if (palette.isDark) Modifier else Modifier.shadow(8.dp, CircleShape, ambientColor = shadow, spotColor = shadow))
            .background(if (palette.isDark) palette.raised else palette.surface, CircleShape)
            .border(1.dp, palette.line, CircleShape),
    ) {
        BoxWithConstraints(Modifier.padding(5.dp).fillMaxHeight()) {
            Box(Modifier.offset(x = lensX).width(itemWidth).fillMaxHeight().background(palette.accentSoft, CircleShape))
            Row(Modifier.selectableGroup()) {
                Tab.entries.forEach { t ->
                    val active = t == selected
                    val dot = dots[t]
                    val label = if (t == Tab.Interests) ContactWords(friends).tab else t.label
                    Column(
                        Modifier
                            .width(itemWidth)
                            .fillMaxHeight()
                            .selectable(
                                selected = active,
                                interactionSource = remember { MutableInteractionSource() },
                                indication = null,
                                role = Role.Tab,
                            ) { onSelect(t) }
                            .semantics { if (dot != null) contentDescription = "$label, $dot" },
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = androidx.compose.foundation.layout.Arrangement.Center,
                    ) {
                        Box {
                            Icon(
                                if (t == Tab.Interests && friends) Icons.Rounded.WavingHand else t.icon,
                                contentDescription = null,
                                tint = if (active) palette.accent else palette.textMuted,
                                modifier = Modifier.size(22.dp),
                            )
                            if (dot != null) Box(Modifier.align(Alignment.TopEnd).offset(x = 4.dp, y = (-2).dp).size(9.dp).background(palette.accent, CircleShape))
                        }
                        CompositionLocalProvider(LocalDensity provides labelDensity) {
                            Text(
                                label,
                                style = MaterialTheme.typography.labelSmall,
                                color = if (active) palette.accent else palette.textMuted,
                                textAlign = TextAlign.Center,
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                    }
                }
            }
        }
    }
}

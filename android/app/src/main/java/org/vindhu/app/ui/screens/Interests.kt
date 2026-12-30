package org.vindhu.app.ui.screens

import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxHeight
import org.vindhu.app.data.Interest
import org.vindhu.app.ui.glass.ActionButton
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import org.vindhu.app.ui.LocalMyGender
import org.vindhu.app.ui.contactWords
import org.vindhu.app.ui.ContactWords
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material3.Icon
import androidx.compose.material3.SnackbarHostState
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.vindhu.app.data.InterestBox
import org.vindhu.app.data.Profile
import org.vindhu.app.data.place
import org.vindhu.app.data.userMessage
import org.vindhu.app.ui.underTabBar
import org.vindhu.app.ui.LocalContainer
import org.vindhu.app.ui.components.Avatar
import org.vindhu.app.ui.components.CenteredMessage
import org.vindhu.app.ui.components.ErrorRetry
import org.vindhu.app.ui.components.Loadable
import org.vindhu.app.ui.components.Loading
import org.vindhu.app.ui.components.ReloadOnReturn
import org.vindhu.app.ui.components.rememberLoader
import org.vindhu.app.ui.components.ScreenHeader
import org.vindhu.app.ui.glass.Panel
import org.vindhu.app.ui.glass.CircleButton
import org.vindhu.app.ui.theme.LocalPalette
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.TextButton
import org.vindhu.app.data.interestMessage
import org.vindhu.app.data.maritalLabel
import org.vindhu.app.ui.components.NoticeHost
import org.vindhu.app.ui.components.notice
import org.vindhu.app.data.isGone
import org.vindhu.app.ui.ProfileSaver
import kotlinx.coroutines.CoroutineScope
import java.util.concurrent.atomic.AtomicBoolean
import androidx.compose.runtime.DisposableEffect

/** One of the lists, and what was asked with the interests in it, by person. */
private class Listed(val people: List<Profile>, val questions: Map<String, String> = emptyMap())

private fun List<Interest>.listed() = Listed(map { it.profile }, mapNotNull { i -> i.question?.let { i.profile.id to it } }.toMap())

private enum class InterestTab(val label: String) { Received("Received"), Sent("Sent"), Favourites("Favourites") }

@Composable
fun InterestsScreen(
    /** Shared with the other tabs, and [scope] too, so Undo still works after changing tab. */
    snackbar: SnackbarHostState,
    scope: CoroutineScope,
    /** I'm looking for friends: so is everyone who asks me, or is asked. */
    friends: Boolean = false,
    /** Goes up when the list should be loaded again. */
    reload: Int = 0,
    /** An interest is waiting again, but this list was closed meanwhile. */
    onBroughtBack: () -> Unit = {},
    onMatched: () -> Unit,
    onAnswered: (String) -> Unit = {},
    onMatch: () -> Unit = onMatched,
    onUnstarred: (String) -> Unit = {},
    /** Someone may be back in Discover. */
    onWithdrawn: () -> Unit = {},
    /** Whether someone is waiting for an answer, as far as this list knows. */
    onWaiting: (Boolean) -> Unit = {},
) {
    val repo = LocalContainer.current.repository
    val palette = LocalPalette.current
    val words = ContactWords(friends)
    val myGender = LocalMyGender.current
    // False once this list is closed; what was tapped here may finish later.
    val open = remember { AtomicBoolean(true) }
    DisposableEffect(Unit) { onDispose { open.set(false) } }
    var tab by rememberSaveable { mutableStateOf(InterestTab.Received) }
    val loader = rememberLoader(tab, reload, friends) {
        when (tab) {
            InterestTab.Received -> repo.interests(InterestBox.Received).listed()
            InterestTab.Sent -> repo.interests(InterestBox.Sent).listed()
            InterestTab.Favourites -> Listed(repo.favorites())
        }
    }
    ReloadOnReturn(loader)
    // The loaded list, which then changes locally as people are accepted, declined or withdrawn.
    val rows = remember { mutableStateListOf<Profile>() }
    var questions by remember { mutableStateOf(emptyMap<String, String>()) }
    var openId by remember { mutableStateOf<String?>(null) }
    var asking by rememberSaveable(stateSaver = ProfileSaver) { mutableStateOf<Profile?>(null) }
    var reporting by rememberSaveable(stateSaver = ProfileSaver) { mutableStateOf<Profile?>(null) }
    var accepting by remember { mutableStateOf<Profile?>(null) }

    fun drop(p: Profile) {
        rows.removeAll { it.id == p.id }
        if (openId == p.id) openId = null
        if (tab == InterestTab.Received) onWaiting(rows.isNotEmpty())
    }
    /** The interest was answered or withdrawn while the list was open. They may be a match now, so Chats looks again. */
    suspend fun noLongerThere(p: Profile) {
        // A second tap while the first was still on its way.
        if (rows.none { it.id == p.id }) return
        drop(p)
        onMatch()
        snackbar.notice(words.gone)
    }
    fun accept(p: Profile) {
        scope.launch {
            runCatching { repo.accept(p.id) }
                .onSuccess {
                    drop(p)
                    onAnswered(p.id)
                    // Only takes you to Chats from here, not away from another tab.
                    if (open.get()) onMatched() else { onMatch(); snackbar.notice(words.matched) }
                }
                .onFailure { if (it.isGone) noLongerThere(p) else snackbar.notice(it.userMessage(words.notAccepted)) }
        }
    }
    fun decline(p: Profile) {
        val question = questions[p.id]
        scope.launch {
            runCatching { repo.decline(p.id) }
                .onSuccess {
                    val at = rows.indexOfFirst { it.id == p.id }
                    drop(p)
                    onAnswered(p.id)
                    if (!snackbar.notice("Declined ${p.displayName}.", "Undo")) return@onSuccess
                    runCatching { repo.undoDecline(p.id) }
                        .onSuccess {
                            onWaiting(true)
                            if (!open.get()) return@onSuccess onBroughtBack()
                            if (tab != InterestTab.Received || rows.any { it.id == p.id }) return@onSuccess
                            rows.add(at.coerceIn(0, rows.size), p)
                            // The list may have loaded without them meanwhile.
                            if (question != null) questions = questions + (p.id to question)
                        }
                        .onFailure { snackbar.notice("Couldn't undo that.") }
                }
                .onFailure { if (it.isGone) noLongerThere(p) else snackbar.notice(it.userMessage("Couldn't decline. Check your connection and try again.")) }
        }
    }
    fun withdraw(p: Profile) {
        scope.launch {
            runCatching { repo.withdrawInterest(p.id) }
                .onSuccess { drop(p); onWithdrawn(); snackbar.notice(words.withdrawn) }
                .onFailure { if (it.isGone) noLongerThere(p) else snackbar.notice(it.userMessage(words.notWithdrawn)) }
        }
    }
    val sending = repo.interestsOnTheirWay
    fun interest(p: Profile, question: String? = null) {
        // A second tap while the first is on its way.
        if (!sending.add(p.id)) return
        val between = ContactWords(friends = p.gender == myGender)
        scope.launch {
            runCatching { repo.sendInterest(p.id, question) }
                .onSuccess {
                    // Not another one opened meanwhile.
                    if (openId == p.id) openId = null
                    val at = rows.indexOfFirst { row -> row.id == p.id }
                    if (at >= 0) rows[at] = p.copy(contact = it.status)
                    sending.remove(p.id)
                    onAnswered(p.id)
                    if (it.status == "matched") onMatch()
                    snackbar.notice(if (it.status == "matched") between.matched else between.sent)
                }
                .onFailure { sending.remove(p.id); if (it.isGone) drop(p); snackbar.notice(it.interestMessage(between.tooMany)) }
        }
    }
    fun unfavourite(p: Profile) {
        scope.launch {
            runCatching { repo.setFavorite(p.id, false) }
                .onSuccess { drop(p); onUnstarred(p.id) }
                .onFailure { snackbar.notice(it.userMessage("Couldn't save that. Check your connection and try again.")) }
        }
    }
    fun block(p: Profile) {
        scope.launch {
            runCatching { repo.block(p.id) }
                .onSuccess { drop(p); onAnswered(p.id) }
                .onFailure { snackbar.notice(it.userMessage("Couldn't block. Try again.")) }
        }
    }
    // Among other people now: nobody from before stays open.
    var shownFriends by rememberSaveable { mutableStateOf(friends) }
    LaunchedEffect(friends) {
        // Only when it changes: what was open comes back when the screen is made again.
        if (friends == shownFriends) return@LaunchedEffect
        shownFriends = friends
        rows.clear()
        openId = null
        accepting = null
        asking = null
    }
    LaunchedEffect(loader.value) {
        loader.value?.let {
            rows.clear()
            rows.addAll(it.people)
            questions = it.questions
            if (tab == InterestTab.Received) onWaiting(it.people.isNotEmpty())
        }
    }

    Column(Modifier.fillMaxSize()) {
        ScreenHeader(
            words.tab,
            when (tab) {
                InterestTab.Received -> words.answerHint
                InterestTab.Sent -> "Waiting for their answer"
                InterestTab.Favourites -> "Only you can see who you star"
            },
        )
        Row(Modifier.padding(horizontal = 16.dp)) {
            Choices(InterestTab.entries.map { it.name to it.label }, tab.name) { tab = InterestTab.valueOf(it) }
        }
        val state = loader.state
        when {
            state is Loadable.Loading -> Loading()
            state is Loadable.Failed -> ErrorRetry(state.message, onRetry = loader::retry)
            rows.isEmpty() -> CenteredMessage(
                when (tab) {
                    InterestTab.Received -> words.noneReceived
                    InterestTab.Sent -> "Nothing pending"
                    InterestTab.Favourites -> "No favourites yet"
                },
                when (tab) {
                    InterestTab.Received -> words.aboutReceived
                    InterestTab.Sent -> words.aboutSent
                    InterestTab.Favourites -> "Tap the star on a profile to keep it here."
                },
            )
            else -> LazyColumn(
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 14.dp, bottom = underTabBar(100.dp)),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(rows, key = { it.id }) { p ->
                    Panel(
                        Modifier.fillMaxWidth().clickable(
                            remember { MutableInteractionSource() }, indication = null, role = Role.Button,
                            onClickLabel = "Open profile",
                        ) { openId = p.id },
                        shape = RoundedCornerShape(16.dp),
                    ) {
                        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Avatar(p.id, art = p.art, hue = p.artHue)
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f)) {
                                Text(p.displayName, style = MaterialTheme.typography.titleMedium.merge(ContentDirection), color = palette.text)
                                Text(listOf("${p.age}", p.place(), if (p.idChecked) "Verified" else "").filter { it.isNotBlank() }.joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = palette.textMuted)
                                if (tab == InterestTab.Received) {
                                    Text(p.statusLine(), style = MaterialTheme.typography.bodySmall, color = palette.textMuted)
                                }
                                contactWords(p).line(p.contact)?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = palette.accent) }
                                if (p.job.isNotBlank()) {
                                    Text(p.job, style = MaterialTheme.typography.bodySmall.merge(ContentDirection), color = palette.textMuted,
                                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                            }
                            Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, contentDescription = null, tint = palette.textMuted)
                        }
                        if (tab != InterestTab.Favourites) questions[p.id]?.let { QuestionNote(if (tab == InterestTab.Received) "${p.displayName} asks" else "You asked", it) }
                        if (tab == InterestTab.Received) {
                            Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                ActionButton("Decline", { decline(p) }, Modifier.weight(1f).fillMaxHeight().semantics { contentDescription = "Decline ${p.displayName}" })
                                ActionButton(words.accept, { accepting = p }, Modifier.weight(1f).fillMaxHeight().semantics { contentDescription = words.acceptLabel(p.displayName) }, prominent = true)
                            }
                        }
                        }
                    }
                }
            }
        }
    }
    Box(Modifier.fillMaxSize()) {
        if (openId == null) NoticeHost(snackbar, Modifier.align(Alignment.TopCenter))
    }

    rows.firstOrNull { it.id == openId }?.let { p ->
        when (tab) {
            InterestTab.Received -> ProfileDetail(
                p, onDismiss = { openId = null },
                onAccept = { accept(p) }, onDecline = { decline(p) }, asked = questions[p.id]?.let { "${p.displayName} asks" to it },
                onReport = { reporting = p }, onBlock = { block(p) }, notices = snackbar,
            )
            InterestTab.Sent -> ProfileDetail(
                p, onDismiss = { openId = null },
                onWithdraw = { withdraw(p) }, asked = questions[p.id]?.let { "You asked" to it },
                onReport = { reporting = p }, onBlock = { block(p) }, notices = snackbar,
            )
            InterestTab.Favourites -> ProfileDetail(
                p.copy(favorite = true), onDismiss = { openId = null },
                // Not to someone already asked or matched.
                // Nor a question to someone whose interest is waiting: that's a match at once.
                onInterest = if (p.contact == null) ({ if (p.askedMe) interest(p) else if (p.id !in sending) asking = p }) else null, onFavorite = { if (!it) unfavourite(p) },
                onReport = { reporting = p }, onBlock = { block(p) }, notices = snackbar,
            )
        }
    }

    asking?.let { p -> QuestionSheet(p, onDismiss = { asking = null }) { interest(p, it) } }

    // One tap makes a match, so say who it is and what they're looking for first.
    accepting?.let { p ->
        AlertDialog(
            onDismissRequest = { accepting = null },
            title = { Text(words.acceptTitle(p.displayName)) },
            text = {
                val who = listOf("${p.age}", p.place()).filter { it.isNotBlank() }.joinToString(", ")
                Text("$who. ${p.maritalLabel()}. ${seeking(p.lookingFor)}. ${if (p.idChecked) "Verified. " else ""}${words.accepted}")
            },
            confirmButton = { TextButton({ accepting = null; accept(p) }) { Text(words.accept) } },
            dismissButton = {
                TextButton({ accepting = null; openId = p.id }) { Text("See profile") }
                TextButton({ accepting = null }) { Text("Cancel") }
            },
        )
    }

    reporting?.let { p ->
        ReportDialog(p, onDismiss = { reporting = null }) { blocked, message ->
            reporting = null
            if (blocked) { drop(p); onAnswered(p.id) }
            scope.launch { snackbar.notice(message) }
        }
    }
}

/** Their status, and that they're looking for another wife when they are: worth knowing before accepting. */
private fun Profile.statusLine(): String =
    if (contact != "matched" && lookingFor in setOf("second_wife", "third_wife", "fourth_wife")) "${maritalLabel()} · ${seeking(lookingFor)}" else maritalLabel()

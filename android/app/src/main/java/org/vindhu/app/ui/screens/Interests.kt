package org.vindhu.app.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material3.Icon
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.ui.semantics.Role
import org.vindhu.app.data.ReportReason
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
import org.vindhu.app.ui.LocalContainer
import org.vindhu.app.ui.components.Avatar
import org.vindhu.app.ui.components.CenteredMessage
import org.vindhu.app.ui.components.ErrorRetry
import org.vindhu.app.ui.components.Loadable
import org.vindhu.app.ui.components.Loading
import org.vindhu.app.ui.components.rememberLoader
import org.vindhu.app.ui.components.ScreenHeader
import org.vindhu.app.ui.glass.Panel
import org.vindhu.app.ui.glass.CircleButton
import org.vindhu.app.ui.theme.LocalPalette

private enum class InterestTab(val label: String) { Received("Received"), Sent("Sent"), Favourites("Favourites") }

@Composable
fun InterestsScreen(onMatched: () -> Unit) {
    val repo = LocalContainer.current.repository
    val palette = LocalPalette.current
    val scope = rememberCoroutineScope()
    var tab by rememberSaveable { mutableStateOf(InterestTab.Received) }
    val loader = rememberLoader(tab) {
        when (tab) {
            InterestTab.Received -> repo.interests(InterestBox.Received).map { it.profile }
            InterestTab.Sent -> repo.interests(InterestBox.Sent).map { it.profile }
            InterestTab.Favourites -> repo.favorites()
        }
    }
    // The loaded list, which then changes locally as people are accepted, declined or withdrawn.
    val rows = remember { mutableStateListOf<Profile>() }
    var openId by remember { mutableStateOf<String?>(null) }
    val snackbar = remember { SnackbarHostState() }

    fun drop(p: Profile) {
        rows.removeAll { it.id == p.id }
        if (openId == p.id) openId = null
    }
    fun accept(p: Profile) {
        scope.launch { runCatching { repo.accept(p.id) }.onSuccess { drop(p); onMatched() } }
    }
    fun decline(p: Profile) {
        scope.launch { runCatching { repo.decline(p.id) }.onSuccess { drop(p) } }
    }
    fun withdraw(p: Profile) {
        scope.launch {
            runCatching { repo.withdrawInterest(p.id) }
                .onSuccess { drop(p); snackbar.showSnackbar("Interest withdrawn.") }
                .onFailure { snackbar.showSnackbar("Couldn't withdraw. Check your connection and try again.") }
        }
    }
    fun interest(p: Profile) {
        scope.launch {
            runCatching { repo.sendInterest(p.id) }
                .onSuccess {
                    openId = null
                    snackbar.showSnackbar(
                        if (it.status == "matched") "It's a match. Say salaam in Chats" else "Interest sent. If they feel the same, it's a match",
                    )
                }
                .onFailure { snackbar.showSnackbar("Couldn't send. Check your connection and try again.") }
        }
    }
    fun unfavourite(p: Profile) {
        scope.launch { runCatching { repo.setFavorite(p.id, false) }.onSuccess { drop(p) } }
    }
    fun block(p: Profile) {
        scope.launch {
            runCatching { repo.block(p.id) }
                .onSuccess { drop(p) }
                .onFailure { snackbar.showSnackbar(it.userMessage("Couldn't block. Try again.")) }
        }
    }
    fun report(p: Profile, reason: ReportReason) {
        scope.launch {
            runCatching { repo.report(p.id, reason, "", emptyList()) }
                .onSuccess { snackbar.showSnackbar("Thanks. Our team will review this profile.") }
                .onFailure { snackbar.showSnackbar(it.userMessage("Couldn't send your report. Try again.")) }
        }
    }

    LaunchedEffect(loader.value) {
        loader.value?.let { rows.clear(); rows.addAll(it) }
    }

    Column(Modifier.fillMaxSize()) {
        ScreenHeader("Interests", "Accept an interest to start chatting")
        Row(Modifier.padding(horizontal = 16.dp)) {
            Choices(InterestTab.entries.map { it.name to it.label }, tab.name) { tab = InterestTab.valueOf(it) }
        }
        val state = loader.state
        when {
            state is Loadable.Loading -> Loading()
            state is Loadable.Failed -> ErrorRetry(state.message, onRetry = loader::retry)
            rows.isEmpty() -> CenteredMessage(
                when (tab) {
                    InterestTab.Received -> "No new interests"
                    InterestTab.Sent -> "Nothing pending"
                    InterestTab.Favourites -> "No favourites yet"
                },
                when (tab) {
                    InterestTab.Received -> "When someone sends you an interest, it shows up here."
                    InterestTab.Sent -> "Interests you send wait here until they're answered."
                    InterestTab.Favourites -> "Tap the star on a profile to keep it here."
                },
            )
            else -> LazyColumn(
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 110.dp),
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
                        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                            Avatar(p.id, art = p.art, hue = p.artHue)
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f)) {
                                Text(p.displayName, style = MaterialTheme.typography.titleMedium.merge(ContentDirection), color = palette.text)
                                Text(listOf("${p.age}", p.place()).filter { it.isNotBlank() }.joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = palette.textMuted)
                                if (p.job.isNotBlank()) {
                                    Text(p.job, style = MaterialTheme.typography.bodySmall.merge(ContentDirection), color = palette.textMuted,
                                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                            }
                            if (tab == InterestTab.Received) {
                                CircleButton(Icons.Rounded.Close, "Decline", { decline(p) }, size = 44.dp)
                                Spacer(Modifier.width(8.dp))
                                CircleButton(Icons.Rounded.Check, "Accept", { accept(p) }, size = 44.dp, prominent = true)
                            } else {
                                Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, contentDescription = null, tint = palette.textMuted)
                            }
                        }
                    }
                }
            }
        }
    }
    Box(Modifier.fillMaxSize()) {
        SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).padding(bottom = 96.dp))
    }

    rows.firstOrNull { it.id == openId }?.let { p ->
        when (tab) {
            InterestTab.Received -> ProfileDetail(
                p, onDismiss = { openId = null },
                onAccept = { accept(p) }, onDecline = { decline(p) },
                onReport = { report(p, it) }, onBlock = { block(p) },
            )
            InterestTab.Sent -> ProfileDetail(
                p, onDismiss = { openId = null },
                onWithdraw = { withdraw(p) },
                onReport = { report(p, it) }, onBlock = { block(p) },
            )
            InterestTab.Favourites -> ProfileDetail(
                p.copy(favorite = true), onDismiss = { openId = null },
                onInterest = { interest(p) }, onFavorite = { if (!it) unfavourite(p) },
                onReport = { report(p, it) }, onBlock = { block(p) },
            )
        }
    }
}

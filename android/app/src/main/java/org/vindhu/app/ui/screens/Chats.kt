package org.vindhu.app.ui.screens

import org.vindhu.app.ui.contactWords
import org.vindhu.app.ui.ContactWords
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import org.vindhu.app.data.Match
import org.vindhu.app.ui.underTabBar
import org.vindhu.app.ui.LocalContainer
import org.vindhu.app.ui.components.Avatar
import org.vindhu.app.ui.components.CenteredMessage
import org.vindhu.app.ui.components.EncryptedBadge
import org.vindhu.app.ui.components.ErrorRetry
import org.vindhu.app.ui.components.Loadable
import org.vindhu.app.ui.components.Loading
import org.vindhu.app.ui.components.ReloadOnReturn
import org.vindhu.app.ui.components.rememberLoader
import org.vindhu.app.ui.components.ScreenHeader
import org.vindhu.app.ui.glass.Panel
import org.vindhu.app.ui.theme.LocalPalette
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.foundation.layout.Box

@Composable
fun ChatsScreen(friends: Boolean, onOpen: (Match) -> Unit, autoOpen: Int?, onAutoOpened: () -> Unit) {
    val repo = LocalContainer.current.repository
    val palette = LocalPalette.current
    val matches = rememberLoader { repo.matches() }
    ReloadOnReturn(matches)

    val waiting by LocalContainer.current.chat.waiting.collectAsState()
    val unread by LocalContainer.current.chat.unread.collectAsState()
    // A new message can be the first in a chat that had none: load the list again.
    val shownWith = remember { unread }
    LaunchedEffect(unread) { if (unread != shownWith) matches.retry() }

    LaunchedEffect(matches.state) {
        val loaded = matches.state as? Loadable.Loaded ?: return@LaunchedEffect
        if (autoOpen != null) {
            onAutoOpened()
            loaded.value.getOrNull(autoOpen)?.let(onOpen)
        }
    }

    Column(Modifier.fillMaxSize()) {
        ScreenHeader("Chats")
        Row(Modifier.padding(horizontal = 22.dp)) { EncryptedBadge("Every chat is end-to-end encrypted") }
        val state = matches.state
        val list = (state as? Loadable.Loaded)?.value
        when {
            state is Loadable.Failed -> ErrorRetry(state.message, onRetry = matches::retry)
            list == null -> Loading()
            list.isEmpty() -> ContactWords(friends).let { CenteredMessage(it.noChats, it.aboutChats) }
            else -> LazyColumn(
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 14.dp, bottom = underTabBar(100.dp)),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(list, key = { it.id }) { m ->
                    val source = remember { MutableInteractionSource() }
                    Panel(
                        Modifier.fillMaxWidth().clickable(source, indication = null, role = Role.Button) { onOpen(m) },
                        shape = RoundedCornerShape(16.dp),
                        interactionSource = source,
                    ) {
                        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                            Avatar(m.profile.id, art = m.profile.art, hue = m.profile.artHue)
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f)) {
                                Text(m.profile.displayName, style = MaterialTheme.typography.titleMedium, color = palette.text)
                                val isNew = m.id in unread
                                Text(
                                    when {
                                        m.id in waiting -> "Waiting for ${m.profile.displayName} to open their chats"
                                        isNew -> "New message"
                                        m.roomId == null -> contactWords(m.profile).newChat
                                        else -> listOf("${m.profile.age}", m.profile.island).filter { it.isNotBlank() }.joinToString(" · ")
                                    },
                                    style = MaterialTheme.typography.bodySmall,
                                    fontWeight = if (isNew) FontWeight.SemiBold else null,
                                    color = if (isNew) palette.accent else palette.textMuted,
                                )
                            }
                            if (m.id in unread) {
                                Box(Modifier.size(10.dp).background(palette.accent, CircleShape))
                                Spacer(Modifier.width(8.dp))
                            }
                            Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, contentDescription = null, tint = palette.textMuted)
                        }
                    }
                }
            }
        }
    }
}

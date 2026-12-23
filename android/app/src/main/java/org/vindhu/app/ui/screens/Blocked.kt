package org.vindhu.app.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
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
import org.vindhu.app.ui.glass.GlassIconButton
import org.vindhu.app.ui.glass.Panel
import org.vindhu.app.ui.theme.LocalPalette

/** Everyone I've blocked, with a way to change my mind. */
@Composable
fun BlockedScreen(onBack: () -> Unit, onUnblocked: () -> Unit) {
    val palette = LocalPalette.current
    val repo = LocalContainer.current.repository
    val scope = rememberCoroutineScope()
    val loader = rememberLoader { repo.blocked() }
    val people = remember { mutableStateListOf<Profile>() }
    var busy by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(loader.value) { loader.value?.let { people.clear(); people.addAll(it) } }

    Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
        Row(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            GlassIconButton(Icons.AutoMirrored.Rounded.ArrowBack, "Back", onBack)
            Spacer(Modifier.width(12.dp))
            Text("Blocked people", style = MaterialTheme.typography.headlineMedium, color = palette.text)
        }
        Text(
            "If you unblock someone, you can see each other in Discover again. Your old match and chat don't come back.",
            style = MaterialTheme.typography.bodyMedium,
            color = palette.textMuted,
            modifier = Modifier.padding(horizontal = 22.dp, vertical = 8.dp),
        )
        error?.let { Text(it, color = palette.danger, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = 22.dp, vertical = 4.dp)) }
        val state = loader.state
        when {
            state is Loadable.Loading -> Loading()
            state is Loadable.Failed -> ErrorRetry(state.message, onRetry = loader::retry)
            people.isEmpty() -> CenteredMessage("Nobody blocked", "People you block show up here.")
            else -> LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                items(people, key = { it.id }) { p ->
                    Panel(Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp)) {
                        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                            Avatar(p.id, art = p.art, hue = p.artHue)
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f)) {
                                Text(p.displayName, style = MaterialTheme.typography.titleMedium.merge(ContentDirection), color = palette.text)
                                Text(
                                    listOf("${p.age}", p.place()).filter { it.isNotBlank() }.joinToString(" · "),
                                    style = MaterialTheme.typography.bodySmall, color = palette.textMuted,
                                )
                            }
                            TextButton(enabled = busy == null, onClick = {
                                busy = p.id
                                error = null
                                scope.launch {
                                    runCatching { repo.unblock(p.id) }
                                        .onSuccess { people.removeAll { it.id == p.id }; onUnblocked() }
                                        .onFailure { error = it.userMessage("Couldn't unblock ${p.displayName}. Try again.") }
                                    busy = null
                                }
                            }) { Text("Unblock") }
                        }
                    }
                }
            }
        }
    }
}

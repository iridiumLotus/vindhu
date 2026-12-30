package org.vindhu.app.ui.components

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CloudOff
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import kotlinx.coroutines.CancellationException
import org.vindhu.app.data.userMessage
import org.vindhu.app.ui.LocalContainer
import org.vindhu.app.ui.STATUS_PAGE
import org.vindhu.app.ui.glass.ActionButton
import org.vindhu.app.ui.theme.LocalPalette

/** A list or page loaded from the API: still loading, loaded, or failed with a message for people. */
sealed interface Loadable<out T> {
    data object Loading : Loadable<Nothing>
    data class Loaded<T>(val value: T) : Loadable<T>
    data class Failed(val message: String) : Loadable<Nothing>
}

/** Holds a [Loadable] and can load it again. Made with [rememberLoader]. */
@Stable
class Loader<T> internal constructor() {
    var state by mutableStateOf<Loadable<T>>(Loadable.Loading)
        internal set
    internal var attempt by mutableIntStateOf(0)

    /** Loads again (after a failure, or to refresh). A loaded value stays shown while it reloads. */
    fun retry() { attempt++ }

    val value: T? get() = (state as? Loadable.Loaded<T>)?.value
}

/** Loads [loader] again when the app comes back on screen, maybe from a notification about what's new in it. */
@Composable
fun ReloadOnReturn(loader: Loader<*>) {
    // The first time, when the screen itself opens, it's loading already.
    LifecycleEventEffect(Lifecycle.Event.ON_START) { if (loader.value != null) loader.retry() }
}

/**
 * Loads with [load] when first shown and whenever [keys] change. A failure becomes
 * [Loadable.Failed] with a plain message (never raw error text), and it loads again by itself
 * when the connection comes back. Show failures with [ErrorRetry]:
 *
 * ```
 * val matches = rememberLoader { repo.matches() }
 * when (val s = matches.state) {
 *     Loadable.Loading -> Loading()
 *     is Loadable.Failed -> ErrorRetry(s.message, onRetry = matches::retry)
 *     is Loadable.Loaded -> if (s.value.isEmpty()) CenteredMessage(...) else List(s.value)
 * }
 * ```
 */
@Composable
fun <T> rememberLoader(vararg keys: Any?, load: suspend () -> T): Loader<T> {
    val loader = remember(*keys) { Loader<T>() }
    val latestLoad by rememberUpdatedState(load)
    LaunchedEffect(loader, loader.attempt) {
        if (loader.state !is Loadable.Loaded) loader.state = Loadable.Loading
        loader.state = try {
            Loadable.Loaded(latestLoad())
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // A failed refresh keeps what's already shown.
            if (loader.state is Loadable.Loaded) return@LaunchedEffect
            Loadable.Failed(e.userMessage("Couldn't load this. Try again."))
        }
    }
    val online by LocalContainer.current.connectivity.online.collectAsState()
    LaunchedEffect(loader, online) {
        if (online && loader.state is Loadable.Failed) loader.retry()
    }
    return loader
}

/**
 * A load that failed: what went wrong, in plain words, and a Try again button. Distinct from an
 * empty list, which should say there's nothing there yet.
 */
@Composable
fun ErrorRetry(
    message: String,
    onRetry: () -> Unit,
    modifier: Modifier = Modifier,
    title: String = "Can't connect",
) {
    val palette = LocalPalette.current
    Column(modifier.fillMaxWidth().padding(40.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Icon(Icons.Rounded.CloudOff, contentDescription = null, tint = palette.textMuted)
        Spacer(Modifier.height(12.dp))
        Text(title, style = MaterialTheme.typography.titleLarge, color = palette.text, textAlign = TextAlign.Center)
        Spacer(Modifier.height(8.dp))
        Text(message, style = MaterialTheme.typography.bodyMedium, color = palette.textMuted, textAlign = TextAlign.Center)
        Spacer(Modifier.height(20.dp))
        ActionButton("Try again", onRetry)
        // Without a connection the page wouldn't open either.
        val online by LocalContainer.current.connectivity.online.collectAsState()
        if (online) {
            val uri = LocalUriHandler.current
            Spacer(Modifier.height(4.dp))
            TextButton({ uri.openUri(STATUS_PAGE) }) { Text("Service status") }
        }
    }
}

package org.vindhu.app.ui

import android.content.Context
import android.widget.Toast
import androidx.compose.ui.platform.UriHandler

/**
 * Opens links. A phone can have no browser or no email app: then it says the address, rather than
 * closing the app. Only our own: the page of an ID check is for this person alone.
 */
class SafeUriHandler(private val context: Context, private val real: UriHandler) : UriHandler {
    override fun openUri(uri: String) {
        try {
            real.openUri(uri)
        } catch (_: IllegalArgumentException) { // What Compose throws when no app takes the link.
            say(uri)
        } catch (_: SecurityException) { // The app that takes it won't let itself be opened from here.
            say(uri)
        }
    }

    private fun say(uri: String) = Toast.makeText(context, cannotOpen(uri), Toast.LENGTH_LONG).show()
}

internal fun cannotOpen(uri: String): String =
    if (uri.startsWith("mailto:")) "No email app found. Our address is ${uri.removePrefix("mailto:")}"
    else if (uri.startsWith("https://vindhu.date")) "No browser found. The page is ${uri.removePrefix("https://")}"
    else "No browser found."

package org.vindhu.app.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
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

/**
 * Opens a page on top of the app, in the browser's own tab for apps: closing it leads back here. The
 * browser still runs it, so the page gets the camera without the app asking for it. A browser
 * without such tabs opens it as usual.
 */
internal fun Context.openOnTop(uri: String) {
    val tab = Bundle().apply { putBinder("android.support.customtabs.extra.SESSION", null) }
    try {
        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(uri)).putExtras(tab))
    } catch (_: ActivityNotFoundException) {
        Toast.makeText(this, cannotOpen(uri), Toast.LENGTH_LONG).show()
    } catch (_: SecurityException) {
        Toast.makeText(this, cannotOpen(uri), Toast.LENGTH_LONG).show()
    }
}

/** Says whether Vindhu is working. It doesn't run on Vindhu's server, so it opens when that's down. */
internal const val STATUS_PAGE = "https://status.vindhu.date"

internal fun cannotOpen(uri: String): String =
    if (uri.startsWith("mailto:")) "No email app found. Our address is ${uri.removePrefix("mailto:")}"
    else if (uri.startsWith("https://vindhu.date") || uri == STATUS_PAGE) "No browser found. The page is ${uri.removePrefix("https://")}"
    else "No browser found."

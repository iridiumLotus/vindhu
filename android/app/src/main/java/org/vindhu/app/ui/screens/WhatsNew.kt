package org.vindhu.app.ui.screens

import androidx.compose.material.icons.outlined.QuestionAnswer
import androidx.compose.material.icons.outlined.FormatQuote
import androidx.compose.material.icons.automirrored.outlined.Reply
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Chat
import androidx.compose.material.icons.outlined.AccountCircle
import androidx.compose.material.icons.rounded.StarBorder
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.vindhu.app.ui.glass.ActionButton
import org.vindhu.app.ui.glass.Panel
import org.vindhu.app.ui.theme.LocalPalette

/**
 * The version that brought what [WhatsNewSheet] tells. Change it together with the text there. A version
 * with nothing to tell keeps both, so only those who skipped the last one see it.
 */
private const val NEWS = "1.0.6"

/** Whether "What's new" was read on this phone. */
class WhatsNew(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("news", Context.MODE_PRIVATE)

    val unread: Boolean get() = prefs.getString("read", null) != NEWS

    /** Also for someone who starts with this version: to them all of it is new. */
    fun read() = prefs.edit().putString("read", NEWS).apply()
}

/** Whether anyone can open the app's page in Google Play. Testers can't rate it there, so nothing asks them to. */
private const val IN_GOOGLE_PLAY = false

/** Shown once after an update that brought something. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WhatsNewSheet(onRead: () -> Unit) {
    val palette = LocalPalette.current
    val context = LocalContext.current
    val uri = LocalUriHandler.current
    val scope = rememberCoroutineScope()
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(onDismissRequest = onRead, sheetState = sheet, containerColor = palette.base) {
        Column(Modifier.padding(horizontal = 20.dp)) {
            Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())) {
                Text("What's new", Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineMedium, color = palette.text)
                Spacer(Modifier.height(16.dp))
                Panel(Modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp)) {
                    Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
                        Rule(Icons.Outlined.QuestionAnswer, "Ask a question", "Send a ready-made question when you like someone's profile. It's waiting in the chat if they say yes.")
                        Rule(Icons.Outlined.FormatQuote, "In your words", "Add up to three short answers to your profile: go to Me and tap Edit profile.")
                        Rule(Icons.AutoMirrored.Outlined.Reply, "Reply to a message", "Hold down a message in a chat to answer that one.")
                        Rule(Icons.Outlined.AccountCircle, "Profiles in your chats", "Tap the picture or name at the top of a chat to see their profile again.")
                        Rule(Icons.AutoMirrored.Outlined.Chat, "Tell us what you think", "Something missing or not working? Go to Me and tap Send feedback.")
                    }
                }
                if (IN_GOOGLE_PLAY) {
                    Spacer(Modifier.height(20.dp))
                    Text(
                        "A rating helps more people find Vindhu. Google Play shows your Google name with it.",
                        Modifier.fillMaxWidth(), style = MaterialTheme.typography.bodyMedium, color = palette.textMuted, textAlign = TextAlign.Center,
                    )
                    Spacer(Modifier.height(12.dp))
                    ActionButton("Rate Vindhu", {
                        // Always the released app's page, also from a test build. On the web where there's no Google Play.
                        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=org.vindhu.app"))) }
                            .onFailure { uri.openUri("https://play.google.com/store/apps/details?id=org.vindhu.app") }
                    }, Modifier.fillMaxWidth(), icon = Icons.Rounded.StarBorder)
                }
                Spacer(Modifier.height(12.dp))
            }
            ActionButton("Continue", { scope.launch { sheet.hide() }.invokeOnCompletion { onRead() } }, Modifier.fillMaxWidth(), prominent = true)
            Spacer(Modifier.height(20.dp))
        }
    }
}

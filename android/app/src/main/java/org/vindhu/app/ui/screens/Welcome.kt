package org.vindhu.app.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Code
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.PanTool
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.vindhu.app.R
import org.vindhu.app.ui.Dv
import org.vindhu.app.ui.glass.ActionButton
import org.vindhu.app.ui.theme.LocalPalette
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll

@Composable
fun WelcomeScreen(onPhone: () -> Unit) {
    val palette = LocalPalette.current
    val uri = LocalUriHandler.current
    ScrollingPage {
        Spacer(Modifier.weight(1f))
        // The app icon's half heart with blossoms, in the accent.
        Image(
            painterResource(R.drawable.logo_glyph),
            contentDescription = null,
            colorFilter = ColorFilter.tint(palette.accent),
            modifier = Modifier.size(48.dp),
        )
        Spacer(Modifier.height(24.dp))
        // The Thaana name beside the wordmark, as on the website.
        Row(verticalAlignment = Alignment.Bottom) {
            Text("Vindhu", style = MaterialTheme.typography.displaySmall, color = palette.text)
            Spacer(Modifier.width(12.dp))
            Text(Dv.APP, fontSize = 22.sp, color = palette.textMuted, modifier = Modifier.padding(bottom = 4.dp))
        }
        Spacer(Modifier.height(8.dp))
        Text("Find a life partner, privately", style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Normal), color = palette.textMuted)
        Spacer(Modifier.height(40.dp))
        Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
            Promise(Icons.Outlined.Lock, "Chats are end-to-end encrypted", "Only you and your match can read them. Not even us.")
            Promise(Icons.Outlined.PanTool, "Free, with nothing to buy", "No ads. Made by an independent developer.")
            Promise(Icons.Outlined.Code, "Open source", "Anyone can check how it works.")
        }
        Spacer(Modifier.weight(1f))
        Spacer(Modifier.height(24.dp))
        ActionButton("Continue with email", onPhone, Modifier.fillMaxWidth(), prominent = true, icon = Icons.Outlined.Email)
        // Before anyone types an email address: who is asking for it, and what happens to it.
        Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.Center) {
            TextButton({ uri.openUri("https://vindhu.date/#about") }) { Text("Who makes Vindhu", color = palette.accent) }
            TextButton({ uri.openUri("https://vindhu.date/privacy") }) { Text("Privacy policy", color = palette.accent) }
        }
        Text(
            "For adults 18+ looking for marriage",
            style = MaterialTheme.typography.bodySmall,
            color = palette.textMuted,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth().padding(bottom = 16.dp),
        )
    }
}

@Composable
private fun Promise(icon: ImageVector, title: String, body: String) {
    val palette = LocalPalette.current
    Row(verticalAlignment = Alignment.Top) {
        Icon(icon, contentDescription = null, tint = palette.textMuted, modifier = Modifier.size(20.dp).padding(top = 2.dp))
        Spacer(Modifier.width(12.dp))
        Column {
            Text(title, style = MaterialTheme.typography.titleSmall, color = palette.text)
            Text(body, style = MaterialTheme.typography.bodySmall, color = palette.textMuted)
        }
    }
}

/** Fills the screen like a plain column, and scrolls when large text makes the content taller than it. */
@Composable
internal fun ScrollingPage(content: @Composable ColumnScope.() -> Unit) {
    BoxWithConstraints(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().imePadding()) {
        Column(
            // The least height is the screen's, measured to the content's own height, so weights still push the button down.
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).heightIn(min = maxHeight).height(IntrinsicSize.Max).padding(horizontal = 24.dp),
            content = content,
        )
    }
}

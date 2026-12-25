package org.vindhu.app.ui.screens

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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import org.vindhu.app.ui.LocalContainer
import org.vindhu.app.ui.glass.Panel
import org.vindhu.app.ui.glass.GlassIconButton
import org.vindhu.app.ui.theme.LocalPalette

@Composable
fun SecurityScreen(onBack: () -> Unit, idChecks: Boolean = false) {
    val palette = LocalPalette.current
    Column(
        Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
    ) {
        Spacer(Modifier.height(8.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            GlassIconButton(Icons.AutoMirrored.Rounded.ArrowBack, "Back", onBack)
            Spacer(Modifier.width(12.dp))
            Text("Privacy & security", style = MaterialTheme.typography.headlineMedium, color = palette.text)
        }
        Spacer(Modifier.height(18.dp))
        Section(
            "What Vindhu's server can't see", Icons.Rounded.VisibilityOff,
            listOf(
                "Your messages. They're encrypted on your phone and only your match's phone can decrypt them.",
                "The keys that unlock your chats. Your chat backup on the server is encrypted with a recovery key only you have.",
            ),
        )
        Spacer(Modifier.height(14.dp))
        Section(
            "What it does see", Icons.Rounded.CheckCircle,
            listOfNotNull(
                "Your email address (to sign in; other people on Vindhu never see it).",
                "Your profile, so it can show it to possible matches, and whether you're taking a break.",
                "Who sent interests to whom, who matched, and when.",
                "That a chat exists and when messages are sent, but not what they say.",
                "Messages you choose to include when you report someone.",
                "If you turn on notifications: where Google can reach the app on your phone. Google passes on that there's something new, and isn't told who or what.",
                "If you get the \"Verified\" badge: your full name, that you were checked and when, and a scrambled code made from your ID number. Other people never see your full name. The server compares your card with what you gave and forgets it, and never gets your selfie.".takeIf { idChecks },
            ),
        )
        Spacer(Modifier.height(14.dp))
        BackupSection(LocalContainer.current.chat)
        Spacer(Modifier.height(14.dp))
        Panel(Modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp)) {
            Column(Modifier.padding(20.dp)) {
                Text("Check it yourself", style = MaterialTheme.typography.titleMedium, color = palette.text)
                Spacer(Modifier.height(6.dp))
                Text(
                    "Vindhu's code is open source, so anyone can review the app and the server. The chat encryption uses the open Matrix protocol.",
                    style = MaterialTheme.typography.bodyMedium, color = palette.textMuted,
                )
            }
        }
        Spacer(Modifier.height(32.dp))
    }
}

@Composable
private fun Section(title: String, icon: ImageVector, points: List<String>) {
    val palette = LocalPalette.current
    Panel(Modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp)) {
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(icon, contentDescription = null, tint = palette.textMuted, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(10.dp))
                Text(title, style = MaterialTheme.typography.titleMedium, color = palette.text)
            }
            points.forEach { Text("•  $it", style = MaterialTheme.typography.bodyMedium, color = palette.textMuted) }
        }
    }
}

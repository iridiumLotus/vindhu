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
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Cake
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Flag
import androidx.compose.material.icons.outlined.Handshake
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.vindhu.app.data.userMessage
import org.vindhu.app.ui.glass.ActionButton
import org.vindhu.app.ui.glass.Panel
import org.vindhu.app.ui.theme.LocalPalette

/**
 * Shown after signing in until someone agrees to the current terms of use: before making a profile,
 * and again when the terms change. There's no way past it except agreeing, signing out or deleting
 * the account.
 */
@Composable
fun TermsScreen(onAgree: suspend () -> Unit, onSignOut: () -> Unit, onDeleteAccount: () -> Unit) {
    val palette = LocalPalette.current
    val uri = LocalUriHandler.current
    val scope = rememberCoroutineScope()
    var agreed by rememberSaveable { mutableStateOf(false) }
    var deleting by rememberSaveable { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    Column(
        Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()
            .verticalScroll(rememberScrollState()).padding(horizontal = 20.dp),
    ) {
        Spacer(Modifier.height(24.dp))
        Text("Before you start", style = MaterialTheme.typography.headlineMedium, color = palette.text)
        Spacer(Modifier.height(4.dp))
        Text("Please read and agree to our terms of use. In short:", style = MaterialTheme.typography.bodyMedium, color = palette.textMuted)
        Spacer(Modifier.height(20.dp))
        Panel(Modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp)) {
            Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
                Rule(Icons.Outlined.Cake, "Adults only", "You're 18 or older, and here to find a life partner or friends.")
                Rule(Icons.Outlined.Handshake, "Be kind and honest", "No insults, hate, sexual content, scams or fake profiles.")
                Rule(Icons.Outlined.Edit, "Keep your profile clean", "Offensive words are swapped for something silly before anyone sees them.")
                Rule(Icons.Outlined.Flag, "Report and block", "Do it from any profile or chat. We remove people who break the rules.")
            }
        }
        Spacer(Modifier.height(12.dp))
        Row {
            TextButton({ uri.openUri("https://vindhu.date/terms") }) { Text("Terms of use") }
            TextButton({ uri.openUri("https://vindhu.date/privacy") }) { Text("Privacy policy") }
        }
        Row(
            Modifier.fillMaxWidth().toggleable(agreed, enabled = !busy, role = Role.Checkbox) { agreed = it }.padding(vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Checkbox(
                agreed, onCheckedChange = null,
                colors = CheckboxDefaults.colors(checkedColor = palette.accent, checkmarkColor = palette.onAccent, uncheckedColor = palette.textMuted),
                modifier = Modifier.padding(horizontal = 12.dp),
            )
            Text("I've read and agree to the terms of use", style = MaterialTheme.typography.bodyLarge, color = palette.text)
        }
        error?.let { Text(it, color = palette.danger, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp)) }
        Spacer(Modifier.height(8.dp))
        ActionButton(
            if (busy) "One moment…" else "I agree",
            prominent = true,
            enabled = agreed && !busy,
            modifier = Modifier.fillMaxWidth(),
            onClick = {
                busy = true
                error = null
                scope.launch {
                    runCatching { onAgree() }.onFailure { error = it.userMessage("Couldn't save that. Try again.") }
                    busy = false
                }
            },
        )
        Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalArrangement = Arrangement.Center) {
            TextButton(onSignOut) { Text("Sign out", color = palette.textMuted) }
            TextButton({ deleting = true }) { Text("Delete account", color = palette.textMuted) }
        }
        Spacer(Modifier.height(16.dp))
    }
    if (deleting) DeleteAccountPage(onCancel = { deleting = false }, onDelete = { deleting = false; onDeleteAccount() })
}

/** One point of a short list: an icon, what it's about, and a line on it. */
@Composable
internal fun Rule(icon: ImageVector, title: String, body: String) {
    val palette = LocalPalette.current
    Row {
        Icon(icon, contentDescription = null, tint = palette.accent, modifier = Modifier.size(22.dp))
        Spacer(Modifier.width(14.dp))
        Column {
            Text(title, style = MaterialTheme.typography.titleSmall, color = palette.text)
            Text(body, style = MaterialTheme.typography.bodyMedium, color = palette.textMuted)
        }
    }
}

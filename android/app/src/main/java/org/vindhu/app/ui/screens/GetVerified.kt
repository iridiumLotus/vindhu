package org.vindhu.app.ui.screens

import androidx.compose.foundation.clickable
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
import androidx.compose.material.icons.outlined.Badge
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.Verified
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import org.vindhu.app.data.IdCheckOffer
import org.vindhu.app.ui.glass.ActionButton
import org.vindhu.app.ui.glass.Panel
import org.vindhu.app.ui.theme.LocalPalette

/** Opens the ID check from someone else's profile. Null when they have the badge already, or there are no checks. */
val LocalGetBadge = staticCompositionLocalOf<(() -> Unit)?> { null }

/** Shown once, right after someone made their profile. Skipping is as easy as going on. */
@Composable
fun GetVerifiedScreen(offer: IdCheckOffer?, onStart: () -> Unit, onSkip: () -> Unit) {
    val palette = LocalPalette.current
    val card = offer?.card?.ifBlank { null } ?: "national ID card"
    Column(
        Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()
            .verticalScroll(rememberScrollState()).padding(horizontal = 20.dp),
    ) {
        Spacer(Modifier.height(24.dp))
        Text("Get verified (optional)", style = MaterialTheme.typography.headlineMedium, color = palette.text)
        Spacer(Modifier.height(4.dp))
        Text("Your profile is ready. If you like, you can add the \"Verified\" badge to it.", style = MaterialTheme.typography.bodyMedium, color = palette.textMuted)
        Spacer(Modifier.height(20.dp))
        Panel(Modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp)) {
            Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
                Rule(Icons.Outlined.Verified, "Why it helps", "People see \"Verified\" on your profile, so they know the name, age and sex on it are the ones on your ID card.")
                Rule(Icons.Outlined.Badge, "What you need", "Your $card and a selfie. Other IDs don't work.")
                Rule(Icons.Outlined.VisibilityOff, "What others see", "Only the badge. Not your full name, and nothing else from your card.")
                Rule(Icons.Outlined.Schedule, "Now, later or never", "It's your choice. You can also do it later, under Me.")
            }
        }
        Spacer(Modifier.height(20.dp))
        ActionButton("Get verified", onStart, Modifier.fillMaxWidth(), prominent = true)
        Spacer(Modifier.height(12.dp))
        ActionButton("Skip", onSkip, Modifier.fillMaxWidth())
        Spacer(Modifier.height(24.dp))
    }
}

/** "Verified" among someone's facts. On their full profile a tap says what it means. */
@Composable
internal fun VerifiedChip(onClick: (() -> Unit)?) {
    if (onClick == null) return FactChip(Icons.Outlined.Verified, "Verified", strong = true)
    Row(
        Modifier.clickable(onClickLabel = "see what this means", role = Role.Button, onClick = onClick),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        FactChip(Icons.Outlined.Verified, "Verified", strong = true)
        Spacer(Modifier.width(6.dp))
        Icon(Icons.Outlined.Info, contentDescription = null, tint = LocalPalette.current.textMuted, modifier = Modifier.size(16.dp))
    }
}

/** What "Verified" on someone's profile does and doesn't say, with a way to get it too. */
@Composable
internal fun AboutBadge(onDismiss: () -> Unit) {
    val getBadge = LocalGetBadge.current
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("What \"Verified\" means") },
        text = {
            Text(
                "Their ID card belongs to them, and the name, age and sex on their profile match it.\n\n" +
                    "It doesn't show that someone is single or honest. Nothing else on their profile is checked.",
            )
        },
        confirmButton = { TextButton(onDismiss) { Text("OK") } },
        dismissButton = getBadge?.let { { TextButton({ onDismiss(); it() }) { Text("Get yours") } } },
    )
}

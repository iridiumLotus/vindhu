package org.vindhu.app.ui.screens

import androidx.compose.runtime.LaunchedEffect
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.rounded.Logout
import androidx.compose.material.icons.rounded.DeleteForever
import androidx.compose.material.icons.rounded.AddCircleOutline
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.Shield
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.Chat
import androidx.compose.material.icons.rounded.ChildCare
import androidx.compose.material.icons.rounded.MailOutline
import androidx.compose.material.icons.rounded.Gavel
import androidx.compose.material.icons.rounded.Language
import androidx.compose.material.icons.rounded.PrivacyTip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.input.KeyboardCapitalization
import org.vindhu.app.ui.underTabBar
import org.vindhu.app.ui.glass.ActionButton
import org.vindhu.app.ui.glass.GlassIconButton
import org.vindhu.app.ui.glass.TextInput
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.vindhu.app.data.Profile
import org.vindhu.app.data.ThemeMode
import org.vindhu.app.ui.LocalContainer
import org.vindhu.app.ui.components.ScreenHeader
import org.vindhu.app.ui.glass.Panel
import org.vindhu.app.ui.theme.LocalPalette
import androidx.compose.material.icons.outlined.Verified
import androidx.compose.material.icons.rounded.Block
import androidx.compose.foundation.ScrollState

@Composable
fun MeScreen(
    me: Profile, scroll: ScrollState, changingBreak: Boolean, onBreak: (Boolean) -> Unit,
    idCheckOffered: Boolean, onIdCheck: () -> Unit, onOpened: suspend () -> Unit, changingCheckedOnly: Boolean, onCheckedOnly: (Boolean) -> Unit,
    onEdit: () -> Unit, onAddMore: () -> Unit, onSecurity: () -> Unit, onBlocked: () -> Unit, onFeedback: () -> Unit, onSignOut: () -> Unit, onDelete: () -> Unit,
) {
    val palette = LocalPalette.current
    val container = LocalContainer.current
    val demo = container.demo
    val themeMode by container.themeSettings.mode.collectAsState(initial = ThemeMode.System)
    val scope = rememberCoroutineScope()
    var confirmDelete by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { onOpened() }

    // Scrolls below the status bar, so the card never slides under the clock.
    Column(Modifier.fillMaxSize().statusBarsPadding().verticalScroll(scroll)) {
        ScreenHeader("Me", if (me.paused == true) "You're taking a break" else if (demo) "Demo mode · sample data" else "How others see you")
        // Others get "Anonymous" from the API while the name is hidden.
        val shown = if (me.nameHidden) me.copy(displayName = "Anonymous") else me
        ProfileCard(shown, onInterest = null, onFavorite = null, modifier = Modifier.padding(horizontal = 16.dp).fillMaxWidth().height(520.dp))
        // Here rather than on the card, which is what others see.
        if (idCheckOffered && !me.idChecked) {
            Panel(Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp).fillMaxWidth(), shape = RoundedCornerShape(20.dp)) {
                MenuRow(Icons.Outlined.Verified, "Not verified yet", about = "Only you see this. The badge is optional.", onClick = onIdCheck)
            }
        }
        Spacer(Modifier.height(16.dp))
        Panel(Modifier.padding(horizontal = 16.dp).fillMaxWidth(), shape = RoundedCornerShape(20.dp)) {
            Column(Modifier.padding(16.dp)) {
                Text(
                    "Appearance",
                    style = MaterialTheme.typography.labelLarge,
                    color = palette.textMuted,
                    modifier = Modifier.padding(start = 6.dp, bottom = 10.dp),
                )
                Choices(
                    listOf(ThemeMode.System.name to "System", ThemeMode.Light.name to "Light", ThemeMode.Dark.name to "Dark"),
                    themeMode.name,
                ) { picked -> scope.launch { container.themeSettings.set(ThemeMode.valueOf(picked)) } }
            }
        }
        NotificationSwitch(Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp))
        me.paused?.let { paused ->
            SwitchPanel(
                "Take a break",
                if (paused) "You're hidden from Discover. Only your matches, and people you've sent an interest to or got one from, still see you."
                else "Hides you from Discover until you come back. Your matches and chats stay.",
                // Shows where it's going while the server is told.
                on = paused != changingBreak, enabled = !changingBreak, onChange = onBreak,
                modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp),
            )
        }
        me.fullName?.let { fullName ->
            Panel(Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp).fillMaxWidth(), shape = RoundedCornerShape(20.dp)) {
                Column(Modifier.padding(horizontal = 22.dp, vertical = 16.dp)) {
                    Text("Your full name", style = MaterialTheme.typography.labelLarge, color = palette.textMuted)
                    Text(fullName, style = MaterialTheme.typography.bodyLarge, color = palette.text, modifier = Modifier.padding(top = 4.dp))
                    Text("Only you see this. Others see \"${shown.displayName}\".", style = MaterialTheme.typography.labelMedium, color = palette.textMuted, modifier = Modifier.padding(top = 4.dp))
                }
            }
        }
        if (me.idChecked) {
            val only = me.checkedOnly == true
            SwitchPanel(
                "Verified people only",
                if (only) "You and people without the badge can't find each other. Your matches, and interests still waiting for an answer, stay."
                else "Only see people with the \"Verified\" badge, and only be seen by them.",
                on = only != changingCheckedOnly, enabled = !changingCheckedOnly, onChange = onCheckedOnly,
                modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp),
            )
        }
        Spacer(Modifier.height(16.dp))
        Panel(Modifier.padding(horizontal = 16.dp).fillMaxWidth(), shape = RoundedCornerShape(20.dp)) {
            Column(Modifier.padding(vertical = 6.dp)) {
                // A quiet offer, only while nothing is filled in. No progress bar or reminders.
                if (me.details.isEmpty() && me.interests.isEmpty()) MenuRow(Icons.Rounded.AddCircleOutline, "Add more about you", onClick = onAddMore)
                MenuRow(Icons.Rounded.Edit, "Edit profile", onClick = onEdit)
                MenuRow(Icons.Rounded.Shield, "Privacy & security", onClick = onSecurity)
                MenuRow(Icons.Rounded.Block, "Blocked people", onClick = onBlocked)
                MenuRow(Icons.AutoMirrored.Rounded.Logout, if (demo) "Leave demo" else "Sign out", onClick = onSignOut)
                if (!demo) MenuRow(Icons.Rounded.DeleteForever, "Delete account", tint = palette.danger) { confirmDelete = true }
            }
        }
        Spacer(Modifier.height(16.dp))
        AboutSection(onFeedback)
        Spacer(Modifier.height(underTabBar(100.dp)))
    }

    if (confirmDelete) {
        DeleteAccountPage(onCancel = { confirmDelete = false }, onDelete = { confirmDelete = false; onDelete() })
    }
}

/** What Vindhu is, its website, where to get help, and the policies. */
@Composable
private fun AboutSection(onFeedback: () -> Unit) {
    val palette = LocalPalette.current
    val uri = LocalUriHandler.current
    Panel(Modifier.padding(horizontal = 16.dp).fillMaxWidth(), shape = RoundedCornerShape(20.dp)) {
        Column(Modifier.padding(vertical = 6.dp)) {
            Text(
                "About",
                style = MaterialTheme.typography.labelLarge,
                color = palette.textMuted,
                modifier = Modifier.padding(start = 22.dp, end = 22.dp, top = 12.dp),
            )
            Text(
                "Vindhu is a free, open-source marriage app made by an independent developer. There are no ads and nothing to buy. Chats are end-to-end encrypted.",
                style = MaterialTheme.typography.bodyMedium,
                color = palette.text,
                modifier = Modifier.padding(horizontal = 22.dp, vertical = 8.dp),
            )
            MenuRow(Icons.Rounded.Language, "Website: vindhu.date") { uri.openUri("https://vindhu.date") }
            MenuRow(Icons.AutoMirrored.Rounded.Chat, "Send feedback", onClick = onFeedback)
            MenuRow(Icons.Rounded.MailOutline, "Help: feedback@vindhu.date") { uri.openUri("mailto:feedback@vindhu.date") }
            MenuRow(Icons.Rounded.Gavel, "Terms of use") { uri.openUri("https://vindhu.date/terms") }
            MenuRow(Icons.Rounded.PrivacyTip, "Privacy policy") { uri.openUri("https://vindhu.date/privacy") }
            MenuRow(Icons.Rounded.ChildCare, "Child safety") { uri.openUri("https://vindhu.date/child-safety") }
        }
    }
}

/** Deleting the account on its own page: what goes, and typing DELETE before the button works. */
@Composable
internal fun DeleteAccountPage(onCancel: () -> Unit, onDelete: () -> Unit) {
    FullScreenPage(onCancel) {
        val palette = LocalPalette.current
        var typed by remember { mutableStateOf("") }
        val ready = typed.trim() == "DELETE"
        Column(
            Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().imePadding()
                .verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
        ) {
            Row(Modifier.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                GlassIconButton(Icons.AutoMirrored.Rounded.ArrowBack, "Back", onCancel)
            }
            Text(
                "Delete account",
                style = MaterialTheme.typography.headlineMedium,
                color = palette.text,
                modifier = Modifier.padding(start = 6.dp, top = 8.dp, bottom = 16.dp),
            )
            Panel(Modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp)) {
                Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("This deletes, for good:", style = MaterialTheme.typography.titleMedium, color = palette.text)
                    listOf(
                        "Your profile, so nobody can find you",
                        "Interests you've sent and received, and your favourites",
                        "Your matches and your chat account, so your chats end",
                    ).forEach { line ->
                        Row {
                            Text("•", color = palette.danger, modifier = Modifier.width(18.dp))
                            Text(line, style = MaterialTheme.typography.bodyMedium, color = palette.text)
                        }
                    }
                    Text(
                        "Messages you already sent may stay on the other person's phone. This can't be undone.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = palette.textMuted,
                    )
                }
            }
            Spacer(Modifier.height(20.dp))
            Text(
                "Type DELETE to confirm",
                style = MaterialTheme.typography.labelLarge,
                color = palette.textMuted,
                modifier = Modifier.padding(start = 6.dp, bottom = 8.dp),
            )
            TextInput(
                typed, { typed = it }, "DELETE", label = "Type DELETE to confirm",
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, autoCorrectEnabled = false),
            )
            Spacer(Modifier.height(20.dp))
            ActionButton("Delete my account", onDelete, Modifier.fillMaxWidth(), enabled = ready, icon = Icons.Rounded.DeleteForever)
            Spacer(Modifier.height(10.dp))
            ActionButton("Cancel", onCancel, Modifier.fillMaxWidth())
            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
private fun MenuRow(icon: ImageVector, label: String, tint: Color? = null, about: String? = null, onClick: () -> Unit) {
    val palette = LocalPalette.current
    Row(
        Modifier.fillMaxWidth()
            .clickable(remember { MutableInteractionSource() }, indication = null, role = Role.Button, onClick = onClick)
            .padding(horizontal = 20.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Start,
    ) {
        Icon(icon, contentDescription = null, tint = tint ?: palette.textMuted)
        Spacer(Modifier.width(16.dp))
        Column(Modifier.weight(1f)) {
            Text(label, style = MaterialTheme.typography.bodyLarge, color = tint ?: palette.text)
            if (about != null) Text(about, style = MaterialTheme.typography.bodySmall, color = palette.textMuted)
        }
        Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, contentDescription = null, tint = palette.textMuted)
    }
}

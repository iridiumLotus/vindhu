package org.vindhu.app.ui.screens

import org.vindhu.app.ui.AnswerPrompts
import androidx.compose.ui.semantics.semantics
import androidx.compose.material.icons.outlined.WavingHand
import org.vindhu.app.ui.contactWords
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.Undo
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Diamond
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.Interests
import androidx.compose.material.icons.rounded.LocationOn
import androidx.compose.material.icons.rounded.MoreHoriz
import androidx.compose.material.icons.rounded.School
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material.icons.rounded.StarBorder
import androidx.compose.material.icons.rounded.Straighten
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material.icons.rounded.WorkOutline
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import androidx.compose.ui.window.DialogProperties
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState
import org.vindhu.app.data.Profile
import org.vindhu.app.data.maritalLabel
import org.vindhu.app.data.place
import org.vindhu.app.ui.detailFacts
import org.vindhu.app.ui.interestLabel
import org.vindhu.app.ui.components.ProfileArt
import org.vindhu.app.ui.glass.AppBackground
import org.vindhu.app.ui.glass.Panel
import org.vindhu.app.ui.glass.ActionButton
import org.vindhu.app.ui.glass.GlassIconButton
import org.vindhu.app.ui.glass.LocalHazeState
import org.vindhu.app.ui.theme.LocalPalette
import androidx.compose.material3.SnackbarHostState
import org.vindhu.app.ui.components.NoticeHost

/** For people's own words (names, bios, jobs): direction follows the text, so Dhivehi reads right to left. */
val ContentDirection = TextStyle(textDirection = TextDirection.Content)

/** Right to left when the first letter is Thaana, Arabic or Hebrew; left to right otherwise. */
fun String.textLayoutDirection(): LayoutDirection {
    for (c in this) {
        when (Character.getDirectionality(c)) {
            Character.DIRECTIONALITY_RIGHT_TO_LEFT, Character.DIRECTIONALITY_RIGHT_TO_LEFT_ARABIC -> return LayoutDirection.Rtl
            Character.DIRECTIONALITY_LEFT_TO_RIGHT -> return LayoutDirection.Ltr
        }
    }
    return LayoutDirection.Ltr
}

/** A bio with the accent quote bar on the start side of the bio's own direction (right for Dhivehi). */
@Composable
fun BioRow(text: String, content: @Composable RowScope.() -> Unit) {
    CompositionLocalProvider(LocalLayoutDirection provides text.textLayoutDirection()) {
        Row(Modifier.height(IntrinsicSize.Min), content = content)
    }
}
/**
 * A full-screen page over everything (tab bar included) with its own page backdrop for the glass.
 * Back and the page's own back button both call [onDismiss].
 */
@Composable
fun FullScreenPage(onDismiss: () -> Unit, content: @Composable () -> Unit) {
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        // The dialog has its own window: give its status and navigation bar icons the theme's
        // contrast (dark icons on the light theme), as the main window has.
        val view = LocalView.current
        val dark = LocalPalette.current.isDark
        SideEffect {
            (view.parent as? DialogWindowProvider)?.window?.let { window ->
                WindowCompat.getInsetsController(window, window.decorView).apply {
                    isAppearanceLightStatusBars = !dark
                    isAppearanceLightNavigationBars = !dark
                }
            }
        }
        val haze = rememberHazeState()
        Box(Modifier.fillMaxSize()) {
            AppBackground(Modifier.fillMaxSize().hazeSource(haze))
            CompositionLocalProvider(LocalHazeState provides haze) { content() }
        }
    }
}

/** "Block <name>?" with the same wording as in a chat. */
@Composable
fun BlockConfirm(name: String, onConfirm: () -> Unit, onDismiss: () -> Unit) {
    val palette = LocalPalette.current
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Block $name?") },
        text = { Text("You won't see each other in Vindhu, and any chat between you closes for good. You can unblock them later in Me.") },
        confirmButton = { TextButton({ onDismiss(); onConfirm() }) { Text("Block", color = palette.danger) } },
        dismissButton = { TextButton(onDismiss) { Text("Cancel") } },
    )
}

/**
 * Everything on someone's profile: the art, every field and the whole bio, with the actions that fit
 * where it was opened from (Discover, Received, Sent or Favourites). Actions left null aren't shown.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ProfileDetail(
    profile: Profile,
    onDismiss: () -> Unit,
    onInterest: (() -> Unit)? = null,
    onWithdraw: (() -> Unit)? = null,
    onAccept: (() -> Unit)? = null,
    onDecline: (() -> Unit)? = null,
    onFavorite: ((Boolean) -> Unit)? = null,
    onHide: (() -> Unit)? = null,
    onReport: (() -> Unit)? = null,
    onBlock: (() -> Unit)? = null,
    /** A question that came with the interest: who asks, and which. */
    asked: Pair<String, String>? = null,
    matched: Boolean = profile.contact == "matched",
    /** Messages about what was tapped here: the page covers the ones on the screen below. */
    notices: SnackbarHostState? = null,
) {
    FullScreenPage(onDismiss) {
        val palette = LocalPalette.current
        var menu by remember { mutableStateOf(false) }
        var confirmBlock by remember { mutableStateOf(false) }
        var aboutBadge by remember { mutableStateOf(false) }
        Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                GlassIconButton(Icons.AutoMirrored.Rounded.ArrowBack, "Back", onDismiss)
                Spacer(Modifier.weight(1f))
                if (onReport != null || onBlock != null) {
                    Box {
                        GlassIconButton(Icons.Rounded.MoreHoriz, "More", { menu = true })
                        DropdownMenu(menu, { menu = false }) {
                            if (onHide != null) DropdownMenuItem(text = { Text("Not for me") }, onClick = { menu = false; onHide() })
                            if (onReport != null) DropdownMenuItem(text = { Text("Report") }, onClick = { menu = false; onReport() })
                            if (onBlock != null) {
                                DropdownMenuItem(text = { Text("Block", color = palette.danger) }, onClick = { menu = false; confirmBlock = true })
                            }
                        }
                    }
                }
            }
            Column(
                Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                ProfileArt(profile.id, profile.art, profile.artHue, Modifier.fillMaxWidth().height(340.dp).clip(RoundedCornerShape(24.dp)))
                Panel(Modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp)) {
                    Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                        Row(verticalAlignment = Alignment.Bottom) {
                            Text(
                                profile.displayName,
                                style = MaterialTheme.typography.headlineMedium.merge(ContentDirection),
                                color = palette.text,
                                modifier = Modifier.weight(1f, fill = false),
                            )
                            Spacer(Modifier.width(8.dp))
                            Text(
                                "${profile.age}",
                                style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Normal),
                                color = palette.textMuted,
                                modifier = Modifier.padding(bottom = 2.dp),
                            )
                        }
                        FactFlow(profile, wrap = true, matched = matched, onVerified = { aboutBadge = true })
                        if (profile.about.isNotBlank()) {
                            BioRow(profile.about) {
                                Text(
                                    profile.about,
                                    style = MaterialTheme.typography.bodyLarge.merge(ContentDirection),
                                    color = palette.text,
                                    textAlign = TextAlign.Start,
                                    modifier = Modifier.weight(1f),
                                )
                            }
                        }
                    }
                }
                if (asked != null) QuestionNote(asked.first, asked.second)
                profile.answers.forEach { a ->
                    val prompt = AnswerPrompts.firstOrNull { it.first == a.question }?.second ?: return@forEach
                    Panel(Modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp)) {
                        Column(Modifier.semantics(mergeDescendants = true) {}.padding(horizontal = 20.dp, vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(prompt, style = MaterialTheme.typography.labelLarge, color = palette.textMuted)
                            Text(a.answer, style = MaterialTheme.typography.bodyLarge.merge(ContentDirection), color = palette.text)
                        }
                    }
                }
                val facts = profile.detailFacts()
                val interests = profile.interests.mapNotNull(::interestLabel)
                if (facts.isNotEmpty() || interests.isNotEmpty()) {
                    Panel(Modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp)) {
                        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            if (facts.isNotEmpty()) {
                                Text("Lifestyle", style = MaterialTheme.typography.labelLarge, color = palette.textMuted)
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    facts.forEach { (icon, text) -> FactChip(icon, text, wrap = true) }
                                }
                            }
                            if (interests.isNotEmpty()) {
                                Text("Interests", style = MaterialTheme.typography.labelLarge, color = palette.textMuted)
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    interests.forEach { InterestChip(it) }
                                }
                            }
                        }
                    }
                }
                Spacer(Modifier.height(4.dp))
            }
            val words = contactWords(profile)
            // Actions stay in reach at the bottom while the profile scrolls.
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                if (onDecline != null) ActionButton("Decline", onDecline, Modifier.weight(1f), icon = Icons.Rounded.Close)
                if (onAccept != null) ActionButton(words.accept, onAccept, Modifier.weight(1f), prominent = true, icon = Icons.Rounded.Check)
                if (onInterest != null) ActionButton(words.ask, onInterest, Modifier.weight(1f), prominent = true, icon = if (words.friends) Icons.Outlined.WavingHand else Icons.Rounded.FavoriteBorder)
                words.line(profile.contact)?.let { contactLine ->
                    Text(contactLine, style = MaterialTheme.typography.bodyMedium, color = palette.textMuted, modifier = Modifier.weight(1f))
                }
                if (onWithdraw != null) ActionButton(words.withdraw, onWithdraw, Modifier.weight(1f), icon = Icons.AutoMirrored.Rounded.Undo)
                if (onFavorite != null) {
                    val fav = profile.favorite == true
                    GlassIconButton(
                        if (fav) Icons.Rounded.Star else Icons.Rounded.StarBorder,
                        if (fav) "Remove favourite" else "Add favourite",
                        { onFavorite(!fav) },
                        size = 48.dp,
                        iconTint = if (fav) palette.accent else null,
                        selected = fav,
                    )
                }
            }
        }
        if (notices != null) NoticeHost(notices)
        if (aboutBadge) AboutBadge(onDismiss = { aboutBadge = false })
        if (confirmBlock && onBlock != null) {
            BlockConfirm(profile.displayName, onConfirm = onBlock, onDismiss = { confirmBlock = false })
        }
    }
}

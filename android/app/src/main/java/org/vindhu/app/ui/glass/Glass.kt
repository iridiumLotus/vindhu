package org.vindhu.app.ui.glass

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeInput
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.glass.GlassStyle
import dev.chrisbanes.haze.glass.hazeGlass
import org.vindhu.app.ui.theme.LocalPalette

/** The backdrop every glass surface refracts. Set once at the root. */
val LocalHazeState = staticCompositionLocalOf<HazeState> { error("Glass used outside a haze source") }

/** The still page colour behind every screen. Glass on bars and floating buttons refracts this. */
@Composable
fun AppBackground(modifier: Modifier = Modifier) {
    Box(modifier.background(LocalPalette.current.base))
}

/**
 * A card or row. Solid by default: surface fill with a hairline edge. [glass] = true makes it
 * Liquid Glass, which is kept for chrome only (the tab bar, the chat composer, toasts).
 * [tint] is laid over the surface, e.g. accentSoft for a selected option.
 * A tap on it stays there: it would reach what lies behind, like a hidden photo behind the message box.
 */
@Composable
fun Panel(
    modifier: Modifier = Modifier,
    shape: RoundedCornerShape = RoundedCornerShape(16.dp),
    tint: Color? = null,
    glass: Boolean = false,
    interactionSource: MutableInteractionSource? = null,
    contentAlignment: Alignment = Alignment.TopStart,
    content: @Composable BoxScope.() -> Unit,
) {
    val palette = LocalPalette.current
    val solid = modifier.pointerInput(Unit) {}
    if (!glass) {
        Box(
            modifier = solid
                .background(palette.surface, shape)
                .then(if (tint != null) Modifier.background(tint, shape) else Modifier)
                .border(1.dp, palette.line, shape),
            contentAlignment = contentAlignment,
            content = content,
        )
        return
    }
    val style = remember(shape, tint, palette) {
        GlassStyle {
            shape(shape)
            tint(tint ?: palette.glassTint)
        }
    }
    Box(
        modifier = solid.hazeGlass(
            input = HazeInput.Sources(LocalHazeState.current),
            style = style,
            interactionSource = interactionSource,
        ),
        contentAlignment = contentAlignment,
        content = content,
    )
}

/** A wide button. [prominent] is the one solid-accent action on a screen; the rest are outlined surfaces. */
@Composable
fun ActionButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    prominent: Boolean = false,
    icon: ImageVector? = null,
    enabled: Boolean = true,
) {
    val palette = LocalPalette.current
    val fg = if (prominent) palette.onAccent else palette.text
    Row(
        modifier
            .defaultMinSize(minHeight = 48.dp)
            .alpha(if (enabled) 1f else 0.4f)
            .clip(CircleShape)
            .then(
                if (prominent) Modifier.background(palette.accent)
                else Modifier.background(palette.surface).border(1.dp, palette.line, CircleShape),
            )
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 20.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
    ) {
        if (icon != null) {
            Icon(icon, contentDescription = null, tint = fg, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(8.dp))
        }
        Text(text, color = fg, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
    }
}

/** A small solid round button inside a card: accent when [prominent], outlined otherwise. */
@Composable
fun CircleButton(
    icon: ImageVector,
    contentDescription: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    size: Dp = 48.dp,
    prominent: Boolean = false,
) {
    val palette = LocalPalette.current
    Box(
        modifier
            .size(size)
            .clip(CircleShape)
            .then(
                if (prominent) Modifier.background(palette.accent)
                else Modifier.background(palette.surface).border(1.dp, palette.line, CircleShape),
            )
            .clickable(role = Role.Button, onClickLabel = contentDescription, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription, tint = if (prominent) palette.onAccent else palette.textMuted, modifier = Modifier.size(22.dp))
    }
}

@Composable
fun GlassIconButton(
    icon: ImageVector,
    contentDescription: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    size: Dp = 48.dp,
    iconTint: Color? = null,
    selected: Boolean = false,
    enabled: Boolean = true,
    /** On top of a picture: a dark round background, so the icon shows on any colour. */
    onArt: Boolean = false,
) {
    val palette = LocalPalette.current
    val source = remember { MutableInteractionSource() }
    if (onArt) {
        // No glass here: it turns pale over light flowers and hides the icon.
        Box(
            modifier.size(size).alpha(if (enabled) 1f else 0.4f).background(Color.Black.copy(alpha = 0.55f), CircleShape)
                .clickable(interactionSource = source, indication = null, enabled = enabled, role = Role.Button, onClick = onClick),
            contentAlignment = Alignment.Center,
        ) {
            Icon(icon, contentDescription, tint = iconTint ?: Color.White, modifier = Modifier.size(size * 0.46f))
        }
        return
    }
    Panel(
        modifier = modifier
            .size(size)
            .alpha(if (enabled) 1f else 0.4f)
            .clickable(interactionSource = source, indication = null, enabled = enabled, role = Role.Button, onClick = onClick),
        shape = CircleShape,
        tint = if (selected) palette.accentSoft else null,
        glass = true,
        interactionSource = source,
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription, tint = iconTint ?: palette.text, modifier = Modifier.size(size * 0.46f))
    }
}

/** The label of the form field around a control, read out with it by screen readers. */
val LocalFieldLabel = compositionLocalOf<String?> { null }

/** A text field on a solid surface; [glass] = true for the chat composer. */
@Composable
fun TextInput(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    singleLine: Boolean = true,
    minLines: Int = 1,
    /** Taller text scrolls inside the field instead of growing it. */
    maxLines: Int = Int.MAX_VALUE,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    visualTransformation: VisualTransformation = VisualTransformation.None,
    leading: (@Composable () -> Unit)? = null,
    textStyle: TextStyle = MaterialTheme.typography.bodyLarge,
    glass: Boolean = false,
    /** What the field is for, for screen readers. */
    label: String? = LocalFieldLabel.current,
) {
    val palette = LocalPalette.current
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    Panel(modifier.fillMaxWidth(), shape = RoundedCornerShape(if (glass) 24.dp else 12.dp), glass = glass) {
        Row(
            // The edge around the text starts typing too.
            Modifier.pointerInput(Unit) { detectTapGestures { focus.requestFocus(); keyboard?.show() } }
                .padding(horizontal = 16.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (leading != null) {
                leading()
                Spacer(Modifier.width(10.dp))
            }
            Box(Modifier.weight(1f)) {
                if (value.isEmpty()) Text(placeholder, color = palette.textMuted, style = textStyle)
                BasicTextField(
                    value = value,
                    onValueChange = onValueChange,
                    singleLine = singleLine,
                    minLines = minLines,
                    maxLines = if (singleLine) 1 else maxLines,
                    keyboardOptions = keyboardOptions,
                    visualTransformation = visualTransformation,
                    textStyle = textStyle.copy(color = palette.text),
                    cursorBrush = SolidColor(palette.accent),
                    modifier = Modifier.fillMaxWidth().focusRequester(focus).then(
                        // With a value, both: the description is read instead of the text.
                        if (label == null) Modifier
                        else Modifier.semantics { contentDescription = if (value.isEmpty()) label else "$label, $value" },
                    ),
                )
            }
        }
    }
}

/** Small label above a form field or info cell: English on the left, Dhivehi on the right. */
@Composable
fun BilingualLabel(english: String, dhivehi: String, modifier: Modifier = Modifier) {
    val palette = LocalPalette.current
    Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(english, color = palette.textMuted, style = MaterialTheme.typography.labelMedium, modifier = Modifier.weight(1f))
        Text(dhivehi, color = palette.textMuted, style = org.vindhu.app.ui.theme.ThaanaLabel)
    }
}

@Composable
fun SectionGap(height: Dp = 16.dp) = Spacer(Modifier.height(height))

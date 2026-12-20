package org.vindhu.app.ui.theme

import android.content.res.Configuration
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

/** Plum-tinted neutrals and one accent, the same tokens as the website (web/index.html). */
@Immutable
data class VindhuPalette(
    val isDark: Boolean,
    /** Page background. */
    val base: Color,
    /** Cards and rows. */
    val surface: Color,
    /** Inputs and the other person's chat bubbles. */
    val raised: Color,
    /** Hairline borders. */
    val line: Color,
    val accent: Color,
    val accentSoft: Color,
    val onAccent: Color,
    val text: Color,
    val textMuted: Color,
    /** Tint for the Liquid Glass that's left on bars and floating buttons. */
    val glassTint: Color,
    val danger: Color,
)

val DarkPalette = VindhuPalette(
    isDark = true,
    base = Color(0xFF141016),
    surface = Color(0xFF1B161E),
    raised = Color(0xFF251F29),
    line = Color(0x14EFE9F1),
    accent = Color(0xFFCDA4F2),
    accentSoft = Color(0x29CDA4F2),
    onAccent = Color(0xFF1A141D),
    text = Color(0xFFEFE9F1),
    textMuted = Color(0xFFAAA1AE),
    glassTint = Color(0x1AFFFFFF),
    danger = Color(0xFFFF8A9A),
)

val LightPalette = VindhuPalette(
    isDark = false,
    base = Color(0xFFF8F5F7),
    surface = Color(0xFFFFFFFF),
    raised = Color(0xFFF1ECF0),
    line = Color(0x141F1724),
    accent = Color(0xFF6E2FA6),
    accentSoft = Color(0x1F6E2FA6),
    onAccent = Color(0xFFFFFFFF),
    text = Color(0xFF1F1724),
    textMuted = Color(0xFF5B5160),
    glassTint = Color(0x40FFFFFF),
    danger = Color(0xFFC4314B),
)

val LocalPalette = staticCompositionLocalOf { DarkPalette }

private val VindhuTypography = Typography().run {
    copy(
        displaySmall = displaySmall.copy(fontWeight = FontWeight.SemiBold, letterSpacing = (-0.5).sp),
        headlineMedium = headlineMedium.copy(fontWeight = FontWeight.SemiBold, letterSpacing = (-0.3).sp),
        titleLarge = titleLarge.copy(fontWeight = FontWeight.SemiBold),
        titleMedium = titleMedium.copy(fontWeight = FontWeight.SemiBold),
        labelSmall = labelSmall.copy(letterSpacing = 0.6.sp),
    )
}

/** Dhivehi (Thaana) labels render with the system Noto Sans Thaana. */
val ThaanaLabel = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Medium)

@Composable
fun VindhuTheme(dark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    val palette = if (dark) DarkPalette else LightPalette
    val scheme = if (dark) {
        darkColorScheme(
            primary = palette.accent,
            onPrimary = palette.onAccent,
            background = palette.base,
            surface = palette.base,
            surfaceContainerHigh = palette.surface,
            outlineVariant = palette.line,
            onSurface = palette.text,
            onBackground = palette.text,
            error = palette.danger,
        )
    } else {
        lightColorScheme(
            primary = palette.accent,
            onPrimary = palette.onAccent,
            background = palette.base,
            surface = palette.base,
            surfaceContainerHigh = palette.surface,
            outlineVariant = palette.line,
            onSurface = palette.text,
            onBackground = palette.text,
            error = palette.danger,
        )
    }
    // Haze picks light or dark glass from the configuration's night mode, so keep it in step
    // with the theme even when the theme is forced (screenshots, a future in-app toggle).
    val config = LocalConfiguration.current
    val themedConfig = remember(config, dark) {
        Configuration(config).apply {
            uiMode = (uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or
                (if (dark) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO)
        }
    }
    CompositionLocalProvider(LocalPalette provides palette, LocalConfiguration provides themedConfig) {
        MaterialTheme(colorScheme = scheme, typography = VindhuTypography, content = content)
    }
}

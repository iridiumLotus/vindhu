package org.vindhu.app.ui.components

import android.animation.ValueAnimator
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.PI
import kotlin.math.sin

/**
 * The app icon opening like a flower while the app starts: five equal hearts grow out of the middle
 * together. Then it loops for as long as it's on screen: two heartbeats, the flower folds, turns by
 * one heart and opens again. Same timeline as AnimatedLogo.swift on iOS.
 *
 * The five hearts always share one size, one turn and one moment: no heart leads or stands apart.
 * With animations switched off on the phone, the finished flower fades in and stays still.
 *
 * Shapes and colours are the launcher icon's, in its units: the circle shows the icon's middle 72 of
 * 108. The default size matches the Android 12+ launch splash circle (192dp, res/drawable/splash_tile.xml).
 */
@Composable
fun AnimatedLogo(modifier: Modifier = Modifier, size: Dp = 192.dp) {
    val still = remember { !ValueAnimator.areAnimatorsEnabled() }
    // Milliseconds since the logo appeared. Read only while drawing, so a frame never recomposes.
    var elapsed by remember { mutableFloatStateOf(0f) }
    LaunchedEffect(still) {
        val start = withFrameNanos { it }
        while (!still || elapsed < FADE_MS) withFrameNanos { elapsed = (it - start) / 1_000_000f }
    }
    Canvas(modifier.size(size).semantics { contentDescription = "Vindhu" }) {
        circle()
        if (still) flower(Pose(1f, 1f, 0f), clamp01(elapsed / FADE_MS)) else flower(poseAt(elapsed))
    }
}

/** One heart, pointing up, around the middle of the flower (0,0), in icon units. */
private const val HEART =
    "M0,-22.88 " +
    "C0.067,-22.88 0.183,-22.92 0.243,-23.004 C0.367,-23.176 0.429,-23.42 0.519,-23.613 C0.673,-23.947 0.842,-24.275 1.03,-24.591 " +
    "C2.26,-26.663 4.159,-27.923 6.642,-27.539 C8.257,-27.29 9.53,-26.268 10.284,-24.84 C10.684,-24.085 10.923,-23.251 11.055,-22.409 " +
    "C11.215,-21.383 11.194,-20.346 10.965,-19.333 C10.097,-15.484 6.11,-11.416 3.574,-8.541 C3.024,-7.919 2.478,-7.294 1.944,-6.659 " +
    "C1.637,-6.295 1.214,-5.628 0.763,-5.369 C0.637,-5.297 0.501,-5.237 0.359,-5.204 C0.241,-5.177 0.121,-5.161 0,-5.161 " +
    "C-0.121,-5.161 -0.241,-5.177 -0.359,-5.204 C-0.501,-5.237 -0.637,-5.297 -0.763,-5.369 C-1.214,-5.628 -1.637,-6.295 -1.944,-6.659 " +
    "C-2.478,-7.294 -3.024,-7.919 -3.574,-8.541 C-6.11,-11.416 -10.097,-15.484 -10.965,-19.333 C-11.194,-20.346 -11.215,-21.383 -11.055,-22.409 " +
    "C-10.923,-23.251 -10.684,-24.085 -10.284,-24.84 C-9.53,-26.268 -8.257,-27.29 -6.642,-27.539 C-4.159,-27.923 -2.26,-26.663 -1.03,-24.591 " +
    "C-0.842,-24.275 -0.673,-23.947 -0.519,-23.613 C-0.429,-23.42 -0.367,-23.176 -0.243,-23.004 C-0.183,-22.92 -0.067,-22.88 0,-22.88 Z"

private val Heart by lazy { PathParser().parsePathString(HEART).toPath() }

/** Pink towards the middle of the flower, white at the rim. */
private val HeartFill = Brush.linearGradient(
    0f to Color(0xFFFF86B8), 0.5f to Color(0xFFFFD0E2), 0.95f to Color.White,
    start = Offset(0f, -5f), end = Offset(0f, -26f),
)

private const val ICON = 72f
private const val INTRO_MS = 1100f
private const val LOOP_MS = 3600f
private const val FADE_MS = 300f

/** How all five hearts stand at one moment: how long and wide they are (1 = the icon) and the flower's turn. */
internal class Pose(val length: Float, val width: Float, val turn: Float)

internal fun poseAt(ms: Float): Pose {
    if (ms < INTRO_MS) {
        val length = easeOutBack(smooth(clamp01(ms / 1000f)))
        val width = length * (0.65f + 0.35f * smooth(clamp01((ms - 100f) / 800f)))
        return Pose(length, width, -72f * (1f - smooth(clamp01(ms / INTRO_MS))))
    }
    val u = (ms - INTRO_MS) % LOOP_MS
    val beat = 1f + 0.07f * pulse(u, 450f, 300f) + 0.05f * pulse(u, 770f, 380f)
    // 0 = open, 1 = folded.
    val fold = if (u < 2300f) easeInOut(clamp01((u - 1700f) / 600f)) else 1f - easeOutBack(smooth(clamp01((u - 2300f) / 900f)))
    // A fifth of a turn looks the same at rest: no jump between loops.
    return Pose(beat * (1f - 0.45f * fold), beat * (1f - 0.62f * fold), 72f * easeInOut(clamp01((u - 1700f) / 1500f)))
}

private fun clamp01(x: Float) = x.coerceIn(0f, 1f)

private fun smooth(x: Float) = x * x * (3f - 2f * x)

private fun easeInOut(x: Float): Float = if (x < 0.5f) 4f * x * x * x else 1f - (-2f * x + 2f).let { it * it * it } / 2f

/** Ease-out with a small overshoot. */
private fun easeOutBack(x: Float): Float {
    val c = 1.25f
    val y = x - 1f
    return 1f + (c + 1f) * y * y * y + c * y * y
}

/** 0 -> 1 -> 0 over [duration] from [start]. */
private fun pulse(u: Float, start: Float, duration: Float): Float {
    val x = (u - start) / duration
    return if (x <= 0f || x >= 1f) 0f else sin(PI.toFloat() * x).let { it * it }
}

/** The icon's background as a circle: the same picture as the launch splash. */
private fun DrawScope.circle() {
    val u = size.width / ICON
    drawCircle(
        Brush.linearGradient(
            0f to Color(0xFF3A22A0), 0.46f to Color(0xFF7A2A98), 1f to Color(0xFFC02A78),
            start = Offset(2f * u, -2f * u), end = Offset(70f * u, 74f * u),
        ),
    )
    drawCircle(Brush.radialGradient(listOf(Color(0x617C5CF0), Color(0x007C5CF0)), center = Offset(16f * u, 8f * u), radius = 46f * u))
}

private fun DrawScope.flower(pose: Pose, alpha: Float = 1f) {
    if (pose.length <= 0f || alpha <= 0f) return
    val u = size.width / ICON
    repeat(5) { i ->
        withTransform({
            translate(center.x, center.y)
            rotate(pose.turn + 72f * i, Offset.Zero)
            scale(pose.width * u, pose.length * u, Offset.Zero)
        }) { drawPath(Heart, HeartFill, alpha) }
    }
}

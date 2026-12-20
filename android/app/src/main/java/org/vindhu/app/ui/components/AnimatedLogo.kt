package org.vindhu.app.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.withFrameNanos
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.imageResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import org.vindhu.app.R
import kotlin.math.roundToInt

/**
 * The app icon assembling itself: the heart appears and the blossoms bloom one by one up its right
 * side. Then it loops for as long as it's on screen: the whole heart fills with flowers, the right
 * half turns solid (the icon mirrored), it fills again, and the left half turns solid (the icon
 * again). Used while the app starts.
 *
 * The pieces (res/drawable-nodpi/logo_*.png) are cut from the icon artwork; positions below are in
 * that artwork's pixels (547 x 450). The default size matches the Android 12+ launch splash circle (192dp).
 */
private class Piece(
    val res: Int, val x: Float, val y: Float, val w: Float, val h: Float, val cx: Float, val cy: Float,
    /** Whole blossoms turn; the ones cut off by the heart's edge don't. */
    val whole: Boolean = true,
    /** Gets a mirror image on the left half (not the tip blossom, which sits on the centre line). */
    val mirrored: Boolean = true,
)

private const val MARK_W = 547f
private const val MARK_H = 450f
private const val INTRO_MS = 1500f

private val Heart = Piece(R.drawable.logo_heart, 0f, 0f, 419f, 422f, 209.5f, 211.0f)
/** Bottom to top, so they bloom up the heart's right side. */
private val Blossoms = listOf(
    Piece(R.drawable.logo_blossom0, 226f, 322f, 133f, 128f, 292.5f, 386.0f, whole = true, mirrored = false),
    Piece(R.drawable.logo_blossom1, 306f, 221f, 135f, 129f, 373.5f, 285.5f, whole = true, mirrored = true),
    Piece(R.drawable.logo_blossom2, 376f, 128f, 134f, 130f, 443.0f, 193.0f, whole = true, mirrored = true),
    Piece(R.drawable.logo_blossom3, 451f, 70f, 96f, 91f, 499.0f, 115.5f, whole = true, mirrored = true),
    Piece(R.drawable.logo_blossom4, 329f, 4f, 137f, 129f, 397.5f, 68.5f, whole = true, mirrored = true),
    Piece(R.drawable.logo_blossom5, 445f, 13f, 72f, 72f, 481.0f, 49.0f, whole = false, mirrored = true),
)

/** 0..1 progress of a step that starts at [startMs] and lasts [durMs] on the intro timeline. */
private fun step(t: Float, startMs: Float, durMs: Float) = ((t * INTRO_MS - startMs) / durMs).coerceIn(0f, 1f)

/** Ease-out with a small overshoot, for things that pop into place. */
private fun easeOutBack(x: Float): Float {
    val c = 1.7f
    val y = x - 1f
    return 1f + (c + 1f) * y * y * y + c * y * y
}

/** Mirror line of the mark: the heart's vertical centre. */
private const val AXIS = 273.5f

/** Whole blossoms with their purple outline and centre, used to fill the flower heart (drawn on top, so they stay distinct). */
private val Stickers = listOf(
    Piece(R.drawable.logo_sticker0, 0f, 0f, 153f, 145f, 76.5f, 72.5f),
    Piece(R.drawable.logo_sticker1, 0f, 0f, 150f, 146f, 75.0f, 73.0f),
    Piece(R.drawable.logo_sticker2, 0f, 0f, 151f, 145f, 75.5f, 72.5f),
    Piece(R.drawable.logo_sticker3, 0f, 0f, 149f, 144f, 74.5f, 72.0f),
)

/** Where extra blossoms bloom so the flower heart has no gaps (artwork pixels). */
private val Fills = listOf(
    Offset(273.0f, 165.0f), Offset(273.0f, 267.0f), Offset(362.0f, 152.0f), Offset(185.0f, 152.0f), Offset(311.0f, 82.0f), Offset(236.0f, 82.0f), Offset(211.0f, 362.0f), Offset(336.0f, 362.0f), Offset(333.0f, 222.0f), Offset(214.0f, 222.0f), Offset(102.0f, 266.0f), Offset(445.0f, 266.0f), Offset(315.0f, 321.0f), Offset(232.0f, 321.0f), Offset(116.0f, 127.0f), Offset(431.0f, 127.0f), Offset(44.0f, 178.0f), Offset(503.0f, 178.0f), Offset(393.0f, 228.0f), Offset(154.0f, 228.0f),
)


/** One loop after the intro: icon, flowers, mirrored icon, flowers, icon (see [AnimatedLogo]). */
private const val LOOP_MS = 8000f
/** When each change starts within the loop; each takes [CHANGE_MS]. */
private const val TO_FLOWERS_1 = 700f
private const val TO_MIRRORED = 2700f
private const val TO_FLOWERS_2 = 4400f
private const val TO_ICON = 6400f
private const val CHANGE_MS = 1000f

private fun clamp01(x: Float) = x.coerceIn(0f, 1f)

private fun easeInOut(x: Float): Float = if (x < 0.5f) 4f * x * x * x else 1f - (-2f * x + 2f).let { it * it * it } / 2f

/** 0 -> 1 over one change starting at [start]. */
private fun ramp(u: Float, start: Float) = easeInOut(clamp01((u - start) / CHANGE_MS))

@Composable
fun AnimatedLogo(modifier: Modifier = Modifier, size: Dp = 192.dp) {
    val res = LocalContext.current.resources
    val images: Map<Int, ImageBitmap> = remember {
        (listOf(Heart) + Blossoms + Stickers).associate { it.res to ImageBitmap.imageResource(res, it.res) }
    }
    // Milliseconds since the logo appeared; drives the intro and then the endless loop.
    val elapsed by produceState(0f) {
        val start = withFrameNanos { it }
        while (true) withFrameNanos { value = (it - start) / 1_000_000f }
    }
    val t = clamp01(elapsed / INTRO_MS)
    val u = if (elapsed >= INTRO_MS) (elapsed - INTRO_MS) % LOOP_MS else -1f

    Box(
        modifier.size(size).semantics { contentDescription = "Vindhu" },
        contentAlignment = Alignment.Center,
    ) {
        Canvas(Modifier.fillMaxSize()) {
            // The icon's gradient circle (same as the launch splash and the launcher icon background).
            drawCircle(Brush.linearGradient(listOf(Color(0xFF382585), Color(0xFFE33D7A)), Offset.Zero, Offset(this.size.width, this.size.height)))
            // The mark fills 60% of the circle, a touch above centre like the launcher icon.
            val s = this.size.width * 0.6f / MARK_W
            val origin = Offset((this.size.width - MARK_W * s) / 2f, (this.size.height - MARK_H * s) / 2f - this.size.height * 0.01f)

            // How solid each half is: the left half in the icon, the right half in its mirror image, neither when
            // the whole heart is flowers. Each blossom follows with a small delay so they ripple.
            fun left(d: Float) = if (u < 0f) 1f else 1f - ramp(u - d, TO_FLOWERS_1) + ramp(u - d, TO_ICON)
            fun right(d: Float) = if (u < 0f) 0f else ramp(u - d, TO_MIRRORED) - ramp(u - d, TO_FLOWERS_2)
            // Each change turns the blossoms a fifth of a turn, which looks the same at rest: no jump between loops.
            val turn = if (u < 0f) 0f else 72f * (ramp(u, TO_FLOWERS_1) + ramp(u, TO_MIRRORED) + ramp(u, TO_FLOWERS_2) + ramp(u, TO_ICON))

            val h = step(t, 0f, 450f)
            piece(images, Heart, origin, s, alpha = h * left(0f), scale = 0.7f + 0.3f * easeOutBack(h))
            piece(images, Heart, origin, s, alpha = right(0f), mirror = true)
            if (u >= 0f) {
                Blossoms.forEachIndexed { i, b ->
                    // The icon's blossoms mirrored onto the left half.
                    val v = 1f - left(i * 60f)
                    if (b.mirrored && v > 0f) {
                        piece(images, b, origin, s, alpha = clamp01(v * 2f), scale = easeOutBack(v), rotation = if (b.whole) turn else 0f, mirror = true)
                    }
                }
            }
            Blossoms.forEachIndexed { i, b ->
                val p = step(t, 400f + i * 140f, 480f)
                // The tip blossom sits on the centre line, so it stays in the mirrored icon too.
                val v = if (b.mirrored) 1f - right(i * 60f) else 1f
                piece(images, b, origin, s, alpha = (p * 2f).coerceAtMost(1f) * clamp01(v * 2f), scale = easeOutBack(p) * easeOutBack(v),
                    rotation = -90f * (1f - p) + if (b.whole) turn else 0f)
            }
            // Fill the whole heart while it's all flowers; drawn last so they sit on top and cover every gap.
            if (u >= 0f) {
                Fills.forEachIndexed { i, f ->
                    val v = 1f - left(i * 30f) - right(i * 30f)
                    if (v > 0f) {
                        val st = Stickers[i % Stickers.size]
                        piece(images, st, origin, s, alpha = clamp01(v * 2f), scale = 0.85f * easeOutBack(v), rotation = 37f * i + turn,
                            dx = f.x - st.cx, dy = f.y - st.cy)
                    }
                }
            }
        }
    }
}

private fun DrawScope.piece(
    images: Map<Int, ImageBitmap>, p: Piece, origin: Offset, s: Float,
    alpha: Float, scale: Float = 1f, rotation: Float = 0f, dx: Float = 0f, dy: Float = 0f, mirror: Boolean = false,
) {
    if (alpha <= 0f || scale <= 0f) return
    val pivot = Offset(origin.x + p.cx * s, origin.y + p.cy * s)
    withTransform({
        if (mirror) scale(-1f, 1f, Offset(origin.x + AXIS * s, origin.y))
        translate(dx * s, dy * s)
        rotate(rotation, pivot)
        scale(scale, scale, pivot)
    }) {
        drawImage(
            images.getValue(p.res),
            dstOffset = IntOffset((origin.x + p.x * s).roundToInt(), (origin.y + p.y * s).roundToInt()),
            dstSize = IntSize((p.w * s).roundToInt().coerceAtLeast(1), (p.h * s).roundToInt().coerceAtLeast(1)),
            alpha = alpha.coerceIn(0f, 1f),
        )
    }
}

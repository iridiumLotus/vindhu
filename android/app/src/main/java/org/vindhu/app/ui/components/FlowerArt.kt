package org.vindhu.app.ui.components

import androidx.compose.foundation.Image
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.imageResource
import org.vindhu.app.R
import kotlin.math.cos
import kotlin.math.sin

// Profile card art: tropical flowers (art 0-14,
// res/drawable-nodpi/flower_NN.jpg) and sea and island scenes (art 15-24, sea_NN.jpg) for people who'd rather
// not have a flower. The same images and order are in ios/Vindhu/Assets.xcassets/Flowers and /Sea.

/** Picker order: neighbouring tiles always differ in flower and background colour. */
private val FlowerImages = listOf(
    R.drawable.flower_00, // red hibiscus
    R.drawable.flower_01, // white frangipani
    R.drawable.flower_02, // purple orchid
    R.drawable.flower_03, // orange ixora
    R.drawable.flower_04, // pink lotus
    R.drawable.flower_05, // jasmine
    R.drawable.flower_06, // magenta bougainvillea
    R.drawable.flower_07, // red rose
    R.drawable.flower_08, // yellow sea hibiscus
    R.drawable.flower_09, // pink frangipani
    R.drawable.flower_10, // white orchid
    R.drawable.flower_11, // white lotus
    R.drawable.flower_12, // red ixora
    R.drawable.flower_13, // pink rose
    R.drawable.flower_14, // orange bougainvillea
)

/** Sea and island scenes, art 15-24. Picker order: neighbouring tiles differ in colour. */
private val SeaImages = listOf(
    R.drawable.sea_00, // coral reef
    R.drawable.sea_01, // palms at sunset
    R.drawable.sea_02, // wave
    R.drawable.sea_03, // seashell and starfish
    R.drawable.sea_04, // manta ray
    R.drawable.sea_05, // dhoni
    R.drawable.sea_06, // moon over the sea
    R.drawable.sea_07, // sandbank
    R.drawable.sea_08, // island and lagoon
    R.drawable.sea_09, // sea turtle
)

private val CardImages = FlowerImages + SeaImages

/** Flowers are art 0 until this; the sea scenes follow. */
val FLOWER_STYLES = FlowerImages.size

/** How many card designs people can pick from (the API accepts 0 until this). */
val ART_STYLES = CardImages.size

/**
 * Colours offered for each picture: original (null), then hue shifts in degrees. The shift turns the whole picture,
 * leaves, sand and water too, so only the ones that look right are here. Same lists as artHues on iOS.
 * The API takes any shift, and a colour saved before stays as it was.
 */
private val ArtHues: List<List<Int?>> = listOf(
    listOf(null, 270, 315), // red hibiscus
    listOf(null, 270, 315), // white frangipani
    listOf(null, 45, 90, 315), // purple orchid
    listOf(null, 270, 315), // orange ixora
    listOf(null, 270, 315), // pink lotus
    listOf(null, 90, 180, 225), // jasmine
    listOf(null, 45, 90, 315), // magenta bougainvillea
    listOf(null, 270, 315), // red rose
    listOf(null, 270, 315), // yellow sea hibiscus
    listOf(null, 270, 315), // pink frangipani
    listOf(null, 180, 225, 315), // white orchid
    listOf(null, 225, 270, 315), // white lotus
    listOf(null, 270, 315), // red ixora
    listOf(null, 45, 270, 315), // pink rose
    listOf(null, 270, 315), // orange bougainvillea
    listOf(null, 45, 315), // coral reef
    listOf(null, 225, 270, 315), // palms at sunset
    listOf(null, 45, 90, 315), // wave
    listOf(null, 270, 315), // seashell and starfish
    listOf(null, 45, 315), // manta ray
    listOf(null, 45, 270, 315), // dhoni
    listOf(null, 45, 90, 315), // moon over the sea
    listOf(null, 45, 315), // sandbank
    listOf(null, 45, 315), // island and lagoon
    listOf(null, 45, 315), // sea turtle
)

/** The colours to offer for a picture, Auto's included. */
fun artHues(seed: String, art: Int?): List<Int?> = ArtHues[artIndex(seed, art)]

/** Rotates hues by [degrees], keeping brightness (the SVG/CSS hue-rotate matrix, like SwiftUI's hueRotation). */
private fun hueRotation(degrees: Int): ColorMatrix {
    val a = Math.toRadians(degrees.toDouble())
    val c = cos(a).toFloat()
    val s = sin(a).toFloat()
    return ColorMatrix(
        floatArrayOf(
            0.213f + c * 0.787f - s * 0.213f, 0.715f - c * 0.715f - s * 0.715f, 0.072f - c * 0.072f + s * 0.928f, 0f, 0f,
            0.213f - c * 0.213f + s * 0.143f, 0.715f + c * 0.285f + s * 0.140f, 0.072f - c * 0.072f - s * 0.283f, 0f, 0f,
            0.213f - c * 0.213f - s * 0.787f, 0.715f - c * 0.715f + s * 0.715f, 0.072f + c * 0.928f + s * 0.072f, 0f, 0f,
            0f, 0f, 0f, 1f, 0f,
        ),
    )
}

/** Same as the iOS stableHash: Java's String.hashCode with the sign bit cleared. */
private fun stableHash(s: String): Int = s.hashCode() and 0x7FFFFFFF

/** The picked art, or a flower chosen from the person's id so it never changes for them. */
private fun artIndex(seed: String, art: Int?): Int =
    if (art != null && art in 0 until ART_STYLES) art else stableHash(seed) % FLOWER_STYLES

/** Decoded once and shared, so a list of avatars doesn't hold many copies of the same picture. */
private val bitmaps = HashMap<Int, ImageBitmap>()

/**
 * Flower art per person. Vindhu doesn't show photos before a match, so every card gets a tropical
 * flower: the one the person picked ([art]), or one chosen from [seed] (their id), optionally recoloured
 * by [hue] degrees. The main bloom sits in the upper part of each picture, so it's cropped from the top.
 */
@Composable
fun ProfileArt(seed: String, art: Int? = null, hue: Int? = null, modifier: Modifier = Modifier) {
    val id = CardImages[artIndex(seed, art)]
    val resources = LocalContext.current.resources
    val bitmap = remember(id) { bitmaps.getOrPut(id) { ImageBitmap.imageResource(resources, id) } }
    val filter = remember(hue) { hue?.takeIf { it in 1..359 }?.let { ColorFilter.colorMatrix(hueRotation(it)) } }
    Image(
        bitmap, contentDescription = null, modifier = modifier,
        alignment = Alignment.TopCenter, contentScale = ContentScale.Crop, colorFilter = filter,
    )
}

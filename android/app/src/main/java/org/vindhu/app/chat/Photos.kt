package org.vindhu.app.chat

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.vindhu.app.data.FriendlyException
import org.vindhu.app.data.PreparedPhoto
import java.io.ByteArrayOutputStream
import kotlin.math.max
import kotlin.math.roundToInt

/** Longest side of a sent photo, and of its thumbnail, in pixels. */
private const val PHOTO_MAX_PX = 1600
private const val THUMB_MAX_PX = 480

/**
 * Turns a picked image into a photo to send: upright, at most [PHOTO_MAX_PX] on its longest side,
 * re-encoded as JPEG. Re-encoding drops all metadata, so the photo carries no location, camera or
 * date. A small thumbnail goes with it so chats show photos quickly.
 */
suspend fun preparePhoto(context: Context, uri: Uri): PreparedPhoto = withContext(Dispatchers.Default) {
    val bitmap = try {
        decode(context, uri)
    } catch (e: Exception) {
        throw FriendlyException("Couldn't open that photo. Try another one.")
    }
    try {
        val full = bitmap.scaledTo(PHOTO_MAX_PX)
        val thumb = full.scaledTo(THUMB_MAX_PX)
        PreparedPhoto(
            jpeg = full.jpeg(82),
            width = full.width,
            height = full.height,
            thumb = thumb.jpeg(70),
            thumbWidth = thumb.width,
            thumbHeight = thumb.height,
        )
    } finally {
        bitmap.recycle()
    }
}

private fun decode(context: Context, uri: Uri): Bitmap {
    if (Build.VERSION.SDK_INT >= 28) {
        // ImageDecoder applies the photo's rotation itself, and can shrink while decoding.
        val source = ImageDecoder.createSource(context.contentResolver, uri)
        return ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            val longest = max(info.size.width, info.size.height)
            if (longest > PHOTO_MAX_PX * 2) {
                val scale = PHOTO_MAX_PX * 2f / longest
                decoder.setTargetSize((info.size.width * scale).roundToInt(), (info.size.height * scale).roundToInt())
            }
        }
    }
    val resolver = context.contentResolver
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    resolver.openInputStream(uri).use { BitmapFactory.decodeStream(it, null, bounds) }
    var sample = 1
    while (max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= PHOTO_MAX_PX) sample *= 2
    val decoded = resolver.openInputStream(uri).use {
        BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
    } ?: throw IllegalArgumentException("not an image")
    val degrees = resolver.openInputStream(uri).use { stream ->
        when (stream?.let { ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL) }) {
            ExifInterface.ORIENTATION_ROTATE_90 -> 90f
            ExifInterface.ORIENTATION_ROTATE_180 -> 180f
            ExifInterface.ORIENTATION_ROTATE_270 -> 270f
            else -> 0f
        }
    }
    if (degrees == 0f) return decoded
    val rotated = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, Matrix().apply { postRotate(degrees) }, true)
    if (rotated !== decoded) decoded.recycle()
    return rotated
}

private fun Bitmap.scaledTo(maxPx: Int): Bitmap {
    val longest = max(width, height)
    if (longest <= maxPx) return this
    val scale = maxPx.toFloat() / longest
    return Bitmap.createScaledBitmap(this, (width * scale).roundToInt().coerceAtLeast(1), (height * scale).roundToInt().coerceAtLeast(1), true)
}

private fun Bitmap.jpeg(quality: Int): ByteArray {
    // JPEG has no transparency: transparent parts would turn black, so they go on white.
    val opaque = if (hasAlpha()) {
        Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).also {
            Canvas(it).apply { drawColor(Color.WHITE); drawBitmap(this@jpeg, 0f, 0f, null) }
        }
    } else this
    return ByteArrayOutputStream().use { out ->
        opaque.compress(Bitmap.CompressFormat.JPEG, quality, out)
        out.toByteArray()
    }
}

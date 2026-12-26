package io.github.quaint666.gom.core.send

import android.graphics.Bitmap
import android.graphics.ImageDecoder
import io.github.quaint666.gom.core.e2e.cleanName
import io.github.quaint666.gom.core.e2e.pictureInfo
import io.github.quaint666.gom.core.e2e.stripMoving
import io.github.quaint666.gom.core.number
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.nio.ByteBuffer

/**
 * A picture made ready for an encrypted chat on this phone, as the server makes one it can read (MED-2, E2E-10), as the web's
 * `pictures.ts`: a still one is drawn again, upright and scaled, so nothing of the original is kept; a moving one keeps its frames
 * and loses what is beside them.
 */

/** A picture drawn again, as WebP. */
class Drawn(val bytes: ByteArray, val width: Int, val height: Int)

/** The picture (its first frame) no larger than [edge] on its longer side; null when it cannot be read. */
fun interface Draw {
    fun draw(source: ByteArray, edge: Int, quality: Int): Drawn?
}

sealed interface Prepared {
    /** What is sealed and sent: the picture and its small version, and what the message says of them. */
    class Picture(val main: ByteArray, val small: ByteArray, val width: Int, val height: Int, val anim: Boolean,
        val name: String) : Prepared

    /** Why it is not sent, as a code of the server's. */
    class Refused(val code: String) : Prepared
}

/** [limits] are the server's. */
fun preparePicture(bytes: ByteArray, name: String, limits: Map<String, Any>, draw: Draw = phoneDraw): Prepared {
    val edge = limits.number("imageEdge")
    val thumb = limits.number("thumbEdge")
    // Not read yet: it waits for them.
    if (edge <= 0 || thumb <= 0) return Prepared.Refused("network")
    val info = pictureInfo(bytes) ?: return Prepared.Refused("invalid_image")
    if (bytes.size > limits.number("imageBytes")) return Prepared.Refused("too_large")
    if (!info.within(limits.number("imagePixels"))) return Prepared.Refused("image_dimensions")
    fun named(extension: String) = cleanName(name.substringBeforeLast('.').ifEmpty { "image" } + ".$extension")
    fun small(source: ByteArray) = draw.draw(source, thumb, limits.number("thumbQuality"))

    if (info.frames > 1 && (info.type == "image/gif" || info.type == "image/webp")) {
        if (bytes.size > limits.number("animatedBytes")) return Prepared.Refused("animated_too_large")
        if (!info.within(limits.number("imagePixels"), limits.number("animatedFrames"), limits.number("animatedPixels"))) {
            return Prepared.Refused("image_dimensions")
        }
        val stripped = stripMoving(bytes) ?: return Prepared.Refused("invalid_image")
        val still = small(stripped) ?: return Prepared.Refused("invalid_image")
        return Prepared.Picture(stripped, still.bytes, info.width, info.height, true,
            named(if (info.type == "image/gif") "gif" else "webp"))
    }
    val main = draw.draw(bytes, edge, limits.number("imageQuality")) ?: return Prepared.Refused("invalid_image")
    val still = small(main.bytes) ?: return Prepared.Refused("invalid_image")
    return Prepared.Picture(main.bytes, still.bytes, main.width, main.height, false, named("webp"))
}

/** Android's decoder turns the picture upright as its file says, and what it writes carries nothing of the original. */
val phoneDraw = Draw { source, edge, quality ->
    try {
        val bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(source))) { decoder, info, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            val longest = maxOf(info.size.width, info.size.height)
            if (longest > edge) {
                decoder.setTargetSize(maxOf(1, info.size.width * edge / longest), maxOf(1, info.size.height * edge / longest))
            }
        }
        val out = ByteArrayOutputStream()
        if (bitmap.compress(Bitmap.CompressFormat.WEBP_LOSSY, quality, out)) Drawn(out.toByteArray(), bitmap.width, bitmap.height)
        else null
    } catch (_: IOException) {
        null
    }
}

package io.github.quaint666.gom.core.stickers

import android.animation.ValueAnimator
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.graphics.drawable.AnimatedImageDrawable
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.util.LruCache
import androidx.core.graphics.decodeBitmap
import io.github.quaint666.gom.core.GomHttp
import io.github.quaint666.gom.shared.Lists
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentHashMap

private const val MOST_BYTES = 32 * 1024 * 1024

private val CUSTOM = Regex(Lists.CUSTOM_STICKER)

/** A code of Gom's own: code points in hex. Nothing else is looked for among the app's pictures (MED-11). */
private val OWN = Regex("^[0-9a-f]+(_[0-9a-f]+)*$")

fun isCustomSticker(code: String): Boolean = CUSTOM.matches(code)

/** The emoji a sticker of Gom's own shows, for TalkBack; nothing for anyone else's. */
fun stickerName(code: String): String = if (!OWN.matches(code)) "" else code.split('_')
    .mapNotNull { part -> part.toIntOrNull(16)?.takeIf(Character::isValidCodePoint) }
    .joinToString("") { String(Character.toChars(it)) }

/** What a sticker draws. */
sealed interface Art {
    data class Still(val bitmap: Bitmap) : Art

    /** A moving one: its bytes, as each place that shows it needs a drawable of its own. */
    class Moving(val bytes: ByteArray) : Art

    /** Its pack was removed (MED-16): nothing is drawn. */
    data object Gone : Art
}

/** A drawable of a moving sticker, or of anything else read from [bytes]; null when they are no picture. */
fun decodeSticker(bytes: ByteArray): Drawable? = try {
    ImageDecoder.decodeDrawable(ImageDecoder.createSource(ByteBuffer.wrap(bytes)))
} catch (_: IOException) {
    null
}

/** Starts [drawable] where it moves and [animate]: with Android's animations off it stays still (MED-42). */
fun play(drawable: Drawable?, animate: Boolean = ValueAnimator.areAnimatorsEnabled()) {
    val moving = drawable as? AnimatedImageDrawable ?: return
    if (animate) moving.start() else moving.stop()
}

/**
 * The pictures of stickers. Gom's own are built into the app ([bundled]), WebP drawn from the pages' SVG files by the build
 * (`kotlin/stickers.mjs`); anyone else's is asked of the server and kept
 * in [folder], the app's private storage, so that one once shown is drawn with no connection (MED-40). Blocks: never on the main
 * thread.
 */
class StickerArt(private val http: GomHttp, private val folder: File) {
    var bundled: (String) -> InputStream = { throw IOException("no pictures") }

    private val cache = object : LruCache<String, Art>(MOST_BYTES) {
        override fun sizeOf(key: String, value: Art): Int = when (value) {
            is Art.Still -> value.bitmap.byteCount
            is Art.Moving -> value.bytes.size
            Art.Gone -> 1
        }
    }
    private val checked = ConcurrentHashMap.newKeySet<String>()

    /** [px] is how large it is shown: one of Gom's own is read at no more than that. */
    fun held(code: String, px: Int): Art? = cache.get(key(code, px))

    /** Null when it cannot be had now. */
    fun load(code: String, px: Int): Art? {
        held(code, px)?.let { return it }
        val art = when {
            isCustomSticker(code) -> custom(code)
            OWN.matches(code) -> own(code, px)
            else -> null
        } ?: return null
        cache.put(key(code, px), art)
        return art
    }

    /**
     * Asks the server once, while the app runs, whether a kept sticker is still there: one of a removed pack stops showing
     * (MED-26). Null when nothing changed, or it cannot be asked now.
     */
    fun check(code: String): Art? {
        if (!isCustomSticker(code) || !checked.add(code)) return null
        return when (fetch(code)) {
            is Fetched.Picture -> null
            Fetched.Removed -> Art.Gone
            Fetched.Unreached -> {
                checked.remove(code)
                null
            }
        }
    }

    /** Removes what is kept: the person signed out (ACC-41). */
    fun forget() {
        cache.evictAll()
        checked.clear()
        folder.deleteRecursively()
    }

    private fun key(code: String, px: Int) = if (isCustomSticker(code)) code else "$code@$px"

    private fun own(code: String, px: Int): Art? = try {
        val bytes = bundled(code).use { it.readBytes() }
        Art.Still(ImageDecoder.createSource(ByteBuffer.wrap(bytes)).decodeBitmap { info, _ ->
            val longer = maxOf(info.size.width, info.size.height)
            if (px < longer) setTargetSize(info.size.width * px / longer, info.size.height * px / longer)
            // Its pixels can then be read, as a test does.
            allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        })
    } catch (_: IOException) {
        null
    }

    private fun custom(code: String): Art? {
        val file = File(folder, code)
        val kept = try {
            file.readBytes()
        } catch (_: IOException) {
            null
        }
        val bytes = kept ?: when (val fetched = fetch(code)) {
            is Fetched.Picture -> fetched.bytes.also { checked.add(code) }
            Fetched.Removed -> return Art.Gone
            Fetched.Unreached -> return null
        }
        return when (val drawable = decodeSticker(bytes)) {
            is AnimatedImageDrawable -> Art.Moving(bytes)
            is BitmapDrawable -> Art.Still(drawable.bitmap)
            else -> null
        }
    }

    private sealed interface Fetched {
        class Picture(val bytes: ByteArray) : Fetched
        data object Removed : Fetched
        data object Unreached : Fetched
    }

    /** Asks for a custom sticker's picture, and keeps it, or removes what was kept of one that is gone. */
    private fun fetch(code: String): Fetched = try {
        // The code was matched whole: it is a name, never a path.
        http.execute(http.request("/api/stickers/${code.drop(2)}").header("Accept", "*/*").build()).use { answer ->
            when {
                answer.isSuccessful -> Fetched.Picture(answer.body.bytes().also { keep(code, it) })
                answer.code == 404 -> {
                    File(folder, code).delete()
                    cache.put(code, Art.Gone)
                    Fetched.Removed
                }
                else -> Fetched.Unreached
            }
        }
    } catch (_: IOException) {
        Fetched.Unreached
    }

    private fun keep(code: String, bytes: ByteArray) {
        // Not kept when the phone has no room: it is asked for again.
        try {
            folder.mkdirs()
            val part = File(folder, "$code.part")
            part.writeBytes(bytes)
            part.renameTo(File(folder, code))
        } catch (_: IOException) {
        }
    }
}

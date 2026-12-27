package io.github.quaint666.gom.core.e2e

/**
 * A picture known by its first bytes, its size and how many frames it has, read from its headers before anything decodes it: a few
 * kilobytes can describe a picture of many gigabytes (E2E-10). The same as the web's `pictureinfo.ts`.
 */
data class PictureInfo(val type: String, val width: Int, val height: Int, val frames: Int) {
    private val pixels get() = width.toLong() * height

    /** Within the pixel and frame limits, those given never past what any device shows. */
    fun within(pixelLimit: Int = Ceiling.PIXELS, frameLimit: Int = Ceiling.FRAMES, allFrames: Int = Ceiling.FRAME_PIXELS): Boolean =
        pixels <= minOf(pixelLimit, Ceiling.PIXELS) && frames <= minOf(frameLimit, Ceiling.FRAMES) &&
            (frames == 1 || pixels * frames <= minOf(allFrames, Ceiling.FRAME_PIXELS))
}

internal fun ByteArray.says(at: Int, text: String): Boolean =
    at + text.length <= size && text.indices.all { this[at + it] == text[it].code.toByte() }

internal fun ByteArray.byte(at: Int): Int = this[at].toInt() and 0xff
private fun ByteArray.u16(at: Int) = byte(at) shl 8 or byte(at + 1)
internal fun ByteArray.le16(at: Int) = byte(at) or (byte(at + 1) shl 8)
private fun ByteArray.le24(at: Int) = le16(at) or (byte(at + 2) shl 16)
internal fun ByteArray.le32(at: Int): Long = le16(at).toLong() or (le16(at + 2).toLong() shl 16)
private fun ByteArray.u32(at: Int): Long = (u16(at).toLong() shl 16) or u16(at + 2).toLong()

/** What the first bytes say it is, or null when it is not a picture. */
fun pictureType(b: ByteArray): String? = when {
    b.size >= 3 && b.byte(0) == 0xff && b.byte(1) == 0xd8 && b.byte(2) == 0xff -> "image/jpeg"
    b.size >= 8 && b.byte(0) == 0x89 && b.says(1, "PNG\r\n\u001a\n") -> "image/png"
    b.says(0, "RIFF") && b.says(8, "WEBP") -> "image/webp"
    b.says(0, "GIF87a") || b.says(0, "GIF89a") -> "image/gif"
    else -> null
}

private class Size(val width: Long, val height: Long, val frames: Int = 1)

private fun jpeg(b: ByteArray): Size? {
    var at = 2
    while (at + 4 <= b.size) {
        if (b.byte(at) != 0xff) return null
        val marker = b.byte(at + 1)
        if (marker == 0xff) {
            at++
            continue
        }
        if (marker == 0x01 || marker in 0xd0..0xd9) {
            at += 2
            continue
        }
        // A start of frame: every marker from C0 to CF but the three that are tables.
        if (marker in 0xc0..0xcf && marker != 0xc4 && marker != 0xc8 && marker != 0xcc) {
            return if (at + 9 <= b.size) Size(b.u16(at + 7).toLong(), b.u16(at + 5).toLong()) else null
        }
        if (marker == 0xda) return null
        at += 2 + b.u16(at + 2)
    }
    return null
}

internal fun colourTable(packed: Int): Int = if (packed and 0x80 != 0) 3 * (2 shl (packed and 7)) else 0

/** A GIF's screen and frames. A frame reaching past the screen counts, as a decoder may make room for it. */
private fun gif(b: ByteArray): Size? {
    if (b.size < 13) return null
    var width = b.le16(6)
    var height = b.le16(8)
    var frames = 0
    var at = 13 + colourTable(b.byte(10))
    while (at < b.size && b.byte(at) != 0x3b) {
        if (b.byte(at) == 0x2c) {
            if (at + 10 > b.size) return null
            width = maxOf(width, b.le16(at + 1) + b.le16(at + 5))
            height = maxOf(height, b.le16(at + 3) + b.le16(at + 7))
            frames++
            at += 10 + colourTable(b.byte(at + 9)) + 1
        } else if (b.byte(at) == 0x21) {
            at += 2
        } else {
            return null
        }
        while (at < b.size && b.byte(at) != 0) at += 1 + b.byte(at)
        if (at >= b.size) return null
        at++
    }
    return if (frames == 0) null else Size(width.toLong(), height.toLong(), frames)
}

/** A WebP's canvas and pictures, the largest of what its parts say. */
private fun webp(b: ByteArray): Size? {
    var width = 0L
    var height = 0L
    var frames = 0
    fun take(w: Int, h: Int) {
        width = maxOf(width, w.toLong())
        height = maxOf(height, h.toLong())
    }
    var at = 12
    while (at + 8 <= b.size) {
        val size = b.le32(at + 4)
        val data = at + 8
        if (size > b.size - data) return null
        if (b.says(at, "VP8X") && size >= 10) take(b.le24(data + 4) + 1, b.le24(data + 7) + 1)
        else if (b.says(at, "ANMF")) frames++
        else if (b.says(at, "VP8 ") && size >= 10) take(b.le16(data + 6) and 0x3fff, b.le16(data + 8) and 0x3fff)
        else if (b.says(at, "VP8L") && size >= 5) {
            val bits = b.le32(data + 1)
            take((bits and 0x3fff).toInt() + 1, ((bits shr 14) and 0x3fff).toInt() + 1)
        }
        at = data + size.toInt() + (size.toInt() and 1)
    }
    return Size(width, height, maxOf(1, frames))
}

/** Null when it is not a picture, or its headers cannot be walked. */
fun pictureInfo(b: ByteArray): PictureInfo? {
    val type = pictureType(b) ?: return null
    val size = when (type) {
        "image/jpeg" -> jpeg(b)
        "image/gif" -> gif(b)
        "image/webp" -> webp(b)
        else -> if (b.size >= 24 && b.says(12, "IHDR")) Size(b.u32(16), b.u32(20)) else null
    } ?: return null
    val most = Int.MAX_VALUE.toLong()
    if (size.width !in 1L..most || size.height !in 1L..most) return null
    return PictureInfo(type, size.width.toInt(), size.height.toInt(), size.frames)
}

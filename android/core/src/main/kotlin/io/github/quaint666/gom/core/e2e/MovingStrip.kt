package io.github.quaint666.gom.core.e2e

import java.io.ByteArrayOutputStream

/**
 * A moving picture is sent as it is (nothing here can write one again), so what a camera or an editor put beside its frames (where,
 * when, with what) is taken out of the bytes before it is sealed (E2E-10, SEC-5). The same bytes as the server and the web keep
 * (tests/vectors/moving-pictures.json).
 */

/** Kept: the header and colours, each frame and how it is shown, the loop count and the colour profile. */
private fun gif(b: ByteArray): ByteArray? {
    if (b.size < 13) return null
    var at = 13 + colourTable(b.byte(10))
    if (at > b.size) return null
    val kept = ByteArrayOutputStream()
    kept.write(b, 0, at)
    while (at < b.size && b.byte(at) != 0x3b) {
        val start = at
        val keep: Boolean
        if (b.byte(at) == 0x2c) {
            if (at + 10 > b.size) return null
            at += 10 + colourTable(b.byte(at + 9)) + 1
            keep = true
        } else if (b.byte(at) == 0x21 && at + 2 < b.size) {
            keep = b.byte(at + 1) == 0xf9 || (b.byte(at + 1) == 0xff && b.byte(at + 2) == 11 && at + 14 <= b.size &&
                listOf("NETSCAPE2.0", "ANIMEXTS1.0", "ICCRGBG1012").any { b.says(at + 3, it) })
            at += 2
        } else {
            return null
        }
        while (at < b.size && b.byte(at) != 0) at += 1 + b.byte(at)
        if (at >= b.size) return null
        at++
        if (keep) kept.write(b, start, at - start)
    }
    kept.write(0x3b)
    return kept.toByteArray()
}

private fun ByteArrayOutputStream.le32(value: Int) = repeat(4) { write(value ushr (8 * it)) }

/** A chunk: its name, its length, its data, and a zero byte after data of an odd length. */
private fun ByteArrayOutputStream.chunk(name: ByteArray, data: ByteArray) {
    write(name)
    le32(data.size)
    write(data)
    if (data.size % 2 == 1) write(0)
}

private const val FRAME_HEADER = 16
private const val EXIF_AND_XMP = 0x08 or 0x04

/** Kept: the chunks that draw it and its colour profile, inside each frame too. False: a chunk says more than there is. */
private fun chunks(b: ByteArray, inFrame: Boolean, kept: ByteArrayOutputStream): Boolean {
    var at = 0
    while (b.size - at >= 8) {
        val name = b.copyOfRange(at, at + 4)
        val size = b.le32(at + 4)
        if (size > b.size - at - 8) return false
        val data = b.copyOfRange(at + 8, at + 8 + size.toInt())
        at += 8 + size.toInt() + (size.toInt() and 1)
        val drawing = listOf("VP8 ", "VP8L", "ALPH") + if (inFrame) emptyList() else listOf("ANIM", "ICCP")
        if (name.says(0, "ANMF") && !inFrame) {
            if (data.size < FRAME_HEADER) return false
            val inside = ByteArrayOutputStream()
            inside.write(data, 0, FRAME_HEADER)
            if (!chunks(data.copyOfRange(FRAME_HEADER, data.size), true, inside)) return false
            kept.chunk(name, inside.toByteArray())
        } else if (name.says(0, "VP8X") && !inFrame) {
            if (data.isEmpty()) return false
            data[0] = (data.byte(0) and EXIF_AND_XMP.inv()).toByte()
            kept.chunk(name, data)
        } else if (drawing.any { name.says(0, it) }) {
            kept.chunk(name, data)
        }
    }
    return true
}

/** Kept: the drawing chunks; dropped: EXIF, XMP and any chunk the format does not name. */
private fun webp(b: ByteArray): ByteArray? {
    if (b.size < 12) return null
    val inside = ByteArrayOutputStream()
    if (!chunks(b.copyOfRange(12, b.size), false, inside)) return null
    val all = b.copyOfRange(0, 12) + inside.toByteArray()
    val length = all.size - 8
    for (i in 0 until 4) all[4 + i] = (length ushr (8 * i)).toByte()
    return all
}

/** The GIF or WebP without the rest, or null when its parts cannot be walked (it is then not sent). */
fun stripMoving(b: ByteArray): ByteArray? = if (pictureType(b) == "image/gif") gif(b) else webp(b)

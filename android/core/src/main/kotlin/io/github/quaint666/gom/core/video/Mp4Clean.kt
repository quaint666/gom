package io.github.quaint666.gom.core.video

import java.io.File
import java.io.IOException
import java.io.RandomAccessFile

// An MP4 (or QuickTime) cleaned where it lies before it leaves the phone: everything that could say where it was taken comes out as
// the server takes it out (Uploads/Mp4Location.cs), and the times it was made and changed are zeroed (MED-9, SEC-26). Nothing
// moves, so it plays as before. The pages' `Scripts/e2e/mp4.ts`, held to the same vectors (tests/vectors/mp4-location.json).

/** The most boxes looked at before giving up: a video recorded in pieces has a few for each piece. */
private const val MAX_BOXES = 200_000
private const val MAX_DEPTH = 8
/** A table of samples larger than this is not a video's. */
private const val MAX_TABLE = 16 * 1024 * 1024
private const val ZEROS = 64 * 1024

private val FILM = setOf("ftyp", "styp", "moov", "moof", "mdat", "mfra", "sidx", "pdin")
/** Boxes that say things about the file, wherever they are in the outline. */
private val ABOUT = setOf("udta", "meta", "uuid", "free", "skip")
private val OUTLINE = setOf("moov", "trak", "mdia", "minf", "moof", "traf")
/** The boxes that begin with when they were made and changed. */
private val TIMED = setOf("mvhd", "tkhd", "mdhd")

/** [at]: where its header starts; [body]: where what it holds does. */
private class Box(val type: String, val at: Long, val body: Long, val end: Long)

private class Unreadable : IOException()

/** Whether the file starts as every MP4 does: a first box called "ftyp", of a sensible size. */
fun saysMp4(file: File): Boolean = try {
    RandomAccessFile(file, "r").use { it.length() >= 12 && it.readInt() in 8..4096 && name(it, 4) == "ftyp" }
} catch (_: IOException) {
    false
}

/**
 * Cleans [file] in place. False for a video this cannot be done to, which is then not to be sent (the file may be half cleaned). A
 * file with no picture track (sound alone, not an MP4 at all) is left as it is.
 */
fun cleanMp4(file: File): Boolean = try {
    RandomAccessFile(file, "rw").use { Cleaner(it).clean() }
} catch (_: IOException) {
    false
}

private fun name(file: RandomAccessFile, at: Long): String {
    val bytes = ByteArray(4)
    file.seek(at)
    file.readFully(bytes)
    return String(bytes, Charsets.ISO_8859_1)
}

private class Cleaner(private val file: RandomAccessFile) {
    private val length = file.length()
    private var boxes = 0

    private fun u32(at: Long): Long {
        if (at < 0 || at + 4 > length) throw Unreadable()
        file.seek(at)
        return file.readInt().toLong() and 0xffffffffL
    }

    private fun u64(at: Long): Long {
        if (at < 0 || at + 8 > length) throw Unreadable()
        file.seek(at)
        return file.readLong()
    }

    /** The boxes between two places, each read by its header alone. */
    private fun children(from: Long, to: Long, depth: Int): List<Box> {
        if (depth > MAX_DEPTH) throw Unreadable()
        val found = mutableListOf<Box>()
        var at = from
        while (at + 8 <= to) {
            if (++boxes > MAX_BOXES) throw Unreadable()
            var size = u32(at)
            var body = at + 8
            if (size == 1L) {
                size = u64(at + 8)
                body = at + 16
            } else if (size == 0L) size = to - at
            if (size < body - at || size > to - at) throw Unreadable()
            found.add(Box(name(file, at + 4), at, body, at + size))
            at += size
        }
        return found
    }

    /** What a track holds, as its "mdia/hdlr" names it: "vide", "soun" and so on. */
    private fun handler(trak: Box): String? {
        for (box in children(trak.body, trak.end, 2)) {
            if (box.type != "mdia") continue
            for (inner in children(box.body, box.end, 3)) {
                if (inner.type != "hdlr") continue
                if (inner.body + 12 > length) throw Unreadable()
                return name(file, inner.body + 8)
            }
        }
        return null
    }

    /** The file's own boxes, and where they stop making sense (null: nowhere; a cut-off "mdat" is only pictures and sound). */
    private fun topBoxes(): Pair<List<Box>, Long?> {
        val found = mutableListOf<Box>()
        var at = 0L
        while (at < length) {
            if (found.size >= MAX_BOXES) throw Unreadable()
            if (at + 8 > length) return found to at
            var size = u32(at)
            var body = at + 8
            val type = name(file, at + 4)
            if (size == 1L && at + 16 <= length) {
                size = u64(at + 8)
                body = at + 16
            } else if (size == 0L) size = length - at
            if (size < body - at || size > length - at) {
                if (type != "mdat") return found to at
                found.add(Box(type, at, body, length))
                break
            }
            found.add(Box(type, at, body, at + size))
            at += size
        }
        return found to null
    }

    private fun zero(from: Long, to: Long) {
        val zeros = ByteArray(ZEROS)
        file.seek(from)
        var left = to - from
        while (left > 0) {
            val now = minOf(left, ZEROS.toLong()).toInt()
            file.write(zeros, 0, now)
            left -= now
        }
    }

    private fun blank(box: Box) {
        file.seek(box.at + 4)
        file.write("free".toByteArray(Charsets.ISO_8859_1))
        zero(box.body, box.end)
    }

    private fun stripInside(parent: Box, depth: Int) {
        for (box in children(parent.body, parent.end, depth)) {
            when (box.type) {
                in ABOUT -> blank(box)
                in OUTLINE -> stripInside(box, depth + 1)
                in TIMED -> {
                    // A version and flags, then the two times: 4 bytes each, or 8 each in version 1.
                    if (box.body >= length) throw Unreadable()
                    file.seek(box.body)
                    val to = box.body + 4 + if (file.read() == 1) 16 else 8
                    if (to > box.end) throw Unreadable()
                    zero(box.body + 4, to)
                }
            }
        }
    }

    /** Zeros over a track's samples, found by its tables: how big each is, how many to a chunk, and where each chunk starts. */
    private fun emptySamples(trak: Box) {
        fun child(parent: Box?, type: String, depth: Int): Box? =
            parent?.let { children(it.body, it.end, depth).firstOrNull { box -> box.type == type } }
        val stbl = child(child(child(trak, "mdia", 2), "minf", 3), "stbl", 4) ?: return
        val tables = children(stbl.body, stbl.end, 5)
        fun table(type: String): Box {
            val box = tables.firstOrNull { it.type == type }
            if (box == null || box.end - box.body < 8 || box.end - box.body > MAX_TABLE) throw Unreadable()
            return box
        }
        fun at(box: Box, index: Long): Long = if (index + 4 <= box.end - box.body) u32(box.body + index) else throw Unreadable()

        val sizes = table("stsz") // the compact "stz2" is not read: such a video is refused
        val wide = tables.any { it.type == "co64" }
        val offsets = table(if (wide) "co64" else "stco")
        val runs = table("stsc")
        val same = at(sizes, 4)
        val samples = at(sizes, 8)
        val chunks = at(offsets, 4)
        val entries = at(runs, 4)

        var sample = 0L
        var run = 0L
        var left = length
        var chunk = 0L
        while (chunk < chunks && sample < samples) {
            while (run + 1 < entries && at(runs, 8 + (run + 1) * 12) <= chunk + 1) run++
            val here = minOf(at(runs, 8 + run * 12 + 4), samples - sample)
            var bytes = 0L
            if (same != 0L) bytes = here * same
            else for (i in 0 until here) bytes += at(sizes, 12 + (sample + i) * 4)
            sample += here

            val start = if (wide) at(offsets, 8 + chunk * 8) * 0x100000000L + at(offsets, 8 + chunk * 8 + 4) else at(offsets, 8 + chunk * 4)
            val end = minOf(length, start + bytes)
            chunk++
            if (start < 0 || end <= start) continue
            // Chunks that lie over each other would have this write the file many times over.
            left -= end - start
            if (left < 0) throw Unreadable()
            zero(start, end)
        }
    }

    fun clean(): Boolean {
        val (top, broken) = topBoxes()
        val tracks = top.filter { it.type == "moov" }
            .flatMap { moov -> children(moov.body, moov.end, 1).filter { it.type == "trak" } }
            .map { it to handler(it) }
        if (tracks.none { it.second == "vide" }) return true

        val others = tracks.filter { it.second !in setOf("vide", "soun", "auxv") }.map { it.first }
        // A video recorded in pieces lists its samples piece by piece, which is not read here.
        if (others.isNotEmpty() && top.any { it.type == "moof" }) return false
        // Whatever follows the pictures and cannot be read is filled with zeros; before them, it cannot be told apart from them.
        if (broken != null && top.none { it.type == "mdat" }) return false

        for (track in others) {
            emptySamples(track)
            blank(track)
        }
        for (box in top) {
            if (box.type !in FILM) blank(box)
            else if (box.type in OUTLINE) stripInside(box, 1)
        }
        if (broken != null) zero(broken, length)
        return true
    }
}

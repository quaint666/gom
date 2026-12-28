package io.github.quaint666.gom.core.video

import android.media.MediaDataSource
import io.github.quaint666.gom.core.AttachmentPictures
import java.io.IOException

private const val PIECE = 512 * 1024
private const val PIECES_KEPT = 8

/**
 * A video asked from Gom as the player reads it, with the sign-in, and held in memory only: nothing of it is written to the
 * phone (MED-39). A plain one comes a piece at a time, a sealed one whole. The player calls it on threads of its own.
 */
class StreamedVideo(private val attachments: AttachmentPictures, private val id: String) : MediaDataSource() {
    private val pieces = object : LinkedHashMap<Long, ByteArray>(PIECES_KEPT, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Long, ByteArray>): Boolean = size > PIECES_KEPT
    }
    private var total = -1L
    /** A server that answers with the whole file, not a piece of it. */
    private var whole: ByteArray? = null

    @Synchronized
    override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
        if (total >= 0 && position >= total) return -1
        if (size == 0) return 0
        val all = whole
        val start = position / PIECE * PIECE
        val piece = all ?: pieces[start] ?: ask(start)
        if (position >= total) return -1
        val from = (position - if (whole != null) 0 else start).toInt()
        val read = minOf(size, piece.size - from)
        if (read <= 0) return -1
        piece.copyInto(buffer, offset, from, from + read)
        return read
    }

    @Synchronized
    override fun getSize(): Long {
        // The first piece tells the size.
        if (total < 0 && pieces[0L] == null) ask(0)
        return total
    }

    @Synchronized
    override fun close() {
        pieces.clear()
        whole = null
    }

    private fun ask(start: Long): ByteArray {
        // A sealed one is checked as a whole before any of it is played.
        if (attachments.isSealed(id)) {
            val plain = attachments.sealedVideo(id) ?: throw IOException("not had")
            total = plain.size.toLong()
            whole = plain
            return plain
        }
        val got = attachments.range(id, start, start + PIECE - 1) ?: throw IOException("not had")
        total = got.total
        if (got.whole) whole = got.bytes else pieces[start] = got.bytes
        return got.bytes
    }
}

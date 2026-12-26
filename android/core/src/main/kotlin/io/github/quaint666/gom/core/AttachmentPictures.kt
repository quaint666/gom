package io.github.quaint666.gom.core

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import java.io.IOException
import java.io.InputStream

private const val MOST_BYTES = 48 * 1024 * 1024
private const val MOST_MOVING_BYTES = 24 * 1024 * 1024

/** A picture of a message as the server sends it: its bytes and their type. */
class Fetched(val bytes: ByteArray, val type: String)

/** A piece of a file: [total] is the whole file's length, [whole] when the piece is all of it. */
class Ranged(val bytes: ByteArray, val total: Long, val whole: Boolean)

/**
 * The pictures of messages, asked from Gom with the sign-in and held in memory only: none is written to the phone, so none is left
 * behind a message that is gone, or after a sign-out (MED-39). Blocks: never on the main thread.
 */
class AttachmentPictures(private val http: GomHttp) {
    private val cache = object : LruCache<String, Bitmap>(MOST_BYTES) {
        override fun sizeOf(key: String, value: Bitmap): Int = value.byteCount
    }

    private val movingCache = object : LruCache<String, ByteArray>(MOST_MOVING_BYTES) {
        override fun sizeOf(key: String, value: ByteArray): Int = value.size
    }

    /** The bytes of a moving picture, whole, as each place that shows it decodes them itself; null when they cannot be had now. */
    fun moving(id: String): ByteArray? = movingCache.get(id) ?: fetch(id)?.bytes?.also { movingCache.put(id, it) }

    fun held(id: String, small: Boolean): Bitmap? = cache.get(key(id, small))

    /** Null when the picture cannot be had now. [small] is the version shown in the conversation. */
    fun load(id: String, small: Boolean): Bitmap? {
        held(id, small)?.let { return it }
        val fetched = fetch(id, small) ?: return null
        return BitmapFactory.decodeByteArray(fetched.bytes, 0, fetched.bytes.size)?.also { cache.put(key(id, small), it) }
    }

    fun fetch(id: String, small: Boolean = false): Fetched? {
        var fetched: Fetched? = null
        ask(id, if (small) "/thumb" else "") { type, bytes ->
            fetched = Fetched(bytes.readBytes(), type)
            true
        }
        return fetched
    }

    /** A sound's bytes, to play: held by the player only. */
    fun bytes(id: String, play: Boolean): ByteArray? {
        var fetched: ByteArray? = null
        ask(id, if (play) "?play=true" else "") { _, bytes ->
            fetched = bytes.readBytes()
            true
        }
        return fetched
    }

    /** A file as it arrives, never all of it in memory: [take] gets its type and its bytes. False when it could not be had. */
    fun stream(id: String, play: Boolean, take: (String, InputStream) -> Boolean): Boolean =
        ask(id, if (play) "?play=true" else "", take)

    /** Bytes [from] to [to] of a file, for a video played as it arrives; null when they cannot be had. */
    fun range(id: String, from: Long, to: Long): Ranged? {
        if (!id.all { it.isLetterOrDigit() || it == '-' }) return null
        val request = http.request("/api/attachments/$id").header("Accept", "*/*").header("Range", "bytes=$from-$to").build()
        return try {
            http.execute(request).use { answer ->
                if (!answer.isSuccessful) return null
                val bytes = answer.body.bytes()
                val total = answer.header("Content-Range")?.substringAfterLast('/')?.toLongOrNull()
                if (answer.code == 206 && total != null) Ranged(bytes, total, false) else Ranged(bytes, bytes.size.toLong(), true)
            }
        } catch (_: IOException) {
            null
        }
    }

    private fun ask(id: String, rest: String, take: (String, InputStream) -> Boolean): Boolean {
        // An id is a name, never a path.
        if (!id.all { it.isLetterOrDigit() || it == '-' }) return false
        return try {
            http.execute(http.request("/api/attachments/$id$rest").header("Accept", "*/*").build()).use { answer ->
                answer.isSuccessful && take(answer.header("Content-Type")?.substringBefore(';').orEmpty(), answer.body.byteStream())
            }
        } catch (_: IOException) {
            false
        }
    }

    fun forget() {
        cache.evictAll()
        movingCache.evictAll()
    }

    private fun key(id: String, small: Boolean) = if (small) "$id/thumb" else id
}

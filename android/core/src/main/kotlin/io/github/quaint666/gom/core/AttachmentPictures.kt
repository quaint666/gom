package io.github.quaint666.gom.core

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import java.io.IOException

private const val MOST_BYTES = 48 * 1024 * 1024

/** A picture of a message as the server sends it: its bytes and their type. */
class Fetched(val bytes: ByteArray, val type: String)

/**
 * The pictures of messages, asked from Gom with the sign-in and held in memory only: none is written to the phone, so none is left
 * behind a message that is gone, or after a sign-out (MED-39). Blocks: never on the main thread.
 */
class AttachmentPictures(private val http: GomHttp) {
    private val cache = object : LruCache<String, Bitmap>(MOST_BYTES) {
        override fun sizeOf(key: String, value: Bitmap): Int = value.byteCount
    }

    fun held(id: String, small: Boolean): Bitmap? = cache.get(key(id, small))

    /** Null when the picture cannot be had now. [small] is the version shown in the conversation. */
    fun load(id: String, small: Boolean): Bitmap? {
        held(id, small)?.let { return it }
        val fetched = fetch(id, small) ?: return null
        return BitmapFactory.decodeByteArray(fetched.bytes, 0, fetched.bytes.size)?.also { cache.put(key(id, small), it) }
    }

    fun fetch(id: String, small: Boolean = false): Fetched? {
        // An id is a name, never a path.
        if (!id.all { it.isLetterOrDigit() || it == '-' }) return null
        return try {
            http.execute(http.request("/api/attachments/$id" + if (small) "/thumb" else "").header("Accept", "*/*").build()).use { answer ->
                if (!answer.isSuccessful) null
                else Fetched(answer.body.bytes(), answer.header("Content-Type")?.substringBefore(';').orEmpty())
            }
        } catch (_: IOException) {
            null
        }
    }

    fun forget() = cache.evictAll()

    private fun key(id: String, small: Boolean) = if (small) "$id/thumb" else id
}

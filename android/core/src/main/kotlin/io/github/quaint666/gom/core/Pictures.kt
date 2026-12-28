package io.github.quaint666.gom.core

import android.graphics.BitmapFactory
import android.util.LruCache
import io.github.quaint666.gom.core.stickers.Art
import java.io.IOException

private const val MOST_KEPT = 200
private const val MOST_MOVING_BYTES = 16 * 1024 * 1024

/**
 * The people's and groups' pictures, asked from Gom with the sign-in. The still ones are kept on the phone (MED-45) until
 * sign-out (ACC-36). Blocks: never on the main thread.
 */
class Pictures(private val http: GomHttp, private val kept: MediaKept? = null) {
    private val cache = LruCache<String, android.graphics.Bitmap>(MOST_KEPT)

    fun held(id: String): android.graphics.Bitmap? = cache.get(id)

    /** Null when there is no such picture to be had now. A cover is asked at its own address ([kind]). */
    fun load(id: String, kind: String = "avatars"): android.graphics.Bitmap? {
        cache.get(id)?.let { return it }
        if (!named(id)) return null
        return try {
            val name = "p~$kind~$id"
            val bytes = kept?.get(name)?.let { held -> held.bytes.use { it.readBytes() } }
                ?: http.execute(http.request("/api/$kind/$id").build()).use { answer ->
                    if (!answer.isSuccessful) return null
                    answer.body.bytes().also { kept?.put(name, "", it.inputStream()) }
                }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.also { cache.put(id, it) }
        } catch (_: IOException) {
            null
        }
    }

    private val movers = object : LruCache<String, Art.Moving>(MOST_MOVING_BYTES) {
        override fun sizeOf(key: String, value: Art.Moving): Int = value.bytes.size
    }

    /** What a round picture draws without asking: with [moves], only what is already known to move or not. */
    fun heldFace(id: String, moves: Boolean): Art? = (if (moves) movers.get(id) else null) ?: cache.get(id)?.let(Art::Still)

    /**
     * A round picture (MED-13): a moving one's bytes where it may move ([moves]), else the small still one. The server sends the
     * small one asked for moving on to the large one when that moves.
     */
    fun face(id: String, moves: Boolean): Art? {
        if (!moves) return load(id)?.let(Art::Still)
        movers.get(id)?.let { return it }
        if (!named(id)) return null
        return try {
            var onward = false
            val still = http.execute(http.request("/api/avatars/$id?moving=1").build()).use { answer ->
                onward = answer.isRedirect
                if (answer.isSuccessful) answer.body.bytes() else null
            }
            if (onward) {
                large(id, cover = false, moves = true)?.let { Art.Moving(it.bytes).also { art -> movers.put(id, art) } }
            } else {
                still?.let { BitmapFactory.decodeByteArray(it, 0, it.size) }?.also { cache.put(id, it) }?.let(Art::Still)
            }
        } catch (_: IOException) {
            null
        }
    }

    /** A picture as it is looked at on its own (MED-19), not kept: a profile or group picture's large one, or a cover. */
    fun large(id: String, cover: Boolean, moves: Boolean): Fetched? {
        if (!named(id)) return null
        val path = if (cover) "/api/covers/$id" else "/api/avatars/$id/large" + if (moves) "" else "?still=1"
        return try {
            http.execute(http.request(path).build()).use { answer ->
                if (!answer.isSuccessful) null
                else Fetched(answer.body.bytes(), answer.header("Content-Type")?.substringBefore(';').orEmpty())
            }
        } catch (_: IOException) {
            null
        }
    }

    /** An id is a name, never a path. */
    private fun named(id: String) = id.all { it.isLetterOrDigit() || it == '-' }

    fun forget() {
        cache.evictAll()
        movers.evictAll()
    }
}

package io.github.quaint666.gom.core

import android.graphics.BitmapFactory
import android.util.LruCache
import io.github.quaint666.gom.core.stickers.Art
import java.io.IOException

private const val MOST_KEPT = 200
private const val MOST_MOVING_BYTES = 16 * 1024 * 1024

/**
 * The people's and groups' pictures, asked from Gom with the sign-in and kept on the phone (MED-45) until sign-out
 * (ACC-36). A new picture has a new id, so what is kept never goes stale. Blocks: never on the main thread.
 */
class Pictures(private val http: GomHttp, private val kept: MediaKept? = null) {
    private val cache = LruCache<String, android.graphics.Bitmap>(MOST_KEPT)

    fun held(id: String): android.graphics.Bitmap? = cache.get(id)

    /** Null when there is no such picture to be had now. A cover is asked at its own address ([kind]). */
    fun load(id: String, kind: String = "avatars"): android.graphics.Bitmap? {
        cache.get(id)?.let { return it }
        if (!named(id)) return null
        return try {
            fetched("p~$kind~$id", "/api/$kind/$id")?.let { decode(it.bytes) }?.also { cache.put(id, it) }
        } catch (_: IOException) {
            null
        }
    }

    /** The picture large enough for an icon, the still one; else the small one. */
    fun sharp(id: String): android.graphics.Bitmap? = large(id, cover = false, moves = false)?.let { decode(it.bytes) } ?: load(id)

    /** What was fetched from [path] before, from the phone, else the server's answer, which is then kept (MED-45). */
    private fun fetched(name: String, path: String): Fetched? {
        kept?.get(name)?.let { held -> return Fetched(held.bytes.use { it.readBytes() }, held.said) }
        return http.execute(http.request(path).build()).use { answer ->
            if (!answer.isSuccessful) null
            // No type said is still a type: an empty one is only what was kept to be drawn small, which [large] fetches again.
            else Fetched(answer.body.bytes(), answer.header("Content-Type")?.substringBefore(';').orEmpty().ifEmpty { "application/octet-stream" })
                .also { kept?.put(name, it.type, it.bytes.inputStream()) }
        }
    }

    private fun decode(bytes: ByteArray): android.graphics.Bitmap? = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)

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
        // What the server said last time, kept: the small one of a picture that does not move, or that this one moves.
        val still = "p~still~$id"
        val onward = "p~moves~$id"
        return try {
            kept?.get(still)?.let { held -> return decode(held.bytes.use { it.readBytes() })?.also { cache.put(id, it) }?.let(Art::Still) }
            var moving = kept?.get(onward)?.also { it.bytes.close() } != null
            var small: ByteArray? = null
            if (!moving) http.execute(http.request("/api/avatars/$id?moving=1").build()).use { answer ->
                moving = answer.isRedirect
                if (answer.isSuccessful) small = answer.body.bytes()
            }
            if (moving) {
                kept?.put(onward, "", ByteArray(0).inputStream())
                large(id, cover = false, moves = true)?.let { Art.Moving(it.bytes).also { art -> movers.put(id, art) } }
            } else {
                small?.also { kept?.put(still, "", it.inputStream()) }?.let(::decode)?.also { cache.put(id, it) }?.let(Art::Still)
            }
        } catch (_: IOException) {
            null
        }
    }

    /** A picture as it is looked at on its own (MED-19): a profile or group picture's large one, or a cover. */
    fun large(id: String, cover: Boolean, moves: Boolean): Fetched? {
        if (!named(id)) return null
        val path = if (cover) "/api/covers/$id" else "/api/avatars/$id/large" + if (moves) "" else "?still=1"
        val name = if (cover) "p~covers~$id" else if (moves) "p~large~$id" else "p~largestill~$id"
        return try {
            // A cover already kept to be drawn small says no type: it is asked for again, once, to be saved by it.
            if (cover && kept?.get(name)?.also { it.bytes.close() }?.said == "") kept.drop(name)
            fetched(name, path)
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

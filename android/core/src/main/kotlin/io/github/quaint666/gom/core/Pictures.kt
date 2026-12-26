package io.github.quaint666.gom.core

import android.graphics.BitmapFactory
import android.util.LruCache
import java.io.IOException

private const val MOST_KEPT = 200

/**
 * The people's and groups' pictures, asked from Gom with the sign-in and held in memory only: none is written to the phone, so
 * none is left after a sign-out (ACC-36). Blocks: never on the main thread.
 */
class Pictures(private val http: GomHttp) {
    private val cache = LruCache<String, android.graphics.Bitmap>(MOST_KEPT)

    fun held(id: String): android.graphics.Bitmap? = cache.get(id)

    /** Null when there is no such picture to be had now. A cover is asked at its own address ([kind]). */
    fun load(id: String, kind: String = "avatars"): android.graphics.Bitmap? {
        cache.get(id)?.let { return it }
        // An id is a name, never a path.
        if (!id.all { it.isLetterOrDigit() || it == '-' }) return null
        return try {
            http.execute(http.request("/api/$kind/$id").build()).use { answer ->
                if (!answer.isSuccessful) return null
                val bytes = answer.body.bytes()
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.also { cache.put(id, it) }
            }
        } catch (_: IOException) {
            null
        }
    }

    fun forget() = cache.evictAll()
}

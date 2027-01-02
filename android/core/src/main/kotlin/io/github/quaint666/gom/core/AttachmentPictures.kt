package io.github.quaint666.gom.core

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import io.github.quaint666.gom.core.e2e.FileKind
import io.github.quaint666.gom.core.e2e.FileRef
import io.github.quaint666.gom.core.e2e.openBlob
import io.github.quaint666.gom.core.e2e.pictureInfo
import io.github.quaint666.gom.core.e2e.says
import io.github.quaint666.gom.core.thread.Attached
import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap

private const val MOST_BYTES = 48 * 1024 * 1024
private const val MOST_MOVING_BYTES = 24 * 1024 * 1024

/** A picture of a message as the server sends it: its bytes and their type. */
class Fetched(val bytes: ByteArray, val type: String)

/** A piece of a file: [total] is the whole file's length, [whole] when the piece is all of it. */
class Ranged(val bytes: ByteArray, val total: Long, val whole: Boolean)
/** The formats a decrypted picture is shown as (E2E-5). */
private val SHOWN = listOf("image/webp", "image/jpeg", "image/gif")

/**
 * What an opened file is, by its first bytes alone (E2E-5): a picture of the list within the limits (E2E-10), an MP4 video, or
 * else bytes to save. Null: a picture that is not to be shown.
 */
internal fun shownType(kind: FileKind, plain: ByteArray): String? = when {
    kind == FileKind.Image -> pictureInfo(plain)?.takeIf { it.type in SHOWN && it.within() }?.type
    kind == FileKind.Video && plain.says(4, "ftyp") -> "video/mp4"
    else -> "application/octet-stream"
}

/**
 * The pictures of messages, asked from Gom with the sign-in. What a saved message carries stays on the phone as the server sent it,
 * a sealed file still sealed (MED-45); an opened one is in memory only. A sealed file is checked and opened here, with keys held in
 * memory alone (E2E-74, E2E-80). Blocks: never on the main thread.
 */
class AttachmentPictures(private val http: GomHttp,
    /** Where what was fetched stays (MED-45); null where nothing is kept. */
    private val kept: MediaKept? = null,
    /** Whether a saved message carries the file: only such a one is kept, so that it goes when the message does. */
    private val carried: (String) -> Boolean = { false }) {
    private val cache = object : LruCache<String, Bitmap>(MOST_BYTES) {
        override fun sizeOf(key: String, value: Bitmap): Int = value.byteCount
    }

    private val movingCache = object : LruCache<String, ByteArray>(MOST_MOVING_BYTES) {
        override fun sizeOf(key: String, value: ByteArray): Int = value.size
    }

    /** Whether what is fetched now costs the person nothing by the amount. */
    var unmetered: () -> Boolean = { false }

    /** One fetch at a time of each file: who asks while it is on its way waits for it, and finds it kept. */
    private val fetching = ConcurrentHashMap<String, Any>()

    /** Brings a picture's full version to the phone ahead of its opening (MED-56): only one that stays, and never one already here. */
    fun warm(id: String) {
        val name = kept?.attached(id, part("")) ?: return
        if (!unmetered() || !carried(id)) return
        kept.get(name)?.let { it.bytes.close(); return }
        server(id, "") { _, _ -> true }
    }

    /** The bytes of a moving picture, whole, as each place that shows it decodes them itself; null when they cannot be had now. */
    fun moving(id: String): ByteArray? = movingCache.get(id) ?: fetch(id)?.bytes?.also { movingCache.put(id, it) }
    /** What opens each sealed file now drawn. */
    private val sealed = ConcurrentHashMap<String, FileRef>()

    /** A file that is about to be drawn: a sealed one is fetched and opened by what its message said of it. */
    fun hold(file: Attached) {
        file.sealed?.let { sealed[it.id] = it }
    }

    private val drawn = Drawn()

    /** [window] now has only these on screen: what no window has any more loses its key and its pictures (E2E-80). */
    fun keepSealed(window: Any, ids: Set<String>) = letGo(drawn.keep(window, ids))

    /** [window] has gone. */
    fun release(window: Any) = letGo(drawn.release(window))

    private fun letGo(kept: Set<String>) {
        for (id in sealed.keys.filterNot { it in kept }) {
            sealed.remove(id)
            cache.remove(id)
            movingCache.remove(id)
            cache.remove(key(id, true))
        }
    }

    fun held(id: String, small: Boolean): Bitmap? = cache.get(key(id, small))

    /** Whether what opens this file is held: it is fetched whole, never a piece at a time. */
    fun isSealed(id: String): Boolean = sealed.containsKey(id)

    /** A sealed video, checked and opened whole, in memory (E2E-74); null when it cannot be had or is no MP4 (E2E-5). */
    fun sealedVideo(id: String): ByteArray? = sealed[id]?.let { opened(it, id, "") }?.takeIf { it.first == "video/mp4" }?.second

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
        val name = kept?.attached(id, "$from-$to")
        name?.let { kept.get(it) }?.let { held ->
            val (total, whole) = held.said.split(' ').let { it.first().toLong() to (it.last() == "whole") }
            return Ranged(held.bytes.use { it.readBytes() }, total, whole)
        }
        val request = http.request("/api/attachments/$id").header("Accept", "*/*").header("Range", "bytes=$from-$to").build()
        return try {
            http.execute(request).use { answer ->
                if (!answer.isSuccessful) return null
                val bytes = answer.body.bytes()
                val total = answer.header("Content-Range")?.substringAfterLast('/')?.toLongOrNull()
                val got = if (answer.code == 206 && total != null) Ranged(bytes, total, false) else Ranged(bytes, bytes.size.toLong(), true)
                if (name != null && carried(id)) kept.put(name, "${got.total} ${if (got.whole) "whole" else "part"}", bytes.inputStream())
                got
            }
        } catch (_: IOException) {
            null
        }
    }

    private fun ask(id: String, rest: String, take: (String, InputStream) -> Boolean): Boolean {
        val file = sealed[id] ?: return server(id, rest, take)
        val (type, plain) = opened(file, id, rest) ?: return false
        return take(type, ByteArrayInputStream(plain))
    }

    private fun opened(file: FileRef, id: String, rest: String): Pair<String, ByteArray>? {
        // One with no small version is its own.
        val small = file.t.takeIf { rest == "/thumb" }
        val part = small ?: file.part
        var plain: ByteArray? = null
        val wanted = if (small != null) "/thumb" else ""
        server(id, wanted) { _, bytes ->
            plain = openBlob(bytes.readBytes(), Base64.getDecoder().decode(part.k), Base64.getDecoder().decode(part.sha), part.n)
            true
        }
        val opened = plain
        if (opened == null) {
            // What does not open is not kept: the next look asks again.
            kept?.run { drop(attached(id, part(wanted))) }
            return null
        }
        // A still picture is a picture, whatever it is the picture of.
        val type = shownType(if (small != null) FileKind.Image else file.kind, opened) ?: return null
        return type to opened
    }

    private fun server(id: String, rest: String, take: (String, InputStream) -> Boolean): Boolean =
        synchronized(fetching.getOrPut("$id/${part(rest)}") { Any() }) { fetched(id, rest, take) }

    private fun fetched(id: String, rest: String, take: (String, InputStream) -> Boolean): Boolean {
        // An id is a name, never a path.
        if (!id.all { it.isLetterOrDigit() || it == '-' }) return false
        val name = kept?.attached(id, part(rest))
        return try {
            name?.let { kept.get(it) }?.let { held -> return held.bytes.use { take(held.said, it) } }
            val keeps = name != null && carried(id)
            http.execute(http.request("/api/attachments/$id$rest").header("Accept", "*/*").build()).use { answer ->
                if (!answer.isSuccessful) return false
                val type = answer.header("Content-Type")?.substringBefore(';').orEmpty()
                if (!keeps || !kept.put(name, type, answer.body.byteStream())) {
                    // Too large to keep is told only while it is read: it is then asked for again, to be used.
                    if (keeps) return@use null
                    return take(type, answer.body.byteStream())
                }
                null
            }
            name?.let { kept.get(it) }?.let { held -> return held.bytes.use { take(held.said, it) } }
            http.execute(http.request("/api/attachments/$id$rest").header("Accept", "*/*").build()).use { answer ->
                answer.isSuccessful && take(answer.header("Content-Type")?.substringBefore(';').orEmpty(), answer.body.byteStream())
            }
        } catch (_: IOException) {
            false
        }
    }

    private fun part(rest: String) = when (rest) {
        "/thumb" -> "thumb"
        "?play=true" -> "play"
        else -> "whole"
    }

    fun forget() {
        sealed.clear()
        cache.evictAll()
        movingCache.evictAll()
    }

    private fun key(id: String, small: Boolean) = if (small) "$id/thumb" else id
}

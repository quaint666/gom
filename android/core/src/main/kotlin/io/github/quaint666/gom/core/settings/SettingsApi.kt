package io.github.quaint666.gom.core.settings

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.Doors
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.GomHttp
import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.text
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.TimeUnit
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** The signed-in person as Settings shows them: `GET /api/me`. */
data class Profile(val gomId: String, val displayName: String, val owner: Boolean, val receipts: Boolean, val language: String?,
    val palette: String?, val pattern: String?, val about: String? = null, val avatar: String? = null, val cover: String? = null) {
    companion object {
        /** Null when [body] is not that answer. */
        fun parse(body: String): Profile? = try {
            val me = JSONObject(body)
            Profile(me.getString("gomId"), me.getString("displayName"), me.opt("isOwner") == true, me.opt("readReceipts") == true,
                me.text("language"), me.text("palette"), me.text("pattern"),
                me.text("about"), me.text("avatar"), me.text("cover"))
        } catch (_: JSONException) {
            null
        }
    }
}

/** The two pictures of a profile, each at its own address. */
enum class PictureKind(val path: String) { AVATAR("/api/me/avatar"), COVER("/api/me/cover") }

/** Someone the person blocked: a name only, as they need not be friends. */
data class Blocked(val id: String, val name: String)

/** What Settings asks of the server. Every call blocks: never on the main thread. */
class SettingsApi(private val http: GomHttp) {
    fun profile(): Profile? = http.get("/api/me").let { if (it.ok) Profile.parse(it.body) else null }

    fun blocked(): List<Blocked>? {
        val answer = http.get("/api/blocks")
        if (!answer.ok) return null
        return try {
            JSONArray(answer.body).items().filterIsInstance<JSONObject>().mapNotNull { row ->
                row.text("id")?.let { Blocked(it, row.text("displayName") ?: "?") }
            }
        } catch (_: JSONException) {
            null
        }
    }

    fun language(code: String) = ask("PUT", "/api/me/language", JSONObject().put("language", code))

    fun palette(code: String) = ask("PUT", "/api/me/palette", JSONObject().put("palette", code))

    fun pattern(code: String) = ask("PUT", "/api/me/pattern", JSONObject().put("pattern", code))

    fun receipts(on: Boolean) = ask("PATCH", "/api/me/receipts", JSONObject().put("enabled", on))

    /** An id is a name, never a path. */
    fun unblock(id: String) = ask("DELETE", "/api/blocks/by-id/${id.filter { it.isLetterOrDigit() || it == '-' }}")

    /** The answer holds the name as the server keeps it: the Gom ID when [name] is empty (ACC-4). */
    fun nickname(name: String) = ask("PATCH", "/api/me", JSONObject().put("displayName", name))

    fun about(words: String) = ask("PUT", "/api/me/about", JSONObject().put("about", words))

    /**
     * Sends [picture], the bytes of a picture of [type], as the profile picture or the cover; [most] is the largest one read, so that
     * a huge file is refused before it is held in memory.
     */
    fun setPicture(kind: PictureKind, type: String?, picture: () -> InputStream?, most: Int): Doors.Answered {
        val bytes = try {
            picture()?.use { read(it, most) } ?: return Doors.Answered.Refused(Failure("invalid_image"))
        } catch (_: IOException) {
            return Doors.Answered.Refused(Failure("invalid_image"))
        }
        if (bytes.size > most) return Doors.Answered.Refused(Failure("too_large"))
        val request = http.request(kind.path).put(bytes.toRequestBody(type?.toMediaTypeOrNull())).build()
        // A picture on a slow line: more time than a request of words.
        val patient = http.client.newBuilder().writeTimeout(SLOW_SECONDS, TimeUnit.SECONDS).readTimeout(SLOW_SECONDS, TimeUnit.SECONDS).build()
        return try {
            http.execute(request, patient).use { answered(Answer(it.code, it.body.string(), it.header("Retry-After")?.toIntOrNull())) }
        } catch (_: IOException) {
            Doors.Answered.Refused(Failure("network"))
        }
    }

    fun removePicture(kind: PictureKind) = ask("DELETE", kind.path)

    /** [stream]'s bytes, at most one more than [most]. */
    private fun read(stream: InputStream, most: Int): ByteArray {
        val held = ByteArrayOutputStream()
        val part = ByteArray(PART_BYTES)
        while (held.size() <= most) {
            val got = stream.read(part, 0, minOf(part.size, most + 1 - held.size()))
            if (got < 0) break
            held.write(part, 0, got)
        }
        return held.toByteArray()
    }

    private fun answered(answer: Answer): Doors.Answered {
        if (!answer.ok) return Doors.Answered.Refused(Failure.of(answer))
        return Doors.Answered.Ok(try { JSONObject(answer.body) } catch (_: JSONException) { JSONObject() })
    }

    private fun ask(method: String, path: String, body: JSONObject? = null): Doors.Answered =
        answered(http.send(method, path, body?.toString()))

    private companion object {
        const val SLOW_SECONDS = 60L
        const val PART_BYTES = 64 * 1024
    }
}

package io.github.quaint666.gom.core.settings

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.ChatStore
import io.github.quaint666.gom.core.Doors
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.GomHttp
import io.github.quaint666.gom.core.carriesRecoveryKey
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
    val palette: String?, val pattern: String?, val about: String? = null, val avatar: String? = null, val cover: String? = null, val twoStep: Boolean = false,
    /** Too many wrong passwords: new devices are refused until opened again here. */
    val signInClosed: Boolean = false) {
    companion object {
        /** Null when [body] is not that answer. */
        fun parse(body: String): Profile? = try {
            val me = JSONObject(body)
            Profile(me.getString("gomId"), me.getString("displayName"), me.opt("isOwner") == true, me.opt("readReceipts") == true,
                me.text("language"), me.text("palette"), me.text("pattern"),
                me.text("about"), me.text("avatar"), me.text("cover"),
                me.opt("twoStep") == true, me.opt("signInClosed") == true)
        } catch (_: JSONException) {
            null
        }
    }
}

/** The two pictures of a profile, each at its own address. */
enum class PictureKind(val path: String) { AVATAR("/api/me/avatar"), COVER("/api/me/cover") }

/** Someone the person blocked: a name only, as they need not be friends. */
data class Blocked(val id: String, val name: String)

/** A device the person is signed in on; [signedInAt] and [seenAt] as the server writes times. */
data class Session(val id: String, val device: String, val signedInAt: String, val seenAt: String, val current: Boolean)

/** A new key for an authenticator app: typed, opened ([uri]) or scanned ([qr], a PNG as a data address). */
data class TwoStepKey(val key: String, val uri: String, val qr: String)

/** A card about the person's own account (ACC-25, ACC-28). */
data class Notice(val id: String, val kind: String, val device: String, val at: String)

/** What Settings asks of the server. Every call blocks: never on the main thread. */
class SettingsApi(private val http: GomHttp,
    /** Where the last answers are kept for the next start; null where nothing is to be kept. */
    private val copies: ChatStore? = null) {
    fun profile(): Profile? = heard("/api/me")?.let(Profile::parse)

    /** As last heard, with no request (UX-21). */
    fun keptProfile(): Profile? = copies?.keptAnswer("/api/me")?.let(Profile::parse)

    fun keptBlocked(): List<Blocked>? = copies?.keptAnswer("/api/blocks")?.let { rows(it, ::blockedOf) }

    fun keptSessions(): List<Session>? = copies?.keptAnswer("/api/sessions")?.let { rows(it, ::sessionOf) }

    fun keptPacks(): Int? = copies?.keptAnswer(PACKS)?.toIntOrNull()

    /** The owner's rows' counts only, never what was written: how many wait and whether asking is open; how many messages. */
    fun keptWaiting(): Pair<Int, Boolean>? = copies?.keptAnswer(WAITING)?.split(' ')
        ?.let { words -> words.first().toIntOrNull()?.let { it to (words.last() == "open") } }

    fun keepWaiting(waiting: Int, open: Boolean) {
        copies?.keepAnswer(WAITING, "$waiting ${if (open) "open" else "closed"}")
    }

    fun keptContacts(): Int? = copies?.keptAnswer(CONTACTS)?.toIntOrNull()

    fun keepContacts(count: Int) {
        copies?.keepAnswer(CONTACTS, count.toString())
    }

    fun keepPacks(mine: Int) {
        copies?.keepAnswer(PACKS, mine.toString())
    }

    private fun heard(path: String): String? {
        val answer = http.get(path)
        if (!answer.ok) return null
        copies?.keepAnswer(path, answer.body)
        return answer.body
    }

    fun blocked(): List<Blocked>? = heard("/api/blocks")?.let { rows(it, ::blockedOf) }

    private fun blockedOf(row: JSONObject) = row.text("id")?.let { Blocked(it, row.text("displayName") ?: "?") }

    fun language(code: String) = mine("language", code, ask("PUT", "/api/me/language", JSONObject().put("language", code)))

    fun palette(code: String) = mine("palette", code, ask("PUT", "/api/me/palette", JSONObject().put("palette", code)))

    fun pattern(code: String) = mine("pattern", code, ask("PUT", "/api/me/pattern", JSONObject().put("pattern", code)))

    fun receipts(on: Boolean) = mine("readReceipts", on, ask("PATCH", "/api/me/receipts", JSONObject().put("enabled", on)))

    /** A choice the server took is put in what is kept of "/api/me" too, so that the next start does not show the one before. */
    private fun mine(field: String, value: Any, asked: Doors.Answered): Doors.Answered {
        if (asked is Doors.Answered.Ok) copies?.keptAnswer("/api/me")?.let { kept ->
            try {
                copies.keepAnswer("/api/me", JSONObject(kept).put(field, value).toString())
            } catch (_: JSONException) {
                // Not an answer to begin with: the next one heard takes its place.
            }
        }
        return asked
    }

    /** An id is a name, never a path. */
    fun unblock(id: String) = ask("DELETE", "/api/blocks/by-id/${id.filter { it.isLetterOrDigit() || it == '-' }}")

    /** The answer holds the name as the server keeps it: the Gom ID when [name] is empty (ACC-4). */
    fun nickname(name: String) = ask("PATCH", "/api/me", JSONObject().put("displayName", name))

    fun about(words: String) = ask("PUT", "/api/me/about", JSONObject().put("about", words))

    /**
     * Sends [picture], the bytes of a picture of [type], to [path]: a person's picture or cover, or a group's (GRP-12), with the
     * part of it to keep where one was chosen; with [method] "POST", one added to a list, as a pack's sticker is. [most] is the
     * largest one read, so that a huge file is refused before it is held in memory.
     */
    fun setPictureAt(path: String, type: String?, picture: () -> InputStream?, most: Int, method: String = "PUT",
        tooLarge: String = "picture_too_large"): Doors.Answered {
        val bytes = try {
            picture()?.use { read(it, most) } ?: return Doors.Answered.Refused(Failure("invalid_image"))
        } catch (_: IOException) {
            return Doors.Answered.Refused(Failure("invalid_image"))
        }
        if (bytes.size > most) return Doors.Answered.Refused(Failure(tooLarge))
        val request = http.request(path).method(method, bytes.toRequestBody(type?.toMediaTypeOrNull())).build()
        // A picture on a slow line: more time than a request of words.
        val patient = http.client.newBuilder().writeTimeout(SLOW_SECONDS, TimeUnit.SECONDS).readTimeout(SLOW_SECONDS, TimeUnit.SECONDS).build()
        return try {
            http.execute(request, patient).use { answered(Answer(it.code, it.body.string(), it.header("Retry-After")?.toIntOrNull())) }
        } catch (_: IOException) {
            Doors.Answered.Refused(Failure("network"))
        }
    }

    fun removePicture(kind: PictureKind) = removePictureAt(kind.path)

    fun removePictureAt(path: String) = ask("DELETE", path)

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

    fun sessions(): List<Session>? = heard("/api/sessions")?.let { rows(it, ::sessionOf) }

    private fun sessionOf(row: JSONObject) = row.text("id")?.let {
        Session(it, row.text("deviceLabel").orEmpty(), row.text("createdAt").orEmpty(), row.text("lastSeenAt").orEmpty(), row.opt("current") == true)
    }

    fun endSession(id: String, password: String) =
        ask("DELETE", "/api/sessions/${id.filter { it.isLetterOrDigit() || it == '-' }}", JSONObject().put("password", password))

    fun endOthers(password: String) = ask("POST", "/api/sessions/end-others", JSONObject().put("password", password))

    fun reopenSignIn(password: String) = ask("POST", "/api/me/sign-in/reopen", JSONObject().put("password", password))

    /** [code] is the 6-digit one or the backup code, wanted with two-step sign-in on. */
    fun changePassword(current: String, password: String, code: String?) = ask("PUT", "/api/me/password",
        JSONObject().put("current", current).put("password", password).also { if (code != null) it.put("code", code) })

    fun newTwoStepKey() = ask("GET", "/api/me/two-step/new")

    fun twoStepOn(key: String, code: String, password: String) =
        ask("PUT", "/api/me/two-step", JSONObject().put("key", key).put("code", code).put("password", password))

    fun twoStepOff(code: String, password: String) = ask("POST", "/api/me/two-step/off", JSONObject().put("code", code).put("password", password))

    fun newBackupCode(code: String, password: String) =
        ask("POST", "/api/me/two-step/backup-code", JSONObject().put("code", code).put("password", password))

    fun deleteAccount(gomId: String, password: String) = ask("DELETE", "/api/me", JSONObject().put("gomId", gomId).put("password", password))

    fun notices(): List<Notice>? = http.get("/api/me/notices").takeIf { it.ok }?.let { answer -> rows(answer.body, ::noticeOf) }

    private fun noticeOf(row: JSONObject): Notice? {
        val id = row.text("id")
        val kind = row.text("kind")
        return if (id == null || kind == null) null else Notice(id, kind, row.text("device").orEmpty(), row.text("at").orEmpty())
    }

    fun dismissNotice(id: String) = ask("POST", "/api/me/notices/${id.filter { it.isLetterOrDigit() || it == '-' }}/ok")

    fun notMe(id: String, password: String) =
        ask("POST", "/api/me/notices/${id.filter { it.isLetterOrDigit() || it == '-' }}/not-me", JSONObject().put("password", password))

    private fun <T : Any> rows(body: String, read: (JSONObject) -> T?): List<T>? {
        return try {
            JSONArray(body).items().filterIsInstance<JSONObject>().mapNotNull(read)
        } catch (_: JSONException) {
            null
        }
    }

    private fun answered(answer: Answer): Doors.Answered {
        if (!answer.ok) return Doors.Answered.Refused(Failure.of(answer))
        return Doors.Answered.Ok(try { JSONObject(answer.body) } catch (_: JSONException) { JSONObject() })
    }

    private fun ask(method: String, path: String, body: JSONObject? = null): Doors.Answered {
        if (carriesRecoveryKey(body)) return Doors.Answered.Refused(Failure("recovery_key"))
        return answered(http.send(method, path, body?.toString()))
    }

    private companion object {
        const val SLOW_SECONDS = 60L
        /** Not a path of the server's: how many sticker packs are the person's own. */
        const val PACKS = "my-packs"
        const val WAITING = "owner-waiting"
        const val CONTACTS = "owner-contacts"
        const val PART_BYTES = 64 * 1024
    }
}

package io.github.quaint666.gom.core.settings

import io.github.quaint666.gom.core.Doors
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.GomHttp
import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.text
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** The signed-in person as Settings shows them: `GET /api/me`. */
data class Profile(val gomId: String, val displayName: String, val owner: Boolean, val receipts: Boolean, val language: String?,
    val palette: String?, val pattern: String?) {
    companion object {
        /** Null when [body] is not that answer. */
        fun parse(body: String): Profile? = try {
            val me = JSONObject(body)
            Profile(me.getString("gomId"), me.getString("displayName"), me.opt("isOwner") == true, me.opt("readReceipts") == true,
                me.text("language"), me.text("palette"), me.text("pattern"))
        } catch (_: JSONException) {
            null
        }
    }
}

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

    private fun ask(method: String, path: String, body: JSONObject? = null): Doors.Answered {
        val answer = http.send(method, path, body?.toString())
        if (!answer.ok) return Doors.Answered.Refused(Failure.of(answer))
        return Doors.Answered.Ok(try { JSONObject(answer.body) } catch (_: JSONException) { JSONObject() })
    }
}

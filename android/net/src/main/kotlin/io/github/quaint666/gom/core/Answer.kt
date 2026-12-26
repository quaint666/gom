package io.github.quaint666.gom.core

import org.json.JSONException
import org.json.JSONObject

/** What the server answered. [status] is 0 when it was not reached; [retryAfter] is the wait it asks for, in seconds. */
class Answer(val status: Int, val body: String, val retryAfter: Int? = null) {
    val ok: Boolean get() = status in 200..299

    private val json: JSONObject? by lazy { try { JSONObject(body) } catch (_: JSONException) { null } }

    /** The code of a refusal, or null. */
    val error: String? get() = if (ok) null else text("error")

    /** The person ended this device's session: who they are (ACC-31). Null for any other answer. */
    val endedByYou: String? get() = if (status == 401 && error == "ended_by_you") text("user") else null

    /** This app release is older than the server serves (PLT-37). */
    val appTooOld: Boolean get() = status == 409 && error == "app_update_required"

    private fun text(name: String): String? = json?.opt(name) as? String
}

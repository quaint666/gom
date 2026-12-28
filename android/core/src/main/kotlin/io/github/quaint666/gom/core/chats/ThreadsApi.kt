package io.github.quaint666.gom.core.chats

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.text
import org.json.JSONException
import org.json.JSONObject

/** A group's threads on the server. [send] is a request to Gom. Blocks: never on the main thread. */
class ThreadsApi(private val send: (method: String, path: String, json: String?) -> Answer) {
    /** The new thread's id, or why there is none. */
    data class Started(val id: String?, val failure: Failure?)

    /** Null when the server did not give the list. */
    fun list(group: String): List<GroupThread>? =
        send("GET", "${of(group)}/threads", null).takeIf { it.ok }?.let { GroupThread.parse(it.body) }

    fun start(group: String, name: String, rootMessage: String?): Started {
        val body = JSONObject().put("name", name)
        rootMessage?.let { body.put("rootMessageId", it) }
        val answer = send("POST", "${of(group)}/threads", body.toString())
        val id = if (answer.ok) try { JSONObject(answer.body).text("id") } catch (_: JSONException) { null } else null
        return Started(id, if (id == null) Failure.of(answer) else null)
    }

    /** Closes [thread] or opens it again: null, or why not. */
    fun close(thread: String, closed: Boolean): Failure? =
        send("PUT", "${of(thread)}/closed", JSONObject().put("on", closed).toString()).takeIf { !it.ok }?.let(Failure::of)

    private fun of(chat: String) = "/api/conversations/${chat.filter { it.isLetterOrDigit() || it == '-' }}"
}

package io.github.quaint666.gom.core.thread

import org.json.JSONArray
import org.json.JSONObject

// Messages as the server writes them, for the tests; the people are made up.

/** Message number [seq] of chat "c"; "u2" is Lan, "u1" the person signed in. */
fun message(seq: Long, body: String = "message $seq", from: String = "u2", name: String = "Lan", at: String = "2026-12-01T09:00:00+00:00",
    more: JSONObject.() -> Unit = {}): JSONObject =
    JSONObject().put("id", "m$seq").put("seq", seq).put("conversationId", "c").put("clientId", "k$seq").put("body", body).put("createdAt", at)
        .put("sender", JSONObject().put("id", from).put("displayName", name)).apply(more)

/** A page of history as `GET …/messages` answers it: newest first. */
fun history(vararg messages: JSONObject, hasMore: Boolean = false): String = JSONObject()
    .put("messages", JSONArray().also { all -> for (message in messages.sortedByDescending { it.getLong("seq") }) all.put(message) })
    .put("hasMore", hasMore).put("lastSeq", messages.maxOfOrNull { it.getLong("seq") } ?: 0).toString()

fun event(number: Long, message: JSONObject, kind: String = "created"): String = JSONObject().put("t", "event").put("c", "c")
    .put("event", JSONObject().put("seq", number).put("kind", kind).put("message", message)).toString()

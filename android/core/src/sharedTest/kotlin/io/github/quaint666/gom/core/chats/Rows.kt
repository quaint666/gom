package io.github.quaint666.gom.core.chats

import org.json.JSONArray
import org.json.JSONObject

// Conversations as `GET /api/conversations` writes them, for the tests; the people are made up.

fun chat(id: String, title: String? = "Lan", kind: String = "direct", more: JSONObject.() -> Unit = {}): JSONObject {
    val row = JSONObject().put("id", id).put("kind", kind).put("title", title ?: JSONObject.NULL).put("lastSeq", 1).put("lastReadSeq", 1)
        .put("unread", 0).put("lastMessage", JSONObject.NULL)
    if (kind == "direct") row.put("peer", JSONObject().put("id", "p-$id").put("gomId", "lan_$id").put("displayName", title))
    return row.apply(more)
}

fun said(body: String, from: String = "u2", name: String = "Lan", at: String = "2026-12-01T09:00:00+00:00",
    more: JSONObject.() -> Unit = {}): JSONObject =
    JSONObject().put("seq", 1).put("body", body).put("createdAt", at).put("sender", JSONObject().put("id", from).put("displayName", name)).apply(more)

fun JSONObject.last(message: JSONObject): JSONObject = put("lastMessage", message)

fun list(vararg chats: JSONObject): String = JSONArray().also { for (chat in chats) it.put(chat) }.toString()

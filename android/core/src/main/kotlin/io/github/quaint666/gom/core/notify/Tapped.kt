package io.github.quaint666.gom.core.notify

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.text
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * The conversation a tapped notification names (NOT-23), from the path the server gave it. Null for anything else; only an id is ever taken for a conversation (NOT-9).
 */
fun tappedChat(path: String): String? = Regex("^/c/([0-9a-fA-F-]{36})$").find(path)?.groupValues?.get(1)

/** The screens a notification may name beside a conversation. */
enum class TappedPage { FRIEND_REQUESTS, JOIN_REQUESTS, CONTACT_MESSAGES }

/** The screen a tapped notification names (NOT-23), from the server's path; null for a conversation or anything else. */
fun tappedPage(path: String): TappedPage? = when (path) {
    "/friends" -> TappedPage.FRIEND_REQUESTS
    "/settings/requests" -> TappedPage.JOIN_REQUESTS
    "/settings/contact" -> TappedPage.CONTACT_MESSAGES
    else -> null
}

/**
 * Whether the notification of [chat] may offer Reply (NOT-25): only where it shows the message's words, so at the level "words"
 * and not for a chat whose words the person hid. [list] is the answer of `GET /api/conversations`; without it, no Reply.
 */
fun mayReply(level: String, chat: String, list: Answer): Boolean {
    if (level != "words" || !list.ok) return false
    val rows = try { JSONArray(list.body).items().filterIsInstance<JSONObject>() } catch (_: JSONException) { return false }
    val row = rows.firstOrNull { it.text("id") == chat } ?: return false
    return row.opt("wordsHidden") != true
}

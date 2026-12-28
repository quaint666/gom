package io.github.quaint666.gom.core.thread

import io.github.quaint666.gom.core.e2e.Envelope64
import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.millis
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.text
import org.json.JSONException
import org.json.JSONObject

/** One picture, video or file of a conversation's lists, as the message that carried it: its sender, words and time. */
class MediaItem(val message: ThreadMessage, val durationMs: Long?) {
    val file: Attached get() = message.attachments.single()
}

/** A page of `GET /api/conversations/{id}/media` (MED-20): newest message first, each message's in the sender's order. */
class MediaPage(val items: List<MediaItem>, val hasMore: Boolean) {
    companion object {
        /** Null for what is not such an answer. A row that cannot be read is left out (PLT-41). */
        fun parse(body: String): MediaPage? = try {
            val answer = JSONObject(body)
            // The encrypted messages among them, each with what opens it: its files' keys and names are sealed inside.
            val sealed = answer.optJSONArray("messages")?.items()?.filterIsInstance<JSONObject>()
                ?.mapNotNull { row -> row.text("id")?.let { it to row } }?.toMap().orEmpty()
            answer.optJSONArray("items")?.let { rows ->
                MediaPage(rows.items().filterIsInstance<JSONObject>().mapNotNull { itemOf(it, sealed) }, answer.opt("hasMore") == true)
            }
        } catch (_: JSONException) {
            null
        }

        private fun itemOf(row: JSONObject, sealed: Map<String, JSONObject>): MediaItem? {
            val attachment = row.optJSONObject("attachment") ?: return null
            val sender = row.optJSONObject("sender") ?: return null
            val message = row.text("messageId") ?: return null
            val file = Attached.of(attachment) ?: return null
            val locked = sealed[message]
            return MediaItem(ThreadMessage(
                id = message, seq = row.number("seq") ?: return null, clientId = locked?.text("clientId") ?: message, senderId = sender.text("id") ?: return null,
                senderName = sender.text("displayName").orEmpty(), body = row.text("body").orEmpty(),
                createdAt = row.text("createdAt")?.let(::millis) ?: return null, attachments = listOf(file), sealed = locked != null,
                envelope = locked?.optJSONObject("sealed")?.let(Envelope64::of),
            ), attachment.number("durationMs"))
        }
    }
}

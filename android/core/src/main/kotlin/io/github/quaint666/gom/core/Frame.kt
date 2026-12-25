package io.github.quaint666.gom.core

import org.json.JSONException
import org.json.JSONObject

/** A message of a chat: what every release has sent of one. */
data class Message(val id: String, val seq: Long, val conversationId: String, val clientId: String?, val senderId: String?, val senderName: String?,
    val body: String, val createdAt: String, val deleted: Boolean)

/**
 * One of a chat's numbered events. A [kind] the app does not know, or a [message] it cannot read, still has its number, so that it
 * is never taken for a gap.
 */
data class ChatEvent(val seq: Long, val kind: String, val message: Message?)

/** What the live socket delivers, but for calls (`calls/Protocol.kt` in the app). */
sealed interface Frame {
    data class Ready(val version: String?) : Frame
    data class Event(val conversation: String, val event: ChatEvent) : Frame
    data class Events(val conversation: String, val events: List<ChatEvent>) : Frame
    data class Delivered(val conversation: String, val user: String, val seq: Long) : Frame
    data class Read(val conversation: String, val user: String, val seq: Long) : Frame
    data class Typing(val conversation: String, val user: String, val name: String) : Frame

    companion object {
        /** Null for a frame the app does not know, or cannot read: it is passed over (PLT-41). */
        fun parse(text: String): Frame? = try {
            val frame = JSONObject(text)
            val c = frame.text("c")
            val u = frame.text("u")
            val seq = frame.number("seq")
            when (frame.text("t")) {
                "ready" -> Ready(frame.text("v"))
                "event" -> c?.let { chat -> frame.optJSONObject("event")?.let(::eventOf)?.let { Event(chat, it) } }
                "events" -> c?.let { chat ->
                    frame.optJSONArray("events")?.let { all -> Events(chat, all.items().filterIsInstance<JSONObject>().mapNotNull(::eventOf)) }
                }
                "delivered" -> if (c != null && u != null && seq != null) Delivered(c, u, seq) else null
                "read" -> if (c != null && u != null && seq != null) Read(c, u, seq) else null
                "typing" -> if (c != null && u != null) Typing(c, u, frame.text("n").orEmpty()) else null
                else -> null
            }
        } catch (_: JSONException) {
            null
        }

        private fun eventOf(event: JSONObject): ChatEvent? {
            val seq = event.number("seq") ?: return null
            val kind = event.text("kind") ?: return null
            return ChatEvent(seq, kind, event.optJSONObject("message")?.let(::messageOf))
        }

        private fun messageOf(message: JSONObject): Message? {
            val sender = message.optJSONObject("sender")
            return Message(
                message.text("id") ?: return null,
                message.number("seq") ?: return null,
                message.text("conversationId") ?: return null,
                message.text("clientId"),
                sender?.text("id"),
                sender?.text("displayName"),
                message.text("body").orEmpty(),
                message.text("createdAt") ?: return null,
                message.opt("deleted") == true,
            )
        }
    }
}

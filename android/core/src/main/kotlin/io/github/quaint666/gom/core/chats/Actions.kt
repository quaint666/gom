package io.github.quaint666.gom.core.chats

import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.GomHttp
import java.time.Instant
import java.time.ZoneId
import org.json.JSONArray
import org.json.JSONObject

/** How long a chat can be muted for, as the pages offer it (`chat/choices.tsx`). */
enum class MuteFor {
    HOUR, FOUR_HOURS, TILL_8, ALWAYS;

    /** When it ends, from [now]; the phone works it out, so "8 in the morning" is its own morning. Null: until turned back on. */
    fun until(now: Long, zone: ZoneId): Instant? = when (this) {
        HOUR -> Instant.ofEpochMilli(now + 3_600_000)
        FOUR_HOURS -> Instant.ofEpochMilli(now + 4 * 3_600_000)
        TILL_8 -> {
            val here = Instant.ofEpochMilli(now).atZone(zone)
            val today = here.toLocalDate().atTime(8, 0).atZone(zone)
            (if (today.isAfter(here)) today else here.toLocalDate().plusDays(1).atTime(8, 0).atZone(zone)).toInstant()
        }
        ALWAYS -> null
    }
}

/**
 * What a person does to their own view of a chat (MSG-47), and leaving a group. Each answers null when done, else why not; the
 * list is to be asked for again after it. Blocks: never on the main thread.
 */
class ChatActions(private val http: GomHttp) {
    fun pin(chat: String, on: Boolean) = switch(chat, "pinned", on)

    fun markUnread(chat: String) = switch(chat, "unread", true)

    fun markRead(chat: String, upTo: Long) = send("POST", "${of(chat)}/read", JSONObject().put("seq", upTo))

    fun hideWords(chat: String, on: Boolean) = switch(chat, "words-hidden", on)

    fun hide(chat: String, on: Boolean) = switch(chat, "hidden", on)

    fun order(pins: List<String>) = send("PUT", "/api/conversations/pins", JSONObject().put("order", JSONArray(pins)))

    fun mute(chat: String, until: Instant?) =
        send("PUT", "${of(chat)}/mute", JSONObject().put("muted", true).apply { if (until != null) put("until", until.toString()) })

    fun unmute(chat: String) = send("PUT", "${of(chat)}/mute", JSONObject().put("muted", false))

    /**
     * The chat's colour and background (SET-7): [own] is only this person's choice, else everyone's. Null is "each person's own",
     * or for [own] "as the chat".
     */
    fun look(chat: String, own: Boolean, palette: String?, pattern: String?) = send("PUT", "${of(chat)}/${if (own) "my-look" else "look"}",
        JSONObject().put("palette", palette ?: JSONObject.NULL).put("pattern", pattern ?: JSONObject.NULL))

    fun clear(chat: String) = send("POST", "${of(chat)}/clear", null)

    fun leave(chat: String) = send("DELETE", "${of(chat)}/members/me", null)

    fun block(user: String) = send("POST", "/api/blocks/by-id/${safe(user)}", null)

    private fun switch(chat: String, what: String, on: Boolean) = send("PUT", "${of(chat)}/$what", JSONObject().put("on", on))

    private fun of(chat: String) = "/api/conversations/${safe(chat)}"

    /** An id is a name, never more of a path. */
    private fun safe(id: String) = id.filter { it.isLetterOrDigit() || it == '-' }

    private fun send(method: String, path: String, body: JSONObject?): Failure? {
        val answer = http.send(method, path, body?.toString())
        return if (answer.ok) null else Failure.of(answer)
    }
}

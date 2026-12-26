package io.github.quaint666.gom.core.thread

import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.text
import org.json.JSONException
import org.json.JSONObject

/**
 * What this device tells the server of its own: what has reached it, whatever the read-receipts switch says, and what was read
 * (DLV-10). Each number is told once. [post] sends `{"seq": …}` to a conversation's address. Blocks: never on the main thread.
 */
class Reporting(private val post: (String, String) -> Boolean) {
    private val delivered = HashMap<String, Long>()
    private val read = HashMap<String, Long>()

    /** The list as it is now: whatever it shows that this device has not said it has. */
    fun listed(chats: List<Conversation>) {
        for (chat in chats) {
            val said = chat.deliveredSeq ?: continue
            if (!chat.announcements) tell(delivered, "delivered", chat.id, chat.lastSeq, said)
        }
    }

    /** The newest message of [chat] is on screen. */
    fun read(chat: String, upTo: Long) = tell(read, "read", chat, upTo, 0)

    private fun tell(told: HashMap<String, Long>, what: String, chat: String, upTo: Long, already: Long) {
        synchronized(this) {
            if (upTo <= maxOf(already, told[chat] ?: 0)) return
            told[chat] = upTo
        }
        val path = "/api/conversations/${chat.filter { it.isLetterOrDigit() || it == '-' }}/$what"
        // Not taken: it is said again the next time there is reason to.
        if (!post(path, JSONObject().put("seq", upTo).toString())) synchronized(this) { told.remove(chat) }
    }
}

/** How far the others of one conversation have it and have read it (MSG-36, 37). Empty reads when this person hides theirs (MSG-20). */
data class Reads(val read: Map<String, Long> = emptyMap(), val delivered: Map<String, Long> = emptyMap(), val enabled: Boolean = false) {
    /** A frame of the socket about this conversation; any other leaves it as it is. */
    fun take(frame: JSONObject): Reads {
        val user = frame.text("u") ?: return this
        val seq = frame.number("seq") ?: return this
        fun Map<String, Long>.moved() = if (seq > (get(user) ?: -1)) this + (user to seq) else this
        return when (frame.text("t")) {
            "read" -> if (enabled) copy(read = read.moved()) else this
            "delivered" -> copy(delivered = delivered.moved())
            else -> this
        }
    }

    /**
     * This answer with what [heard] already knew: a frame that came while it was on its way may be newer than it is, and nothing
     * here ever goes back.
     */
    fun keeping(heard: Reads): Reads {
        fun Map<String, Long>.with(more: Map<String, Long>) = this + more.filter { (user, seq) -> seq > (get(user) ?: -1) }
        return copy(read = if (enabled) read.with(heard.read) else read, delivered = delivered.with(heard.delivered))
    }

    /** Whether all [others] have the message numbered [seq]: someone seen reading it has it, whatever their device has said. */
    fun delivered(seq: Long, others: Int): Boolean =
        (read.filterValues { it >= seq }.keys + delivered.filterValues { it >= seq }.keys).size >= others

    /** Who has read up to [seq]. */
    fun seenBy(seq: Long): List<String> = if (!enabled) emptyList() else read.filterValues { it >= seq }.keys.toList()

    companion object {
        /** `GET /api/conversations/{id}/reads`; null when [body] is not that answer. */
        fun parse(body: String): Reads? = try {
            val json = JSONObject(body)
            fun positions(name: String) = json.optJSONArray(name)?.items()?.filterIsInstance<JSONObject>()
                ?.mapNotNull { row -> row.text("userId")?.let { it to (row.number("seq") ?: 0) } }?.toMap().orEmpty()
            Reads(positions("reads"), positions("delivered"), json.opt("enabled") == true)
        } catch (_: JSONException) {
            null
        }
    }
}

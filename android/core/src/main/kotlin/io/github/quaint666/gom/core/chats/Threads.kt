package io.github.quaint666.gom.core.chats

import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.text
import org.json.JSONException
import org.json.JSONObject

/** What makes a conversation a thread: whose it is, whether it takes nothing more, and who started it. */
data class InThread(val group: String, val closed: Boolean = false, val startedBy: String = "")

/** One thread of `GET /api/conversations/{group}/threads`: a part of a group's chat with a name (THR-1). */
data class GroupThread(val id: String, val name: String, val rootMessageId: String?, val startedBy: String, val lastSeq: Long,
    val lastReadSeq: Long, val replies: Int, val unread: Int, val closed: Boolean,
    /** The last message this person may see there; null where nothing is said yet. */
    val lastMessage: LastMessage? = null) {
    companion object {
        /** Null when the answer cannot be read. */
        fun parse(body: String): List<GroupThread>? {
            val rows = try { JSONObject(body).optJSONArray("threads") } catch (_: JSONException) { null } ?: return null
            return rows.items().filterIsInstance<JSONObject>().mapNotNull { row ->
                GroupThread(row.text("id") ?: return@mapNotNull null, row.text("name").orEmpty(), row.text("rootMessageId"),
                    row.text("startedBy").orEmpty(), row.number("lastSeq") ?: 0, row.number("lastReadSeq") ?: 0,
                    (row.number("replies") ?: 0).toInt(), (row.number("unread") ?: 0).toInt(), row.opt("closed") == true,
                    row.optJSONObject("lastMessage")?.let(Conversation::lastOf))
            }
        }
    }
}

/** A thread as the screens treat a conversation: its group's, under its own name and numbers. [held]: what the list of threads says. */
fun Conversation.threadOf(id: String, held: GroupThread? = null): Conversation = copy(
    id = id, title = held?.name ?: title, lastSeq = held?.lastSeq ?: 0, lastReadSeq = held?.lastReadSeq ?: 0, unread = held?.unread ?: 0,
    lastMessage = held?.lastMessage, mentioned = false, markedUnread = false, hidden = false, pinned = false, firstMentionId = null,
    deliveredSeq = null, threads = emptyList(), threadUnread = 0,
    thread = InThread(this.id, held?.closed == true, held?.startedBy.orEmpty()),
)

/** The conversation [id]: a row of the list, or a thread of one of its groups. */
fun List<Conversation>.find(id: String, held: GroupThread? = null): Conversation? =
    firstOrNull { it.id == id } ?: firstOrNull { id in it.threads }?.threadOf(id, held)

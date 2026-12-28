package io.github.quaint666.gom.core.chats

import io.github.quaint666.gom.core.e2e.Envelope64
import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.millis
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.text
import org.json.JSONObject

/** How a call that is a chat's last line went. */
data class CallLine(val callerId: String, val outcome: String, val video: Boolean, val seconds: Long)

/** A chat's last message as the list has it: the start of its words, or what it carried. [sealed] is an encrypted one. */
data class LastMessage(val seq: Long, val body: String, val createdAt: Long?, val deleted: Boolean, val removed: Boolean, val attachment: String?,
    val sticker: Boolean, val senderId: String?, val senderName: String?, val call: CallLine?, val sealed: Boolean,
    /** Its words are not kept on the phone: nothing is said of them until the server is asked again. */
    val withheld: Boolean,
    /** An encrypted one as the server holds it, with the id its sender gave it (E2E-42). */
    val envelope: Envelope64? = null, val clientId: String? = null)

/** One conversation of `GET /api/conversations`, as far as the list draws it. */
data class Conversation(
    val id: String, val kind: String, val title: String?, val peerGomId: String?, val peerName: String?,
    /** The picture to show: the other person's in a one-to-one chat, a group's own. */
    val avatar: String?,
    val lastSeq: Long, val lastReadSeq: Long, val unread: Int, val mentioned: Boolean, val muted: Boolean, val mutedUntil: Long?,
    val pinned: Boolean, val markedUnread: Boolean, val hidden: Boolean, val wordsHidden: Boolean,
    /** The pair this person sees it in: their own choice, else the chat's; null for their account's. */
    val palette: String?,
    val lastMessage: LastMessage?,
    /** The other person of a one-to-one chat, unless their account is gone. */
    val peerId: String? = null,
    /** This person's place in a group: "leader", "deputy" or "member". */
    val role: String? = null,
    val memberCount: Int = 0,
    /** How far this person's devices have said they have it (DLV-10); null when the server did not say. */
    val deliveredSeq: Long? = null,
    /** How long a message sent now lasts, in seconds (MSG-46); null for good. */
    val disappearSeconds: Long? = null,
    /** In a group: whether a plain member's addition waits for the leader or a deputy (GRP-8). */
    val joinApproval: Boolean = false,
    /** The colour and background everyone in it sees, and this person's own in their place (SET-7); null where none is chosen. */
    val sharedPalette: String? = null, val sharedPattern: String? = null, val ownPalette: String? = null, val ownPattern: String? = null,
    /** The first unread message that mentions this person (MSG-26). */
    val firstMentionId: String? = null,
    /** A group's threads by id, and the unread of those this person follows (THR-12). */
    val threads: List<String> = emptyList(), val threadUnread: Int = 0,
    /** Set on a thread, which is otherwise drawn as its group. */
    val thread: InThread? = null,
) {
    /** A thread's group, else the chat itself: its people, its keys and its settings are there. */
    val home: String get() = thread?.group ?: id

    val announcements: Boolean get() = kind == "announce"
    val group: Boolean get() = kind == "group"

    /** Muted now: until turned back on, or for a while that has not ended. */
    fun isMuted(now: Long): Boolean = muted && (mutedUntil == null || mutedUntil > now)

    companion object {
        /** Null for a row without an id or a kind: there is nothing to draw or open (PLT-41). */
        fun of(row: JSONObject): Conversation? {
            val id = row.text("id") ?: return null
            val kind = row.text("kind") ?: return null
            val peer = row.optJSONObject("peer")
            return Conversation(
                id, kind, row.text("title"), peer?.text("gomId"), peer?.text("displayName"),
                if (kind == "group") row.text("avatar") else peer?.text("avatar"),
                row.number("lastSeq") ?: 0, row.number("lastReadSeq") ?: 0, (row.number("unread") ?: 0).toInt(), row.opt("mentioned") == true,
                row.opt("muted") == true, row.text("mutedUntil")?.let(::millis), row.opt("pinned") == true, row.opt("markedUnread") == true,
                row.opt("hidden") == true, row.opt("wordsHidden") == true, row.text("myPalette") ?: row.text("palette"),
                row.optJSONObject("lastMessage")?.let(::lastOf),
                peer?.takeIf { it.opt("deleted") != true }?.text("id"), row.text("role"), (row.number("memberCount") ?: 0).toInt(),
                row.number("deliveredSeq"), row.number("disappearSeconds"), row.opt("joinApproval") == true,
                row.text("palette"), row.text("pattern"), row.text("myPalette"), row.text("myPattern"),
                row.text("firstMentionId"),
                row.optJSONArray("threads")?.items()?.filterIsInstance<String>().orEmpty(), (row.number("threadUnread") ?: 0).toInt(),
            )
        }

        internal fun lastOf(last: JSONObject): LastMessage {
            val sender = last.optJSONObject("sender")
            val call = last.optJSONObject("call")?.let { call ->
                val caller = call.text("callerId")
                val outcome = call.text("outcome")
                if (caller == null || outcome == null) null else CallLine(caller, outcome, call.opt("video") == true, call.number("seconds") ?: 0)
            }
            return LastMessage(
                last.number("seq") ?: 0, last.text("body").orEmpty(), last.text("createdAt")?.let(::millis), last.opt("deleted") == true,
                last.opt("removed") == true, last.text("attachment"), last.text("sticker") != null, sender?.text("id"),
                sender?.text("displayName"), call, last.optJSONObject("sealed") != null, last.opt("withheld") == true,
                last.optJSONObject("sealed")?.let(Envelope64::of), last.text("clientId"),
            )
        }
    }
}

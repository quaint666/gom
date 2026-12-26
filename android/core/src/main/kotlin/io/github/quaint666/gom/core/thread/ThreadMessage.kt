package io.github.quaint666.gom.core.thread

import io.github.quaint666.gom.core.e2e.Envelope64
import io.github.quaint666.gom.core.e2e.FileRef
import io.github.quaint666.gom.core.e2e.fileOf
import io.github.quaint666.gom.core.e2e.fileText
import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.millis
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.text
import org.json.JSONObject

/** A message of yours that the server does not have yet. */
enum class SendState { SENDING, QUEUED, FAILED }

/** What a message quotes; with no [snippet] or sender the quoted message is not there for this person (MSG-12). */
data class Quote(val id: String, val senderId: String?, val senderName: String?, val snippet: String?, val sticker: Boolean, val attachment: String?,
    /** The quoted message whole, when it is encrypted, with the id its sender gave it (E2E-42). */
    val envelope: Envelope64? = null, val clientId: String? = null)

/** One emoji on a message and who chose it, in the order they did. */
data class Reaction(val emoji: String, val users: List<Pair<String, String>>)

/** One person's reaction in an encrypted chat as the server holds it; the bytes in base64. */
data class SealedBy(val userId: String, val name: String, val keyNumber: Long, val device: String, val sealed: String,
    val signature: String)

/** A picture, video or file of a message. [audio]: a file the server found to be sound. */
data class Attached(val kind: String, val name: String?, val id: String? = null, val width: Int? = null, val height: Int? = null,
    val removed: Boolean = false, val size: Long? = null, val audio: Boolean = false,
    /** How long a video plays. */
    val durationMs: Long? = null,
    /** A picture that moves: the whole one plays, its small version is still (MED-8). */
    val animated: Boolean = false,
    /** What opens a sealed one, from inside its message; never from the server. */
    val sealed: FileRef? = null,
    /** Sealed, and its message's list does not describe it: it cannot be opened (E2E-98). */
    val shut: Boolean = false) {

    /** As the server writes one, for what is kept on the phone until it is sent. */
    fun json(): JSONObject = JSONObject().put("id", id).put("kind", kind).put("name", name).put("width", width).put("height", height)
        .put("size", size).put("audio", audio).put("animated", animated).put("durationMs", durationMs).put("opens", sealed?.let(::fileText))

    companion object {
        fun of(json: JSONObject): Attached? = json.text("kind")?.let {
            Attached(it, json.text("name"), json.text("id"), json.number("width")?.toInt(), json.number("height")?.toInt(),
                json.opt("removed") == true, json.number("size"), json.opt("audio") == true, json.number("durationMs"),
                json.opt("animated") == true, json.text("opens")?.let(::fileOf))
        }
    }
}

/** A line that says what happened in the chat (`Scripts/api.ts`, `Notice`). */
data class Notice(val type: String, val targetId: String?, val targetName: String?, val title: String?, val seconds: Int?, val before: Long?,
    val call: Call?)

/** How a call went. */
data class Call(val callerId: String, val outcome: String, val video: Boolean, val seconds: Long, val startedAt: Long?)

/** A message as the thread draws it: stored, or with [state] still on its way. */
data class ThreadMessage(
    val id: String, val seq: Long, val clientId: String, val senderId: String, val senderName: String, val body: String, val createdAt: Long,
    val deleted: Boolean = false, val removed: Boolean = false, val editedAt: Long? = null, val reply: Quote? = null,
    val reactions: List<Reaction> = emptyList(), val attachments: List<Attached> = emptyList(), val notice: Notice? = null,
    val sticker: String? = null, val expiresAt: Long? = null, val mentions: List<String> = emptyList(), val mentionsAll: Boolean = false,
    /** Encrypted and not opened: there are no words to show. */
    val sealed: Boolean = false,
    /** For an encrypted message, what the server holds of it; kept when it is opened. */
    val envelope: Envelope64? = null,
    /** Reactions still sealed; those that open are put with [reactions]. */
    val sealedReactions: List<SealedBy> = emptyList(),
    /** Opened, from a sender only the server vouches for (E2E-63). */
    val unchecked: Boolean = false,
    val state: SendState? = null,
    /** Why it has not gone: the server's code, where there is one. */
    val error: String? = null,
) {
    /** A message keeps one key from sending to sent, so that its row is not drawn again in another place (MSG-34). */
    val key: String get() = "m:$senderId:$clientId"

    companion object {
        /** Null for what is not a message: there is nothing to draw (PLT-41). */
        fun of(json: JSONObject): ThreadMessage? {
            val sender = json.optJSONObject("sender") ?: return null
            val id = json.text("id") ?: return null
            return ThreadMessage(
                id = id,
                seq = json.number("seq") ?: return null,
                clientId = json.text("clientId") ?: id,
                senderId = sender.text("id") ?: return null,
                senderName = sender.text("displayName").orEmpty(),
                body = json.text("body").orEmpty(),
                createdAt = json.text("createdAt")?.let(::millis) ?: return null,
                deleted = json.opt("deleted") == true,
                removed = json.opt("removed") == true,
                editedAt = json.text("editedAt")?.let(::millis),
                reply = json.optJSONObject("reply")?.let(::quoteOf),
                reactions = json.optJSONArray("reactions")?.items()?.filterIsInstance<JSONObject>()?.mapNotNull(::reactionOf).orEmpty(),
                sealedReactions = json.optJSONArray("sealedReactions")?.items()?.filterIsInstance<JSONObject>()
                    ?.mapNotNull(::sealedByOf).orEmpty(),
                attachments = json.optJSONArray("attachments")?.items()?.filterIsInstance<JSONObject>()
                    ?.mapNotNull(Attached::of).orEmpty(),
                notice = json.optJSONObject("notice")?.let(::noticeOf),
                sticker = json.text("sticker"),
                expiresAt = json.text("expiresAt")?.let(::millis),
                mentions = json.optJSONArray("mentions")?.items()?.filterIsInstance<String>().orEmpty(),
                mentionsAll = json.opt("mentionsAll") == true,
                sealed = json.optJSONObject("sealed") != null,
                envelope = json.optJSONObject("sealed")?.let(Envelope64::of),
            )
        }

        private fun quoteOf(reply: JSONObject): Quote? {
            val sender = reply.optJSONObject("sender")
            return Quote(reply.text("id") ?: return null, sender?.text("id"), sender?.text("displayName"), reply.text("snippet"),
                reply.text("sticker") != null, reply.text("attachment"), reply.optJSONObject("sealed")?.let(Envelope64::of),
                reply.text("clientId"))
        }

        private fun reactionOf(reaction: JSONObject): Reaction? {
            val users = reaction.optJSONArray("users")?.items()?.filterIsInstance<JSONObject>()
                ?.mapNotNull { user -> user.text("id")?.let { it to user.text("displayName").orEmpty() } }.orEmpty()
            return reaction.text("emoji")?.takeIf { users.isNotEmpty() }?.let { Reaction(it, users) }
        }

        private fun sealedByOf(reaction: JSONObject): SealedBy? {
            val user = reaction.optJSONObject("user") ?: return null
            return SealedBy(user.text("id") ?: return null, user.text("displayName").orEmpty(),
                reaction.number("keyNumber") ?: return null, reaction.text("device") ?: return null,
                reaction.text("sealed") ?: return null, reaction.text("signature") ?: return null)
        }

        private fun noticeOf(notice: JSONObject): Notice? {
            val target = notice.optJSONObject("target")
            val call = notice.optJSONObject("call")?.let { call ->
                val caller = call.text("callerId")
                val outcome = call.text("outcome")
                if (caller == null || outcome == null) null
                else Call(caller, outcome, call.opt("video") == true, call.number("seconds") ?: 0, call.text("startedAt")?.let(::millis))
            }
            return Notice(notice.text("type") ?: return null, target?.text("id"), target?.text("displayName"), notice.text("title"),
                notice.number("seconds")?.toInt(), notice.text("before")?.let(::millis), call)
        }
    }
}

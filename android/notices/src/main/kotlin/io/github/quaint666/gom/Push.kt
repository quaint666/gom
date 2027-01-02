package io.github.quaint666.gom

import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import java.time.format.FormatStyle
import java.util.Locale
import org.json.JSONException
import org.json.JSONObject

/**
 * A notification's words, as the server gives them (`GET /api/push/notice`). For a message there are also its [sender] and [text] (not at the
 * level that names nobody) and its [seq], how far "mark as read" goes. [expiresIn]: the seconds a disappearing message has left.
 */
data class Notice(val title: String, val body: String, val url: String, val tag: String, val sender: String? = null, val text: String? = null, val seq: Long? = null, val expiresIn: Long? = null,
    /** The chat is encrypted: the app cannot encrypt a reply, so the notification offers none. */
    val noReply: Boolean = false,
    /** It makes no sound: talk began in a room (THR-20). */
    val quiet: Boolean = false) {
    companion object {
        fun parse(json: String): Notice? = try {
            val o = JSONObject(json)
            fun text(key: String): String? = if (o.isNull(key)) null else o.getString(key).takeIf { it.isNotEmpty() }
            Notice(o.getString("title"), o.getString("body"), o.getString("url"), o.getString("tag"), text("sender"), text("text"), if (o.isNull("seq")) null else o.getLong("seq"),
                if (o.isNull("expiresIn")) null else o.getLong("expiresIn"), o.optBoolean("noReply"), o.optBoolean("quiet"))
                .takeIf { it.title.isNotEmpty() && it.body.isNotEmpty() && it.url.startsWith("/") && it.tag.isNotEmpty() }
        } catch (_: JSONException) { null }
    }
}

/** What FCM brought (data only, from the server's `PushSender` and `CallPusher`), and where its words are asked for. */
sealed interface Push {
    /** [keep]: a mention added later, whose notification stays when the chat is only read elsewhere. */
    data class Message(val conversation: String, val message: String, val keep: Boolean = false) : Push
    data class Recall(val conversation: String, val message: String) : Push
    /** The chat was read up to [seq] on another device: its notification closes, without a word. */
    data class Read(val conversation: String, val seq: Long) : Push
    data class Owner(val kind: String) : Push
    /** Someone asked to be friends (`request`), or accepted what this person sent (`accepted`). */
    data class Friend(val kind: String) : Push
    /**
     * Something about the person's own account: [kind], the notice's id and when. Only a new sign-in is asked for (it names the
     * device); the others may have signed this phone out, so the app words them itself.
     */
    data class Account(val kind: String, val notice: String, val at: String) : Push

    /** The address that words it. */
    val noticePath: String
        get() = when (this) {
            is Message -> "/api/push/notice?c=$conversation&m=$message"
            is Recall -> "/api/push/notice?c=$conversation&m=$message"
            is Read -> ""   // nothing to word
            is Owner -> "/api/push/notice?owner=$kind"
            is Friend -> "/api/push/notice?friend=$kind"
            is Account -> if (kind == "sign_in") "/api/push/notice?account=$notice" else ""
        }

    companion object {
        private val id = Regex("^[0-9a-fA-F-]{36}$")
        private val accountKinds = setOf("sign_in", "password_changed", "password_reset", "two_step_on", "two_step_off", "reset_link",
            "encryption_device", "keys_replaced", "recovery_key_changed")

        /** Whether this is a conversation or message id (they go into addresses, so they are checked). */
        fun isId(value: String): Boolean = id.matches(value)

        /** Null for calls ([io.github.quaint666.gom.calls.CallPush]) and anything unknown or malformed. Ids are checked, since they go into an address. */
        fun parse(data: Map<String, String>): Push? {
            val c = data["c"]?.takeIf { id.matches(it) }
            val m = data["m"]?.takeIf { id.matches(it) }
            return when (data["t"]) {
                "message" -> if (c != null && m != null) Message(c, m, data["keep"] == "1") else null
                "recall" -> if (c != null && m != null) Recall(c, m) else null
                "read" -> data["s"]?.toLongOrNull()?.let { s -> c?.let { Read(it, s) } }
                "owner" -> data["kind"]?.takeIf { it == "join" || it == "contact" }?.let { Owner(it) }
                "friend" -> data["kind"]?.takeIf { it == "request" || it == "accepted" }?.let { Friend(it) }
                "account" -> {
                    val kind = data["kind"]?.takeIf { it in accountKinds }
                    val notice = data["n"]?.takeIf { id.matches(it) }
                    if (kind != null && notice != null) Account(kind, notice, data["at"].orEmpty()) else null
                }
                else -> null
            }
        }
    }
}

/** The sentence with its time in this phone's own zone, as the page writes it; a time that cannot be read is left off. */
fun timed(words: String, at: String, zone: ZoneId, locale: Locale): String = try {
    val time = DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT).withLocale(locale)
    "$words, ${OffsetDateTime.parse(at).atZoneSameInstant(zone).format(time)}"
} catch (_: DateTimeParseException) { words }

/**
 * A notification's [lines] with the one of [message] replaced, or null when it shows no line of it. [ids] names the message of each
 * of the last lines (empty for a line that is none, as a reply typed there), so it may be shorter than [lines].
 */
fun <T> withReplaced(lines: List<T>, ids: List<String>, message: String, replace: (T) -> T): List<T>? {
    val found = ids.lastIndexOf(message)
    val at = found + lines.size - ids.size
    if (found < 0 || at < 0) return null
    return lines.mapIndexed { i, line -> if (i == at) replace(line) else line }
}

/** The ids of a notification's lines after one more: in step with the [lines] kept from before, then [added]. */
fun lineIds(before: List<String>, lines: Int, added: String): List<String> =
    List(maxOf(0, lines - before.size)) { "" } + before.takeLast(lines) + added

/**
 * A reply from a notification that did not go out: the typed words stay in it, marked with [note], as there is no queue to send them
 * later. Where the notification cannot take a line, it is put back as it was.
 */
fun afterFailedReply(words: String, note: String, addLine: (String) -> Boolean, restore: () -> Unit) {
    if (!addLine("$words ($note)")) restore()
}

/**
 * The conversations with nothing unread in [list], the server's answer: theirs are the notifications to close (NOT-17). The list
 * leaves threads out, so a group's are among them only once none the person follows is unread. Not the list: none.
 */
fun readChats(list: String): List<String> = try {
    val chats = org.json.JSONArray(list)
    (0 until chats.length()).flatMap { i ->
        val chat = chats.getJSONObject(i)
        val threads = chat.optJSONArray("threads")?.takeIf { chat.optInt("threadUnread", -1) == 0 }
        listOfNotNull(chat.getString("id").takeIf { chat.getInt("unread") == 0 }) +
            (0 until (threads?.length() ?: 0)).map { threads!!.getString(it) }
    }
} catch (_: org.json.JSONException) {
    emptyList()
}

package io.github.quaint666.gom.core.chats

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.ChatStore
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.live.Timers
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.text
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * The chats of [me]: what the phone kept, then what the server says (MSG-62), then what the socket tells ([frame]). Every change is
 * told to [listener], from the thread that made it, and kept on the phone. [fetch] asks for `GET /api/conversations`, [send] puts
 * a frame on the socket, [previewChars] is how much of a message the server's list carries. Blocks: never on the main thread.
 */
class ChatList(private val me: String, private val store: ChatStore, private val fetch: () -> Answer, timers: Timers,
    send: (String) -> Unit, private val previewChars: () -> Int) {
    /**
     * [chats] is null until there is something to show, kept or asked for. [offline]: the server was not reached when last asked.
     * [failure]: it answered, but not with the list. [ended]: it no longer takes this sign-in.
     */
    data class State(val chats: List<Conversation>? = null, val offline: Boolean = false, val failure: Failure? = null,
        val ended: Boolean = false)

    @Volatile
    var state = State()
        private set

    private var listener: (State) -> Unit = {}
    private var rows: List<JSONObject>? = null
    private var closed = false
    private val catchUp = CatchUp(store, timers, send)
    private var lineLost = false
    private var answerLost = false
    /** While the list is being asked for: the events that come, to be laid over the answer, which may be older than they are. */
    private var asking = 0
    private val meanwhile = mutableListOf<Pair<String, JSONObject>>()

    /** [changed] hears the state now and after every change. */
    @Synchronized
    fun listen(changed: (State) -> Unit) {
        listener = changed
        changed(state)
    }

    /** What was last kept, so that it is there before the server answers, or without it. */
    @Synchronized
    fun restore() {
        if (closed || rows != null) return
        rows = store.keptList(me)?.let(::parse) ?: return
        tell(state)
    }

    /** Asks the server for the list. */
    fun refresh() {
        synchronized(this) { asking++ }
        val answer = fetch()
        synchronized(this) {
            val since = meanwhile.toList()
            if (--asking == 0) meanwhile.clear()
            if (closed) return
            val asked = if (answer.ok) parse(answer.body) else null
            answerLost = answer.status == 0
            if (asked == null) {
                tell(state.copy(failure = if (answerLost) null else Failure.of(answer), ended = state.ended || answer.status == 401))
                return
            }
            rows = asked
            for ((chat, event) in since) take(chat, event)
            // A chat that is no longer the person's leaves the phone with its words.
            val mine = asked.flatMap { listOfNotNull(it.text("id")) + threadsOf(it) }.toSet()
            for (chat in store.cursors().keys - mine) store.forget(chat)
            keep()
            tell(State(ended = state.ended))
        }
    }

    /** The socket is connected: ask for the list, and for what the phone's copies have missed (DLV-12). */
    fun connected() {
        synchronized(this) {
            lineLost = false
            tell(state)
        }
        refresh()
        val newest = synchronized(this) {
            rows.orEmpty().associate { it.text("id").orEmpty() to (it.number("lastSeq") ?: 0) }
        }
        catchUp.connected(newest)
    }

    /** The socket is gone (MSG-62 says so on screen). */
    @Synchronized
    fun lost() {
        lineLost = true
        tell(state)
    }

    /** A frame of the socket. One the app does not know, or cannot read, is passed over (PLT-41). */
    fun frame(text: String) {
        val frame = try { JSONObject(text) } catch (_: JSONException) { return }
        val chat = frame.text("c")
        when (frame.text("t")) {
            "event" -> {
                val event = frame.optJSONObject("event") ?: return
                if (chat == null) return
                catchUp.event(chat, event)
                val unsure = synchronized(this) {
                    if (closed) return
                    if (asking > 0) meanwhile.add(chat to event)
                    take(chat, event).also {
                        keep()
                        tell(state)
                    }
                }
                if (unsure) refresh()
            }
            "events" -> if (chat != null) {
                catchUp.events(chat, frame.optJSONArray("events") ?: return, frame.opt("hasMore") == true)
            }
            "error" -> catchUp.refused(frame)
            // Made, joined or left a group, muted or pinned on another device (DLV-11).
            "conversations" -> refresh()
            "readMine" -> {
                val seq = frame.number("seq") ?: return
                if (chat != null && !read(chat, seq)) refresh()
            }
            "hidden" -> {
                val message = frame.text("m") ?: return
                if (chat != null) store.remove(chat, message)
                refresh()
            }
            "cleared" -> {
                if (chat != null) store.forget(chat)
                refresh()
            }
        }
    }

    /** The person read [chat] up to [seq] on another device. False when only the server knows what is left unread. */
    @Synchronized
    private fun read(chat: String, seq: Long): Boolean {
        // Read in a thread: only the server knows what that leaves unread of its group's.
        val row = rows?.firstOrNull { it.text("id") == chat } ?: return rows.orEmpty().none { chat in threadsOf(it) }
        if (seq <= (row.number("lastReadSeq") ?: 0)) return true
        if (seq < (row.number("lastSeq") ?: 0)) return false
        row.put("lastReadSeq", seq).put("unread", 0).put("mentioned", false).put("markedUnread", false)
        keep()
        tell(state)
        return true
    }

    private fun threadsOf(row: JSONObject) = row.optJSONArray("threads")?.items()?.filterIsInstance<String>().orEmpty()

    /**
     * Lays one event over the list. True when the list alone cannot say what it means: the chat is not in it, or a number was
     * skipped (DLV-1). Safe to lay twice.
     */
    private fun take(chat: String, event: JSONObject): Boolean {
        val all = rows ?: return false
        val number = event.number("seq") ?: return false
        val row = all.firstOrNull { it.text("id") == chat } ?: return true
        val held = row.number("lastSeq") ?: 0
        if (number <= held) return false
        row.put("lastSeq", number)
        val skipped = number > held + 1
        val message = event.optJSONObject("message") ?: return skipped
        val seq = message.number("seq") ?: return skipped
        val last = row.optJSONObject("lastMessage")
        val mine = message.optJSONObject("sender")?.text("id") == me
        val unread = row.number("unread") ?: 0
        when (event.text("kind")) {
            // Taken back or removed: the line says so, where it is; it is nothing to read any more.
            "deleted" -> {
                if (last?.number("seq") == seq) {
                    last.put("body", "").put("deleted", true).put("removed", message.opt("removed") == true)
                    last.remove("sealed")
                    last.remove("withheld")
                }
                if (seq > (row.number("lastReadSeq") ?: 0) && !mine && unread > 0) row.put("unread", unread - 1)
            }
            // A reaction or an edit: the words follow, nothing moves.
            "updated" -> if (last?.number("seq") == seq) {
                last.put("body", cut(message.text("body").orEmpty()))
                message.optJSONObject("sealed")?.let { last.put("sealed", it) }
            }
            "created" -> said(row, message, mine)
        }
        return skipped
    }

    /** A new message: the chat's last line, one more to read, and the chat first among those not pinned. */
    private fun said(row: JSONObject, message: JSONObject, mine: Boolean) {
        val notice = message.optJSONObject("notice")
        val call = notice?.optJSONObject("call")
        // A notice tells what happened; it is not what was last said, unless it is a call.
        if (notice != null && call == null) return
        val last = JSONObject().put("seq", message.opt("seq")).put("body", cut(message.text("body").orEmpty()))
            .put("createdAt", message.opt("createdAt")).put("sender", message.opt("sender")).put("clientId", message.opt("clientId")).put("deleted", message.opt("deleted") == true)
            .put("attachment", message.optJSONArray("attachments")?.optJSONObject(0)?.opt("kind") ?: JSONObject.NULL)
            .put("sticker", message.opt("sticker") ?: JSONObject.NULL).put("call", call ?: JSONObject.NULL)
            .put("sealed", message.opt("sealed") ?: JSONObject.NULL)
        row.put("lastMessage", last).put("hidden", false)
        val toRead = if (call != null) CallLine(call.text("callerId").orEmpty(), call.text("outcome").orEmpty(), false, 0).let { missedBy(me, it) }
            else !mine && message.opt("deleted") != true
        if (toRead) row.put("unread", (row.number("unread") ?: 0) + 1)
        val named = message.opt("mentionsAll") == true || message.optJSONArray("mentions")?.items()?.contains(me) == true
        if (toRead && named) {
            if (row.opt("mentioned") != true) row.put("firstMentionId", message.opt("id"))
            row.put("mentioned", true)
        }
        moveUp(row)
    }

    /** The announcements and the pinned ones keep their places; the others are newest first. */
    private fun moveUp(row: JSONObject) {
        fun fixed(chat: JSONObject) = chat.text("kind") == "announce" || chat.opt("pinned") == true
        if (fixed(row)) return
        val others = rows.orEmpty().filterNot { it === row }
        rows = others.filter(::fixed) + row + others.filterNot(::fixed)
    }

    /** The start of [body], as much as the server's list carries, never half a character. */
    private fun cut(body: String): String {
        val most = previewChars()
        if (most <= 0 || body.length <= most) return body
        return body.substring(0, if (body[most - 1].isHighSurrogate()) most - 1 else most)
    }

    /** The socket was closed for good: the sign-in is over, or this app is too old. */
    @Synchronized
    fun ended() = tell(state.copy(ended = true))

    /** The person left: nothing more is kept or told. */
    @Synchronized
    fun close() {
        closed = true
        listener = {}
    }

    private fun tell(next: State) {
        state = next.copy(chats = rows?.mapNotNull(Conversation::of), offline = lineLost || answerLost)
        listener(state)
    }

    /** The list as the phone keeps it: without the words of a chat that hides them, or whose messages run out. */
    private fun keep() {
        val kept = JSONArray()
        for (row in rows.orEmpty()) {
            val last = row.optJSONObject("lastMessage")
            val secret = row.opt("wordsHidden") == true || (row.opt("disappearSeconds") ?: JSONObject.NULL) != JSONObject.NULL
            if (last == null || !secret) {
                kept.put(row)
                continue
            }
            val bare = JSONObject(last.toString()).put("body", "").put("withheld", true)
            bare.remove("sealed")
            kept.put(JSONObject(row.toString()).put("lastMessage", bare))
        }
        store.keepList(me, kept.toString())
    }

    private fun parse(body: String): List<JSONObject>? = try {
        JSONArray(body).items().filterIsInstance<JSONObject>().filter { it.text("id") != null }
    } catch (_: JSONException) {
        null
    }
}

package io.github.quaint666.gom.core.chats

import io.github.quaint666.gom.core.ChatStore
import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.live.Timers
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.text
import org.json.JSONArray
import org.json.JSONObject

private const val SLOW_RETRY_MS = 1_000L

/**
 * Keeps the phone's copies of messages up with the server's numbered events (DLV-1, DLV-12): only for chats the phone already
 * holds messages of. It asks for one chat at a time, so that the server's pace is kept, with [send].
 */
class CatchUp(private val store: ChatStore, private val timers: Timers, private val send: (String) -> Unit) {
    private val wanted = LinkedHashSet<String>()
    private var asked: String? = null

    /** Connected again: every chat held whose newest event, [newest], is past what is held is asked for. */
    @Synchronized
    fun connected(newest: Map<String, Long>) {
        wanted.clear()
        asked = null
        for ((chat, held) in store.cursors()) if (held < (newest[chat] ?: 0)) wanted.add(chat)
        next()
    }

    /** One event as it happens. One that skips a number is not kept: what is missing is asked for, and it comes with that. */
    @Synchronized
    fun event(chat: String, event: JSONObject) {
        val held = store.cursors()[chat] ?: return
        val number = event.number("seq") ?: return
        if (number <= held + 1) {
            take(chat, listOf(event))
        } else {
            wanted.add(chat)
            next()
        }
    }

    /** The answer to what was asked. */
    @Synchronized
    fun events(chat: String, events: JSONArray, hasMore: Boolean) {
        val page = events.items().filterIsInstance<JSONObject>()
        if (chat in store.cursors()) take(chat, page)
        if (asked == chat) asked = null
        if (hasMore && page.isNotEmpty()) wanted.add(chat) else wanted.remove(chat)
        next()
    }

    /** The server turned the asking away: the same again in a moment. */
    @Synchronized
    fun refused(frame: JSONObject) {
        val chat = frame.text("c") ?: return
        if (asked != chat) return
        if (frame.text("error") != "slow_down") {
            wanted.remove(chat)
            asked = null
            next()
            return
        }
        timers.later(SLOW_RETRY_MS) {
            synchronized(this) {
                if (asked != chat) return@later
                asked = null
                next()
            }
        }
    }

    /** A trim's notice says that what is held may be gone: it all goes before the notice is kept. */
    private fun take(chat: String, events: List<JSONObject>) {
        if (events.any(::trims)) store.trimmed(chat)
        store.apply(chat, events)
    }

    private fun next() {
        if (asked != null) return
        val chat = wanted.firstOrNull() ?: return
        val after = store.cursors()[chat]
        if (after == null) {
            wanted.remove(chat)
            next()
            return
        }
        asked = chat
        send(JSONObject().put("t", "sync").put("c", chat).put("after", after).toString())
    }
}

/** Whether [event] is the notice that the owner trimmed its chat (OWN-4). */
fun trims(event: JSONObject): Boolean = event.text("kind") == "created" &&
    event.optJSONObject("message")?.optJSONObject("notice")?.text("type").let { it == "messagesTrimmed" || it == "filesTrimmed" }

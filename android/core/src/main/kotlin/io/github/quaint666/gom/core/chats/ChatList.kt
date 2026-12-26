package io.github.quaint666.gom.core.chats

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.ChatStore
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.text
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * The chats of [me]: what the phone kept, then what the server says (MSG-62). Every change is told to [listener], from the thread
 * that made it, and kept on the phone. [fetch] asks for `GET /api/conversations`. Blocks: never on the main thread.
 */
class ChatList(private val me: String, private val store: ChatStore, private val fetch: () -> Answer) {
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
        val answer = fetch()
        synchronized(this) {
            if (closed) return
            val asked = if (answer.ok) parse(answer.body) else null
            if (asked == null) {
                tell(state.copy(offline = answer.status == 0, failure = if (answer.status == 0) null else Failure.of(answer),
                    ended = answer.status == 401))
                return
            }
            rows = asked
            keep()
            tell(State())
        }
    }

    /** The person left: nothing more is kept or told. */
    @Synchronized
    fun close() {
        closed = true
        listener = {}
    }

    private fun tell(next: State) {
        state = next.copy(chats = rows?.mapNotNull(Conversation::of))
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

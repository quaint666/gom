package io.github.quaint666.gom.core.thread

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.ThreadStore
import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.number
import org.json.JSONException
import org.json.JSONObject

/** How many of the newest kept messages are drawn at once, and how many more each step back adds: the server's page. */
private const val PAGE = 50

/**
 * One open conversation: what the phone kept of it first, then what the server says (MSG-65), and older pages as they are asked for
 * (MSG-5). The messages themselves live in [store], which the live socket writes too; [reread] takes them up again. [ask] is a GET
 * on Gom. Blocks: never on the main thread.
 */
class ChatThread(val chat: String, private val store: ThreadStore, private val ask: (String) -> Answer) {
    /**
     * [messages] is null until there is something to show, kept or asked for. [failure]: the last asking did not bring anything.
     * [gone]: the conversation is not the person's any more. [fetched]: the server's newest page is among them.
     */
    data class State(val messages: List<ThreadMessage>? = null, val hasOlder: Boolean = false, val loadingOlder: Boolean = false,
        val failure: Failure? = null, val gone: Boolean = false, val fetched: Boolean = false)

    @Volatile
    var state = State()
        private set

    /** The lowest number drawn: kept by the screen, so that a redrawn one reaches as far back as this one did. */
    @Volatile
    var from = 0L
        private set

    private var listener: (State) -> Unit = {}
    /** What the server last said of there being more before [from]; null when it has not said. */
    private var serverHasMore: Boolean? = null

    @Synchronized
    fun listen(changed: (State) -> Unit) {
        listener = changed
        changed(state)
    }

    /** What the phone holds, back to [since] where the screen reached further than the newest page before. */
    @Synchronized
    fun restore(since: Long? = null) {
        from = since ?: store.startOf(chat, PAGE, Long.MAX_VALUE) ?: 0
        show(state)
    }

    /** Asks for the newest page. [newest] is the number of the chat's last event as the list knows it. */
    fun load(newest: Long) {
        // Events that come while the page is on its way are taken by the store from here on, not dropped.
        store.begin(chat, newest)
        val asOf = store.cursor(chat)
        val answer = ask("/api/conversations/${safe(chat)}/messages")
        synchronized(this) {
            val page = take(answer, asOf, before = null) ?: return
            val (lowest, more) = page
            serverHasMore = more
            from = if (!more) 0 else if (from == 0L || store.messages(chat, from).isEmpty()) lowest else minOf(from, lowest)
            // What was drawn and turned out not to join the page has left the store.
            if (store.startOf(chat, 1, from) == null && from < lowest) from = lowest
            show(State(fetched = true))
        }
    }

    /**
     * One step further back (MSG-45): from the server, or with no connection from what the phone holds. With [to], everything
     * back to that message in one step (MSG-29).
     */
    fun older(to: String? = null) {
        val before = synchronized(this) {
            val oldest = state.messages?.firstOrNull()?.seq ?: return
            if (state.loadingOlder || !state.hasOlder) return
            tell(state.copy(loadingOlder = true))
            oldest
        }
        val asOf = store.cursor(chat)
        val answer = ask("/api/conversations/${safe(chat)}/messages?before=$before" + (to?.let { "&to=${safe(it)}" } ?: ""))
        synchronized(this) {
            val page = take(answer, asOf, before)
            if (page != null) {
                serverHasMore = page.second
                from = if (page.second) page.first else 0
            } else if (answer.status == 0) {
                from = store.startOf(chat, PAGE, before) ?: from
            }
            show(state.copy(loadingOlder = false))
        }
    }

    /** The store may have changed. */
    @Synchronized
    fun reread() {
        if (state.messages != null) show(state)
    }

    /** Keeps a page: the lowest number in it and whether there is more before it; null when there is no page. */
    private fun take(answer: Answer, asOf: Long, before: Long?): Pair<Long, Boolean>? {
        if (answer.status == 404) {
            store.forget(chat)
            tell(State(messages = emptyList(), gone = true))
            return null
        }
        val body = if (answer.ok) try { JSONObject(answer.body) } catch (_: JSONException) { null } else null
        val messages = body?.optJSONArray("messages")?.items()?.filterIsInstance<JSONObject>()
        if (messages == null) {
            tell(state.copy(failure = Failure.of(answer)))
            return null
        }
        val more = body.opt("hasMore") == true
        store.page(chat, messages, asOf, before, more)
        return (messages.mapNotNull { it.number("seq") }.minOrNull() ?: before ?: 0L) to more
    }

    private fun show(next: State) {
        if (next.gone) return
        val messages = store.messages(chat, from).mapNotNull(ThreadMessage::of)
        // Nothing kept and nothing asked yet: there is nothing to show, which is not the same as an empty conversation.
        val known = messages.isNotEmpty() || serverHasMore != null
        val older = (messages.isNotEmpty() && serverHasMore == true) || (from > 0 && store.startOf(chat, 1, from) != null)
        tell(next.copy(messages = messages.takeIf { known }, hasOlder = older))
    }

    private fun tell(next: State) {
        state = next
        listener(next)
    }

    private companion object {
        /** An id is a name, never more of a path. */
        fun safe(id: String) = id.filter { it.isLetterOrDigit() || it == '-' }
    }
}

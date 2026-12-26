package io.github.quaint666.gom.core.screens

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.groups.GroupsApi
import io.github.quaint666.gom.core.groups.Member
import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.text
import io.github.quaint666.gom.core.thread.ChatThread
import io.github.quaint666.gom.core.thread.Reads
import io.github.quaint666.gom.core.thread.ThreadMessage
import io.github.quaint666.gom.core.thread.TYPING_SHOWN_MS
import io.github.quaint666.gom.core.thread.Typer
import io.github.quaint666.gom.core.thread.typed
import org.json.JSONException
import org.json.JSONObject

/** The conversation on screen: its thread, how far the others have it, and a group's members. Blocks: never on the main thread. */
class OpenThread(private val gom: Gom, val chat: String, me: String) {
    val thread = ChatThread(chat, gom.chats) { gom.http.get(it) }
    /** What its encrypted messages say. */
    val words = OpenedWords(gom.e2e, me, chat)

    var state by mutableStateOf(ChatThread.State())
        private set
    var reads by mutableStateOf(Reads())
        private set
    /** What you wrote here that the server does not have yet. */
    var pending by mutableStateOf(emptyList<ThreadMessage>())
    /** A group's members. */
    var members by mutableStateOf(emptyList<Member>())
        private set
    /** Who is typing here, in the order they began (MSG-22). */
    var typers by mutableStateOf(emptyList<Typer>())
        private set

    init {
        thread.listen { state = it }
    }

    private val path = "/api/conversations/${chat.filter { it.isLetterOrDigit() || it == '-' }}"

    fun loadReads() {
        val answer = gom.http.get("$path/reads")
        // Only a nicety: without it your messages keep their one check.
        if (answer.ok) Reads.parse(answer.body)?.let { synchronized(this) { reads = it.keeping(reads) } }
    }

    fun loadMembers() {
        GroupsApi(gom.http).members(chat)?.let { members = it }
    }

    /** Takes off the typing line whoever was not heard of again by [now]. */
    fun stopTyping(now: Long) {
        synchronized(this) { typers = typers.filter { it.until > now } }
    }

    /** A frame of the socket, after the list has taken it into the phone's copies. */
    fun frame(text: String) {
        val frame = try { JSONObject(text) } catch (_: JSONException) { return }
        if (frame.text("c") != chat) return
        if (frame.text("t") == "typing") {
            val user = frame.text("u") ?: return
            synchronized(this) { typers = typers.typed(user, frame.text("n").orEmpty(), System.currentTimeMillis() + TYPING_SHOWN_MS) }
            return
        }
        // A message of theirs has come: they are not typing it any more.
        val events = frame.optJSONArray("events")?.items()?.filterIsInstance<JSONObject>() ?: listOfNotNull(frame.optJSONObject("event"))
        val wrote = events.filter { it.text("kind") == "created" }.mapNotNull { it.optJSONObject("message")?.optJSONObject("sender")?.text("id") }
        synchronized(this) {
            typers = typers.filterNot { it.id in wrote }
            reads = reads.take(frame)
        }
        thread.reread()
    }
}

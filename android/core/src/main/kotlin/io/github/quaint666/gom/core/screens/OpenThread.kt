package io.github.quaint666.gom.core.screens

import io.github.quaint666.gom.core.chats.trims
import io.github.quaint666.gom.core.chats.Conversation
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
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
class OpenThread(private val gom: Gom, val chat: String, me: String, was: Reads = Reads(),
    /** A thread's group, else the chat itself: its members are there. */
    private val home: String = chat,
    /** What of this chat did not open before. */
    shut: MutableSet<Locked> = mutableSetOf()) {
    val thread = ChatThread(chat, gom.chats) { gom.http.get(it) }
    /** What its encrypted messages say. */
    val words = OpenedWords(gom.e2e, me, chat, gom.attachments, { gom.account.keptMe()?.displayName },
        { gom.client.kept()?.reactions.orEmpty() }, shut)

    var state by mutableStateOf(ChatThread.State())
        private set
    var reads by mutableStateOf(was)
        private set
    /** What you wrote here that the server does not have yet. */
    var pending by mutableStateOf(emptyList<ThreadMessage>())
    /** A group's members: what was last heard from the start, so that each sender has their picture at once (UX-21). */
    @Suppress("UNCHECKED_CAST")
    var members by mutableStateOf(gom.seen.pages["members/$home"] as List<Member>? ?: emptyList())
        private set
    /** How often the server has said that this chat's keys changed. */
    var keyNews by mutableIntStateOf(0)
        private set
    /** Who is typing here, in the order they began (MSG-22). */
    var typers by mutableStateOf(emptyList<Typer>())
        private set
    /** The pinned messages this person can see, the newest pin first (MSG-14). Not kept on the phone. */
    var pins by mutableStateOf(emptyList<ThreadMessage>())
        private set
    /** The message a tap on a quote, a pin or a picture is taking the person to (MSG-29). */
    var sought by mutableStateOf<String?>(null)
    /** The search was asked for from the chat's information (MSG-58). */
    var seeking by mutableStateOf(false)

    private var safetyPart: SafetyPart? = null
    private var memberSafety: MemberSafety? = null
    internal fun safety(gom: Gom, chat: Conversation) = safetyPart ?: SafetyPart(gom, chat).also { safetyPart = it }
    internal fun theirs(gom: Gom, chat: Conversation) = memberSafety ?: MemberSafety(gom, chat).also { memberSafety = it }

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
        GroupsApi(gom.http).members(home)?.let {
            members = it
            // The chat's information keeps them under the same name.
            gom.seen.pages["members/$home"] = it
        }
    }

    /** Takes off the typing line whoever was not heard of again by [now]. */
    fun stopTyping(now: Long) {
        synchronized(this) { typers = typers.filter { it.until > now } }
    }

    fun loadPins() {
        val answer = gom.http.get("$path/pins")
        // As the pages: without an answer the bar stays as it is.
        if (!answer.ok) return
        val rows = try { JSONObject(answer.body).optJSONArray("pins")?.items() } catch (_: JSONException) { return }
        pins = rows.orEmpty().filterIsInstance<JSONObject>().mapNotNull(ThreadMessage::of)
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
        if (frame.text("t") == "keys") keyNews++
        synchronized(this) {
            typers = typers.filterNot { it.id in wrote }
            reads = reads.take(frame)
        }
        // After a trim the copies are gone (`CatchUp`): the newest page is asked for again.
        if (events.any(::trims)) thread.load(0) else thread.reread()
        // Someone pinned or unpinned, or a pinned message was changed, taken back or deleted for this person.
        val kind = frame.optJSONObject("event")?.text("kind")
        if (frame.text("t") == "pins" || (pins.isNotEmpty() && (frame.text("t") == "hidden" || kind == "deleted" || kind == "updated"))) {
            loadPins()
        }
    }
}

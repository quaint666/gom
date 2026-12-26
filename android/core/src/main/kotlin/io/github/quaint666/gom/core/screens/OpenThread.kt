package io.github.quaint666.gom.core.screens

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.text
import io.github.quaint666.gom.core.thread.ChatThread
import io.github.quaint666.gom.core.thread.Reads
import io.github.quaint666.gom.core.thread.ThreadMessage
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** The conversation on screen: its thread, how far the others have it, and a group's pictures. Blocks: never on the main thread. */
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
    /** How often the server has said that this chat's keys changed. */
    var keyNews by mutableIntStateOf(0)
        private set
    /** A group's members' pictures, by their id. */
    var avatars by mutableStateOf(emptyMap<String, String>())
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
        val answer = gom.http.get("$path/members")
        if (!answer.ok) return
        val members = try { JSONArray(answer.body).items().filterIsInstance<JSONObject>() } catch (_: JSONException) { return }
        avatars = members.mapNotNull { row -> row.text("id")?.let { id -> row.text("avatar")?.let { id to it } } }.toMap()
    }

    /** A frame of the socket, after the list has taken it into the phone's copies. */
    fun frame(text: String) {
        val frame = try { JSONObject(text) } catch (_: JSONException) { return }
        if (frame.text("c") != chat) return
        if (frame.text("t") == "keys") keyNews++
        synchronized(this) { reads = reads.take(frame) }
        thread.reread()
    }
}

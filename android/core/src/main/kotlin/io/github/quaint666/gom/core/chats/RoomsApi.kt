package io.github.quaint666.gom.core.chats

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.rooms.AudioRoom
import org.json.JSONObject

/** A group's audio rooms on the server: the list, and making, renaming and deleting one. Blocks: never on the main thread. */
class RoomsApi(private val send: (method: String, path: String, json: String?) -> Answer) {
    /** Null when the server did not give the list. */
    fun list(group: String): List<AudioRoom>? =
        send("GET", "/api/conversations/${clean(group)}/rooms", null).takeIf { it.ok }?.let { AudioRoom.parseList(it.body) }

    /** Null, or why not; likewise the next two. */
    fun make(group: String, name: String): Failure? = said(send("POST", "/api/conversations/${clean(group)}/rooms", named(name)))

    fun rename(room: String, name: String): Failure? = said(send("PATCH", "/api/rooms/${clean(room)}", named(name)))

    fun delete(room: String): Failure? = said(send("DELETE", "/api/rooms/${clean(room)}", null))

    private fun named(name: String) = JSONObject().put("name", name).toString()

    private fun said(answer: Answer): Failure? = answer.takeIf { !it.ok }?.let(Failure::of)

    private fun clean(id: String) = id.filter { it.isLetterOrDigit() || it == '-' }
}

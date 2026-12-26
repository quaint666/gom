package io.github.quaint666.gom.core.groups

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.Doors
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.GomHttp
import io.github.quaint666.gom.core.chats.Person
import io.github.quaint666.gom.core.chats.friendsOf
import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.text
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * One member of a group, as `GET …/members` says. [gomId] is given for yourself and your friends only (GRP-2); [request] is the
 * friend request between you: "sent", "received" or "none".
 */
data class Member(val id: String, val name: String, val avatar: String?, val isMe: Boolean, val role: String, val friend: Boolean,
    val gomId: String?, val request: String)

/** Someone a member asked to add, and who asked (GRP-8). */
data class Waiting(val id: String, val name: String, val askedBy: String)

/** Someone who may not be added back. */
data class Banned(val id: String, val name: String)

/** What a group's screens ask of the server. Every call blocks: never on the main thread. */
class GroupsApi(private val http: GomHttp) {
    /** The answer's body has the new group's "id". */
    fun create(title: String, gomIds: List<String>) =
        ask("POST", "/api/conversations/group", JSONObject().put("title", title).put("members", JSONArray(gomIds)))

    /** Null when the server did not give the list. */
    fun members(chat: String): List<Member>? = list("${of(chat)}/members", null) { row ->
        val id = row.text("id") ?: return@list null
        Member(id, row.text("displayName").orEmpty(), row.text("avatar"), row.opt("isMe") == true, row.text("role") ?: "member",
            row.opt("isFriend") == true, row.text("gomId"), row.text("request") ?: "none")
    }

    fun waiting(chat: String): List<Waiting>? = list("${of(chat)}/requests", "requests") { row ->
        val id = row.text("id") ?: return@list null
        Waiting(id, row.text("displayName").orEmpty(), row.optJSONObject("by")?.text("displayName").orEmpty())
    }

    /** The people you asked to add who still wait (GRP-8), which a plain member may ask too. */
    fun mine(chat: String): List<Waiting>? = list("${of(chat)}/requests?mine=true", "requests") { row ->
        val id = row.text("id") ?: return@list null
        Waiting(id, row.text("displayName").orEmpty(), "")
    }

    fun banned(chat: String): List<Banned>? = list("${of(chat)}/bans", "bans") { row ->
        row.text("id")?.let { Banned(it, row.text("displayName").orEmpty()) }
    }

    fun friends(): List<Person>? = http.get("/api/friends").let { if (it.ok) friendsOf(it.body) else null }

    /** The answer's "status" is "pending" when a leader or deputy has to say yes first (GRP-8). */
    fun add(chat: String, gomId: String) = ask("POST", "${of(chat)}/members", JSONObject().put("gomId", gomId))

    fun remove(chat: String, user: String, ban: Boolean) = ask("DELETE", "${of(chat)}/members/${safe(user)}${if (ban) "?ban=true" else ""}")

    fun leave(chat: String) = ask("DELETE", "${of(chat)}/members/me")

    fun deputy(chat: String, user: String, on: Boolean) =
        ask("PUT", "${of(chat)}/members/${safe(user)}/role", JSONObject().put("role", if (on) "deputy" else "member"))

    fun handOver(chat: String, user: String) = ask("POST", "${of(chat)}/leader", JSONObject().put("userId", user))

    fun end(chat: String) = ask("DELETE", of(chat))

    fun rename(chat: String, title: String) = ask("PATCH", of(chat), JSONObject().put("title", title))

    fun approval(chat: String, on: Boolean) = ask("PUT", "${of(chat)}/settings", JSONObject().put("joinApproval", on))

    fun approve(chat: String, user: String) = ask("POST", "${of(chat)}/requests/${safe(user)}/approve")

    fun decline(chat: String, user: String) = ask("DELETE", "${of(chat)}/requests/${safe(user)}")

    fun unban(chat: String, user: String) = ask("DELETE", "${of(chat)}/bans/${safe(user)}")

    /** Asks a fellow member to be friends, or says yes to their request (GRP-2). */
    fun befriend(chat: String, user: String) = ask("POST", "${of(chat)}/members/${safe(user)}/friend-request")

    /** A new length for disappearing messages, or null to turn them off (MSG-46). */
    fun disappear(chat: String, seconds: Long?) = ask("PUT", "${of(chat)}/disappear", JSONObject().put("seconds", seconds ?: JSONObject.NULL))

    private fun of(chat: String) = "/api/conversations/${safe(chat)}"

    /** An id is a name, never more of a path. */
    private fun safe(id: String) = id.filter { it.isLetterOrDigit() || it == '-' }

    private fun ask(method: String, path: String, body: JSONObject? = null): Doors.Answered = answered(http.send(method, path, body?.toString()))

    private fun answered(answer: Answer): Doors.Answered {
        if (!answer.ok) return Doors.Answered.Refused(Failure.of(answer))
        return Doors.Answered.Ok(try { JSONObject(answer.body) } catch (_: JSONException) { JSONObject() })
    }

    private fun <T : Any> list(path: String, under: String?, read: (JSONObject) -> T?): List<T>? {
        val answer = http.get(path)
        if (!answer.ok) return null
        return try {
            val all = if (under == null) JSONArray(answer.body) else JSONObject(answer.body).getJSONArray(under)
            all.items().filterIsInstance<JSONObject>().mapNotNull(read)
        } catch (_: JSONException) {
            null
        }
    }
}

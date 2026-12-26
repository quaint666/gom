package io.github.quaint666.gom.core.owner

import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.GomHttp
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.text
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** Someone asking to join, with the note they wrote (INV-7, INV-9). */
data class JoinRequest(val gomId: String, val displayName: String, val note: String, val requestedAt: String, val refused: Boolean)

/** Whether anyone may ask to join, and who asked: waiting first, then refused, as the server orders them. */
data class JoinRequests(val open: Boolean, val requests: List<JoinRequest>)

/** A message from the privacy page's form (OWN-5); [replyTo] is how its writer says to answer. */
data class ContactMessage(val id: String, val body: String, val replyTo: String?, val createdAt: String)

/** A group the owner leads or is a deputy of, so that a person approved can be put in it (INV-10). */
data class OwnerGroup(val id: String, val title: String)

/** A list asked for, or why there is none. */
sealed interface Read<out T> {
    data class Got<T>(val value: T) : Read<T>
    data class Refused(val failure: Failure) : Read<Nothing>
}

/**
 * What the owner's two screens ask of the server, which refuses everyone else (SEC-21). Notes and messages are only handed on:
 * nothing of them is kept on the phone (OWN-14). Every call blocks: never on the main thread.
 */
class OwnerApi(private val http: GomHttp) {
    fun requests(): Read<JoinRequests> = read("/api/join-requests") { answer ->
        JoinRequests(answer.opt("open") == true, rows(answer, "requests") { row ->
            row.text("gomId")?.let {
                JoinRequest(it, row.text("displayName") ?: it, row.text("note").orEmpty(), row.text("requestedAt").orEmpty(),
                    row.opt("refused") == true)
            }
        })
    }

    /** Null when they cannot be read: approving then offers no group. */
    fun groups(): List<OwnerGroup>? {
        val answer = http.get("/api/conversations")
        if (!answer.ok) return null
        return try {
            JSONArray(answer.body).items().filterIsInstance<JSONObject>().mapNotNull(Conversation::of)
                .filter { it.group && (it.role == "leader" || it.role == "deputy") }.map { OwnerGroup(it.id, it.title ?: "…") }
        } catch (_: JSONException) {
            null
        }
    }

    fun contacts(): Read<List<ContactMessage>> = read("/api/contact") { answer ->
        rows(answer, "messages") { row ->
            row.text("id")?.let { ContactMessage(it, row.text("body").orEmpty(), row.text("replyTo"), row.text("createdAt").orEmpty()) }
        }
    }

    /** Whether asking to join is open. Null when done, otherwise why not; so are the four below. */
    fun setOpen(open: Boolean): Failure? = act("PUT", "/api/sign-up-open", JSONObject().put("open", open))

    fun approve(gomId: String, group: String?): Failure? =
        act("POST", "/api/join-requests/${name(gomId)}/approve", group?.let { JSONObject().put("group", it) })

    fun refuse(gomId: String): Failure? = act("POST", "/api/join-requests/${name(gomId)}/refuse")

    fun delete(gomId: String): Failure? = act("DELETE", "/api/join-requests/${name(gomId)}")

    fun deleteContact(id: String): Failure? = act("DELETE", "/api/contact/${id.filter { it.isLetterOrDigit() || it == '-' }}")

    /** A Gom ID is a name, never a path. */
    private fun name(gomId: String) = gomId.filter { it.isLetterOrDigit() || it == '_' }

    private fun act(method: String, path: String, body: JSONObject? = null): Failure? {
        val answer = http.send(method, path, body?.toString())
        return if (answer.ok) null else Failure.of(answer)
    }

    private fun <T> read(path: String, parse: (JSONObject) -> T): Read<T> {
        val answer = http.get(path)
        if (!answer.ok) return Read.Refused(Failure.of(answer))
        return try {
            Read.Got(parse(JSONObject(answer.body)))
        } catch (_: JSONException) {
            Read.Refused(Failure("unknown"))
        }
    }

    private fun <T : Any> rows(answer: JSONObject, name: String, parse: (JSONObject) -> T?): List<T> =
        answer.getJSONArray(name).items().filterIsInstance<JSONObject>().mapNotNull(parse)
}

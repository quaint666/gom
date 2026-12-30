package io.github.quaint666.gom.core.contacts

import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.e2e.Envelope64
import io.github.quaint666.gom.core.GomHttp
import io.github.quaint666.gom.core.chats.Person
import io.github.quaint666.gom.core.chats.fold
import io.github.quaint666.gom.core.chats.friendsOf
import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.millis
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.text
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** A request waiting: someone's to you ([id] and picture given), or yours to them (neither). */
data class Request(val id: String?, val gomId: String, val name: String, val avatar: String?, val at: Long?, val quiet: Boolean = false)

/** `GET /api/friends`. */
data class FriendLists(val friends: List<Person> = emptyList(), val incoming: List<Request> = emptyList(), val outgoing: List<Request> = emptyList()) {
    companion object {
        /** Null when [body] is not that answer. */
        fun parse(body: String): FriendLists? = try {
            val lists = JSONObject(body)
            fun requests(name: String) = lists.getJSONArray(name).items().filterIsInstance<JSONObject>().mapNotNull { row ->
                Request(row.text("id"), row.text("gomId") ?: return@mapNotNull null, row.text("displayName").orEmpty(), row.text("avatar"),
                    row.text("createdAt")?.let(::millis), row.optBoolean("quiet"))
            }
            FriendLists(friendsOf(body), requests("incoming"), requests("outgoing"))
        } catch (_: JSONException) {
            null
        }
    }
}

/** Someone this person blocked: a name and no Gom ID (FRD-15). */
data class Blocked(val id: String, val name: String)

/** A group a card says you are both in. */
data class Shared(val id: String, val title: String, val members: Int)

/** `GET /api/people/{id}`. [friend] is "friends", "sent", "received" or "none". */
data class Card(val id: String, val name: String, val gomId: String?, val avatar: String?, val cover: String?, val about: String?,
    val friend: String, val blocked: Boolean, val deleted: Boolean, val groups: List<Shared>) {
    companion object {
        /** Null when [body] is not that answer. */
        fun parse(body: String): Card? = try {
            val card = JSONObject(body)
            Card(card.getString("id"), card.getString("displayName"), card.text("gomId"), card.text("avatar"), card.text("cover"),
                card.text("about"), card.text("friend") ?: "none", card.opt("blocked") == true, card.opt("deleted") == true,
                card.optJSONArray("commonGroups")?.items()?.filterIsInstance<JSONObject>()?.mapNotNull { group ->
                    Shared(group.text("id") ?: return@mapNotNull null, group.text("title").orEmpty(), (group.number("memberCount") ?: 0).toInt())
                }.orEmpty())
        } catch (_: JSONException) {
            null
        }
    }
}

/** What an encrypted message's key is found by. */
data class ReportedSealed(val sender: String, val clientId: String, val envelope: Envelope64)

/** What a report is about (RPT-1): a person, or one message of a conversation. [canBlock]: a friend, so "also block" may be offered (RPT-4). */
data class ReportTarget(val name: String, val canBlock: Boolean, val userId: String? = null, val conversationId: String? = null,
    val messageId: String? = null,
    /** Set for an encrypted message. */
    val sealed: ReportedSealed? = null)

/** What the server answered to a request to be friends: they are friends now, or one is waiting. Or why neither. */
sealed interface Asked {
    data class Done(val friends: Boolean) : Asked
    data class Refused(val failure: Failure) : Asked
}

/** The requests about people. Each act answers null when done, else why not. Blocks: never on the main thread. */
class ContactsApi(private val http: GomHttp) {
    /** Null when the server gave no answer that can be read. */
    fun lists(): FriendLists? = http.get("/api/friends").let { if (it.ok) FriendLists.parse(it.body) else null }

    fun blocked(): List<Blocked>? {
        val answer = http.get("/api/blocks")
        if (!answer.ok) return null
        return try {
            JSONArray(answer.body).items().filterIsInstance<JSONObject>().mapNotNull { row ->
                Blocked(row.text("id") ?: return@mapNotNull null, row.text("displayName").orEmpty())
            }
        } catch (_: JSONException) {
            null
        }
    }

    /** A card, or why it cannot be shown. */
    fun card(userId: String): Pair<Card?, Failure?> {
        val answer = http.get("/api/people/${safe(userId)}")
        val card = if (answer.ok) Card.parse(answer.body)?.takeIf { it.id == userId } else null
        return card to (if (card != null) null else Failure.of(answer))
    }

    /** A leading "@" typed with the ID is forgiven (FRD-1). */
    fun ask(typed: String): Asked {
        val answer = http.send("POST", "/api/friends/requests", JSONObject().put("gomId", typed.trim().removePrefix("@")).toString())
        if (!answer.ok) return Asked.Refused(Failure.of(answer))
        return Asked.Done(try { JSONObject(answer.body).opt("status") == "friends" } catch (_: JSONException) { false })
    }

    /** Asks someone known only from a group you are both in. */
    fun askMember(group: String, userId: String) = act("POST", "/api/conversations/${safe(group)}/members/${safe(userId)}/friend-request")

    fun accept(gomId: String) = act("POST", "/api/friends/requests/${safe(gomId)}/accept")

    /** Declines theirs or cancels yours. */
    fun withdraw(gomId: String) = act("DELETE", "/api/friends/requests/${safe(gomId)}")

    fun unfriend(gomId: String) = act("DELETE", "/api/friends/${safe(gomId)}")

    /** By their Gom ID where you may see it, else by the id you see them by (FRD-14). */
    fun block(gomId: String?, userId: String?) =
        act("POST", if (gomId != null) "/api/blocks/${safe(gomId)}" else "/api/blocks/by-id/${safe(userId.orEmpty())}")

    fun unblock(userId: String) = act("DELETE", "/api/blocks/by-id/${safe(userId)}")

    /** The one-to-one conversation with a friend, made if it is not there yet: its id, or why not. */
    fun openDirect(gomId: String): Pair<String?, Failure?> {
        val answer = http.send("POST", "/api/conversations/direct", JSONObject().put("gomId", gomId).toString())
        val id = try { if (answer.ok) JSONObject(answer.body).opt("id") as? String else null } catch (_: JSONException) { null }
        return id to (if (id != null) null else Failure.of(answer))
    }

    /** [messageKey] goes with a report of an encrypted message: the server takes none without it (E2E-52). */
    fun report(target: ReportTarget, note: String, alsoBlock: Boolean, messageKey: String? = null): Failure? {
        val body = JSONObject()
        target.userId?.let { body.put("userId", it) }
        target.conversationId?.let { body.put("conversationId", it) }
        target.messageId?.let { body.put("messageId", it) }
        messageKey?.let { body.put("messageKey", it) }
        if (note.isNotBlank()) body.put("note", note)
        if (alsoBlock && target.canBlock) body.put("block", true)
        return act("POST", "/api/reports", body.toString())
    }

    /** An id is a name, never more of a path. */
    private fun safe(id: String) = id.filter { it.isLetterOrDigit() || it == '-' || it == '_' }

    private fun act(method: String, path: String, body: String? = null): Failure? {
        val answer = http.send(method, path, body)
        return if (answer.ok) null else Failure.of(answer)
    }
}

/** How many "Gần đây" shows; with this many or fewer it would only repeat the list (CON-2). */
const val RECENT = 5

/** The list of one tab: the ones talked with last, then everyone A to Z under their letters. */
data class Listing<T>(val recent: List<T>, val letters: List<Pair<String, List<T>>>)

/** A name's letter: no accents, no capitals, "Đ" under D, anything else under "#". */
fun letterOf(name: String): String {
    val first = fold(name).firstOrNull()?.uppercaseChar()
    return if (first != null && first in 'A'..'Z') first.toString() else "#"
}

/**
 * [rows] as a tab shows them (CON-2): [lastTalk] is when each was last talked with, or null for never. A search shows only what it
 * was given, so no "Gần đây".
 */
fun <T> listing(rows: List<T>, searching: Boolean, total: Int, name: (T) -> String, lastTalk: (T) -> Long?): Listing<T> {
    val recent = if (searching || total <= RECENT) emptyList()
    else rows.mapNotNull { row -> lastTalk(row)?.let { row to it } }.sortedByDescending { it.second }.take(RECENT).map { it.first }
    val letters = rows.sortedBy { fold(name(it)) }.groupBy { letterOf(name(it)) }.toList()
        .sortedWith(compareBy({ it.first == "#" }, { it.first }))
    return Listing(recent, letters)
}

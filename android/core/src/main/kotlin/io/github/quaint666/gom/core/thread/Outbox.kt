package io.github.quaint666.gom.core.thread

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.OutboxStore
import io.github.quaint666.gom.core.showsNothing
import io.github.quaint666.gom.core.e2e.Content
import io.github.quaint666.gom.core.e2e.FileRef
import io.github.quaint666.gom.core.e2e.Readable
import io.github.quaint666.gom.core.e2e.Sealing
import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.live.Timers
import io.github.quaint666.gom.core.text
import java.util.UUID
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** A busy or failing server is tried this many times before a message is called failed; no connection is waited out. */
private const val MOST_SERVER_TRIES = 5
private const val MOST_WAIT_MS = 30_000L
/** A proxy answering for a server that is away: waited out like no connection. */
private val AWAY = setOf(502, 503, 504, 530)

/** Marks a reply that could not be sealed: its words wait for the chat's message field, and it is never sent (E2E-53). */
private const val FOR_FIELD = "field"

/** What became of a reply from a notification. */
enum class Posted { SENT, WAITS, IN_FIELD }

/** The words that wait for [chat]'s message field, taken out of what is kept; null when there are none. Blocks. */
fun takeForField(store: OutboxStore, chat: String): String? {
    val found = store.outbox().filter { (of, item) -> of == chat && item.has(FOR_FIELD) }.map { it.second }
    found.forEach { store.drop(it.getString("clientId")) }
    return found.mapNotNull { it.text("body") }.joinToString("\n").ifEmpty { null }
}

/**
 * Messages on their way (`chat/outbox.ts`): one at a time for each conversation in the order written, kept on the phone until the
 * server answers, sent again with the same id (MSG-2, 7, 9, DLV-14). Nothing goes out while [pause]d, which is while the app is not
 * in front. [readable] is asked before each post: nothing readable goes into an encrypted chat, where [seal] seals it (E2E-38). [send] posts a body to a conversation's messages; [sent] takes the server's answer; [changed] hears which conversation's
 * waiting messages are different. Blocks: never on the main thread.
 */
class Outbox(private val me: String, private val name: String, private val store: OutboxStore, private val timers: Timers,
    private val send: (String, String) -> Answer, private val sent: (String, JSONObject) -> Unit, private val changed: (String) -> Unit,
    private val newId: () -> String = { UUID.randomUUID().toString() }, private val now: () -> Long = System::currentTimeMillis,
    private val readable: (String) -> Readable,
    /** Whether words sent to this chat now make a group's first keys, though it still takes readable ones (E2E-107). */
    private val begins: (String) -> Boolean = { false },
    /** Seals for a chat that takes nothing readable: the chat, the message's id, what it says, what it answers and its files. */
    private val seal: (String, String, Content, String?, List<FileRef>) -> Sealing =
        { _, _, _, _, _ -> Sealing.Refused("chat_encrypted") }) {

    private class Waiting(val chat: String, val item: JSONObject) {
        val clientId: String = item.getString("clientId")
        var state = if (item.has("failed")) SendState.FAILED else SendState.QUEUED
        var error: String? = item.text("failed")
        /** How often the server, not the connection, has turned it away. */
        var tries = 0
    }

    private val waiting = mutableListOf<Waiting>()
    private val flushing = mutableSetOf<String>()
    private val retries = mutableMapOf<String, AutoCloseable>()
    private val failures = mutableMapOf<String, Int>()
    private var paused = true

    /**
     * Puts back what was waiting when the app last ended (MSG-9), and takes what was kept since by another hand: a reply from a
     * notification (NOT-24).
     */
    fun restore() {
        val chats = synchronized(this) {
            val held = waiting.mapTo(mutableSetOf()) { it.clientId }
            val found = store.outbox().filter { (_, item) ->
                item.has("clientId") && !item.has(FOR_FIELD) && item.getString("clientId") !in held
            }
            for ((chat, item) in found) waiting.add(Waiting(chat, item))
            found.map { it.first }.distinct()
        }
        chats.forEach(changed)
    }

    /**
     * A reply from a notification: kept as any message of yours before it is sent, and tried once, behind what already waits in
     * [chat] (NOT-24, MSG-7). One that [waits][Posted.WAITS] goes when the app is next in front. One for an encrypted chat that
     * is turned away is never sent: its words are kept for the chat's message field (E2E-53).
     */
    fun postOnce(chat: String, body: String): Posted {
        if (showsNothing(body)) return Posted.SENT   // there is nothing to send (MSG-70)
        restore()
        val before = synchronized(this) { waiting.mapTo(mutableSetOf()) { it.clientId } }
        val send = hold(chat, body)
        val mine = synchronized(this) {
            paused = false
            waiting.first { it.clientId !in before }.clientId
        }
        send()
        pause()
        val left = synchronized(this) { waiting.firstOrNull { it.clientId == mine } } ?: return Posted.SENT
        if (left.state != SendState.FAILED || readable(chat) != Readable.NO) return Posted.WAITS
        synchronized(this) {
            left.item.put(FOR_FIELD, true)
            left.item.remove("failed")
            store.note(mine, left.item)
            waiting.remove(left)
        }
        changed(chat)
        return Posted.IN_FIELD
    }

    /** What is waiting in [chat], as the thread draws it. */
    @Synchronized
    fun pending(chat: String): List<ThreadMessage> = waiting.filter { it.chat == chat }.map { message(it) }

    @Synchronized
    fun count(): Int = waiting.size

    /** Puts a message of yours in [chat] and sends it. */
    fun post(chat: String, body: String, reply: Quote? = null) = hold(chat, body, reply)()

    /**
     * Keeps a message of yours for [chat], as the answer to [reply] where one is being written. What it gives back sends it: kept
     * in one step and sent in another, so that a slow send does not hold back the next one written.
     */
    fun hold(chat: String, body: String, reply: Quote? = null, files: List<Attached> = emptyList(), sticker: String? = null,
        mentions: List<String> = emptyList(), clientId: String = newId(), passedOn: Boolean = false): () -> Unit {
        val said = if (showsNothing(body)) "" else body
        if (said.isEmpty() && files.isEmpty() && sticker == null) return {}   // nothing to say (MSG-70)
        val item = JSONObject().put("clientId", clientId).put("body", said).put("createdAt", now())
        // Passed-on words mention nobody, "@all" included (MSG-25).
        if (passedOn && '@' in said) item.put("noMentions", true)
        // Already uploaded: the message names them, in the order chosen (MED-22).
        if (files.isNotEmpty()) item.put("attachments", JSONArray(files.map(Attached::json)))
        if (reply != null) item.put("reply", quoteJson(reply))
        // A sticker is the whole message: it has no words and no files (MED-11).
        if (sticker != null) item.put("sticker", sticker)
        // Who the words mention, as chosen from the "@" list (MSG-23).
        if (mentions.isNotEmpty()) item.put("mentions", JSONArray(mentions))
        synchronized(this) {
            store.hold(chat, item.getString("clientId"), item)
            waiting.add(Waiting(chat, item))
        }
        changed(chat)
        return { flush(chat) }
    }

    /** "Send again" (MSG-8): the same id, so that it cannot be there twice. */
    fun retry(clientId: String) {
        val found = synchronized(this) {
            val found = waiting.firstOrNull { it.clientId == clientId } ?: return
            found.state = SendState.QUEUED
            found.tries = 0
            found.error = null
            found.item.remove("failed")
            store.note(clientId, found.item)
            found
        }
        changed(found.chat)
        flush(found.chat)
    }

    /** "Delete" of a failed message, and what the server is heard to have already. */
    fun drop(clientId: String) {
        val chat = synchronized(this) {
            val found = waiting.firstOrNull { it.clientId == clientId } ?: return
            waiting.remove(found)
            store.drop(clientId)
            found.chat
        }
        changed(chat)
    }

    /** The app is in front and the connection is there: everything waiting is tried now. */
    fun resume() {
        val chats = synchronized(this) {
            paused = false
            retries.values.forEach(AutoCloseable::close)
            retries.clear()
            waiting.map { it.chat }.distinct()
        }
        chats.forEach(::flush)
    }

    @Synchronized
    fun pause() {
        paused = true
        retries.values.forEach(AutoCloseable::close)
        retries.clear()
    }

    /** Sends the waiting messages of one conversation until they are gone, or the connection or server says wait. */
    fun flush(chat: String) {
        synchronized(this) { if (!flushing.add(chat)) return }
        try {
            while (true) {
                val next = synchronized(this) {
                    if (paused) null else waiting.firstOrNull { it.chat == chat && it.state != SendState.FAILED }
                        ?.also { it.state = SendState.SENDING }
                } ?: return
                changed(chat)
                val answer = when (readable(chat)) {
                    // The first thing said in a group makes its keys and goes sealed (E2E-107).
                    Readable.YES -> if (begins(chat)) sendSealed(next)
                        else send(chat, plain(next).toString())
                    // Readable words never leave the phone for this chat: they go sealed, or not at all (E2E-38).
                    Readable.NO -> sendSealed(next)
                    // Not known yet: it waits, as with no connection.
                    Readable.UNKNOWN -> Answer(0, "")
                }
                if (!settle(next, answer)) return
            }
        } finally {
            synchronized(this) { flushing.remove(chat) }
        }
    }

    private fun plain(next: Waiting): JSONObject {
        val body = JSONObject().put("clientId", next.clientId).put("body", next.item.text("body").orEmpty())
        next.item.optJSONObject("reply")?.let { body.put("replyTo", it.text("id")) }
        next.item.text("sticker")?.let { body.put("sticker", it) }
        if (next.item.opt("noMentions") == true) body.put("noMentions", true)
        next.item.optJSONArray("mentions")?.let { body.put("mentions", it) }
        val files = attachedOf(next.item)
        if (files.isNotEmpty()) body.put("attachments", JSONArray(files.mapNotNull { it.id }))
        return body
    }

    /** Sends [next] sealed; with a file that was not sealed for it, it is not sent at all. */
    private fun sendSealed(next: Waiting): Answer {
        val files = attachedOf(next.item)
        if (files.any { it.sealed == null }) return refusal("chat_encrypted")
        val replyTo = next.item.optJSONObject("reply")?.text("id")
        val content = next.item.text("sticker")?.let(Content::Sticker) ?: Content.Words(next.item.text("body").orEmpty())
        return when (val out = seal(next.chat, next.clientId, content, replyTo, files.mapNotNull { it.sealed })) {
            is Sealing.Refused -> if (out.code == "network") Answer(0, "") else refusal(out.code)
            is Sealing.Done -> {
                val words = JSONObject().put("keyNumber", out.keyNumber).put("ciphertext", out.ciphertext).put("signature", out.signature)
                val body = JSONObject().put("clientId", next.clientId).put("sealed", words)
                if (replyTo != null) body.put("replyTo", replyTo)
                // Who the words mention travels beside them, as they cannot be read on the way (MSG-23).
                if (next.item.opt("noMentions") == true) body.put("noMentions", true) else {
                    next.item.optJSONArray("mentions")?.let { body.put("mentions", it) }
                    val said = (content as? Content.Words)?.text.orEmpty()
                    if (namedIn(said, mapOf(MENTION_ALL to null)).isNotEmpty()) body.put("mentionsAll", true)
                }
                if (files.isNotEmpty()) body.put("attachments", JSONArray(files.mapNotNull { it.id }))
                send(next.chat, body.toString())
            }
        }
    }

    private fun refusal(code: String) = Answer(409, JSONObject().put("error", code).toString())

    /** Takes the server's answer to [item]; false when the conversation has to wait. */
    private fun settle(item: Waiting, answer: Answer): Boolean {
        val chat = item.chat
        if (answer.ok) {
            val message = try { JSONObject(answer.body) } catch (_: JSONException) { null }
            if (message != null) sent(chat, message)
            synchronized(this) { failures.remove(chat) }
            drop(item.clientId)
            return true
        }
        val code = when {
            answer.status == 0 -> "network"
            else -> answer.error ?: if (answer.status == 401) "unauthorized" else if (answer.status >= 500) "server" else "unknown"
        }
        val goesOn = synchronized(this) {
            // "keys_stale": another step of the chat's keys came first; it is sealed again under the newest.
            val transient = code == "network" || code == "server" || code == "too_many_messages" || code == "keys_stale"
            if (code != "network" && answer.status !in AWAY) item.tries++
            when {
                // The sign-in is over, or this app is too old: it waits, kept, for what comes after.
                code == "unauthorized" || code == "ended_by_you" || code == "app_update_required" || code == "update_required" -> {
                    item.state = SendState.QUEUED
                    false
                }
                transient && item.tries < MOST_SERVER_TRIES -> {
                    item.state = SendState.QUEUED
                    item.error = code
                    later(chat, answer.retryAfter.takeIf { code == "too_many_messages" })
                    false
                }
                // Turned away for good: it stays, with the reason, and the ones behind it go on (MSG-7).
                else -> {
                    item.state = SendState.FAILED
                    item.error = code
                    item.item.put("failed", code)
                    store.note(item.clientId, item.item)
                    true
                }
            }
        }
        changed(chat)
        return goesOn
    }

    private fun later(chat: String, asked: Int?) {
        retries.remove(chat)?.close()
        val failed = failures[chat] ?: 0
        val wait = if (asked != null) maxOf(1, asked) * 1000L else minOf(MOST_WAIT_MS, 1000L shl minOf(failed, 5))
        failures[chat] = failed + 1
        retries[chat] = timers.later(wait) {
            synchronized(this) { retries.remove(chat) }
            flush(chat)
        }
    }

    private fun message(waiting: Waiting): ThreadMessage {
        val item = waiting.item
        return ThreadMessage(id = waiting.clientId, seq = 0, clientId = waiting.clientId, senderId = me, senderName = name,
            body = item.text("body").orEmpty(), createdAt = item.optLong("createdAt"), reply = item.optJSONObject("reply")?.let(::quoteOf),
            attachments = attachedOf(item), state = waiting.state, error = waiting.error,
            sticker = item.text("sticker"),
            mentions = item.optJSONArray("mentions")?.items()?.filterIsInstance<String>().orEmpty())
    }

    private fun attachedOf(item: JSONObject): List<Attached> =
        item.optJSONArray("attachments")?.items()?.filterIsInstance<JSONObject>()?.mapNotNull(Attached::of).orEmpty()

    private fun quoteJson(quote: Quote) = JSONObject().put("id", quote.id).put("senderId", quote.senderId).put("senderName", quote.senderName)
        .put("snippet", quote.snippet).put("sticker", quote.sticker).put("attachment", quote.attachment)

    private fun quoteOf(json: JSONObject): Quote? = json.text("id")?.let {
        Quote(it, json.text("senderId"), json.text("senderName"), json.text("snippet"), json.opt("sticker") == true, json.text("attachment"))
    }
}

package io.github.quaint666.gom.core.thread

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.e2e.Readable
import java.util.UUID
import org.json.JSONException
import org.json.JSONObject

/** How many conversations one message may be passed on to at once, as the pages have it (`chat/forward.tsx`, MSG-49). */
const val FORWARD_MOST = 5

/** What is being passed on: a message's words, pictures and files, or its sticker. */
data class Passing(val body: String, val attachments: List<Attached>, val sticker: String?)

/**
 * Whether [message] may be passed on. One that came sealed may not: the app has no warning before words leave an encrypted chat
 * (E2E-76), so none of them leave it.
 */
fun forwardable(message: ThreadMessage): Boolean =
    message.state == null && !message.sealed && message.envelope == null && message.notice == null &&
        (message.body.isNotEmpty() || message.sticker != null || message.attachments.any { it.id != null && !it.removed && !it.shut })

/** How passing on to one conversation went. */
sealed interface Passed {
    data object Sent : Passed
    /** It waits, as anything written with no connection does. */
    data object Queued : Passed
    data class Failed(val failure: Failure) : Passed
    data object SignedOut : Passed
}

/**
 * Passing a message on (MSG-16, 25, 49): a new message from this person, with nothing saying who wrote it first. Pictures and files
 * are copied by the server first; the messages then use the same queue as writing. [copy] asks for a copy of an upload for a
 * conversation. Blocks: never on the main thread.
 */
class Forwarder(private val outbox: Outbox, private val copy: (String, String) -> Answer,
    /** Whether a chat takes readable things: a copy of a picture or file is one (E2E-38). */
    private val readable: (String) -> Readable,
    private val newId: () -> String = { UUID.randomUUID().toString() }) {

    /** To one conversation, and then [note] after it, unless what it is about was refused. */
    fun send(what: Passing, target: String, note: String): Passed {
        // What came sealed is not copied anywhere, and nothing is copied for a chat that is not known to take readable things.
        if (what.attachments.isNotEmpty()) {
            val judged = if (what.attachments.any { it.sealed != null }) Readable.NO else readable(target)
            if (judged != Readable.YES) return Passed.Failed(Failure(if (judged == Readable.NO) "chat_encrypted" else "network"))
        }
        val copies = mutableListOf<Attached>()
        for (attached in what.attachments) {
            val answer = copy(target, attached.id ?: continue)
            if (answer.status == 401) return Passed.SignedOut
            val made = if (!answer.ok) null else try { Attached.of(JSONObject(answer.body)) } catch (_: JSONException) { null }
            // Nothing is sent when a file cannot be copied.
            copies.add(made ?: return Passed.Failed(Failure.of(answer)))
        }
        val passed = post(target, what.body, copies, what.sticker, passedOn = true)
        if (note.isEmpty() || passed is Passed.Failed) return passed
        // The note goes behind it: one still waiting keeps the note waiting after it.
        val said = post(target, note, emptyList(), null, passedOn = false)
        return if (said == Passed.Sent) passed else said
    }

    /** One refused for good is taken out again: it is told where the person is, not left in a chat they are not in. */
    private fun post(target: String, body: String, files: List<Attached>, sticker: String?, passedOn: Boolean): Passed {
        val clientId = newId()
        outbox.hold(target, body, files = files, sticker = sticker, clientId = clientId, passedOn = passedOn)()
        val left = outbox.pending(target).firstOrNull { it.clientId == clientId } ?: return Passed.Sent
        if (left.state != SendState.FAILED) return Passed.Queued
        outbox.drop(clientId)
        return Passed.Failed(Failure(left.error ?: "unknown"))
    }
}

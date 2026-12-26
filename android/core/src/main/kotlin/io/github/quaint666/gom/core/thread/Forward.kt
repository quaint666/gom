package io.github.quaint666.gom.core.thread

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.Failure
import java.util.UUID
import org.json.JSONException
import org.json.JSONObject

/** How many conversations one message may be passed on to at once, as the pages have it (`chat/forward.tsx`, MSG-49). */
const val FORWARD_MOST = 5

/** What is being passed on: a message's words, pictures and files, or its sticker. */
data class Passing(val body: String, val attachments: List<Attached>, val sticker: String?)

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
    private val newId: () -> String = { UUID.randomUUID().toString() }) {

    /** To one conversation, and then [note] after it, unless what it is about was refused. */
    fun send(what: Passing, target: String, note: String): Passed {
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

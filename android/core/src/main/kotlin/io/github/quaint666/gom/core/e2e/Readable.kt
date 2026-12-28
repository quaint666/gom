package io.github.quaint666.gom.core.e2e

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.Kept
import io.github.quaint666.gom.core.chats.Conversation
import org.json.JSONException
import org.json.JSONObject

/** Whether readable words may go into a chat. [UNKNOWN]: it cannot be told yet, and nothing is sent until it can. */
enum class Readable { YES, NO, UNKNOWN }

/** A key number no chat has reached: asking for the steps after it brings none. */
private const val NO_STEPS = Int.MAX_VALUE

/**
 * Whether the first thing sent to [chat] makes a group's keys, so that it goes sealed though the group still takes readable
 * words: only from a phone that holds this person's keys, with encryption on (E2E-107).
 */
fun beginsKeys(chat: Conversation?, encryption: Boolean, holds: () -> Boolean): Boolean =
    chat != null && chat.group && !chat.announcements && encryption && holds()

/** As judged, but sealed where the send itself [makes] the keys. */
fun Readable.orSealedBy(makes: () -> Boolean): Readable = if (this == Readable.YES && makes()) Readable.NO else this

/**
 * Says before anything readable leaves the phone whether its chat takes it (E2E-38): the server's refusal would come only after
 * the words had reached it. With encryption on, a one-to-one chat takes none, and a group none once it has keys. A chat seen to be
 * encrypted is remembered in [kept] and stays so, whatever the server says later. [encryption] is null while the server's facts
 * have never been read; [chat] is the list's row; [ask] is a GET on Gom. Blocks: never on the main thread.
 */
class ReadableWords(private val kept: Kept, private val encryption: () -> Boolean?, private val chat: (String) -> Conversation?,
    private val ask: (String) -> Answer) {

    /** [id] has been seen to hold an encrypted message, or the server refused readable words there. */
    fun sealed(id: String) = kept.keepSealed(home(id))

    /** A thread takes what its group takes. */
    private fun home(id: String) = chat(id)?.home ?: id

    fun judge(id: String): Readable {
        if (kept.isSealed(id)) return Readable.NO
        val row = chat(id) ?: return Readable.UNKNOWN
        if (kept.isSealed(row.home)) return Readable.NO
        if (row.announcements) return Readable.YES
        if (row.lastMessage?.sealed == true) {
            sealed(id)
            return Readable.NO
        }
        return when (encryption()) {
            null -> Readable.UNKNOWN
            false -> Readable.YES
            true -> if (row.group) group(row.home) else Readable.NO
        }
    }

    /** Why readable words may not be sent to [id] now; null when they may. */
    fun refusal(id: String): Failure? = when (judge(id)) {
        Readable.YES -> null
        Readable.NO -> Failure("chat_encrypted")
        Readable.UNKNOWN -> Failure("network")
    }

    private fun group(id: String): Readable {
        val answer = ask("/api/keys/chats/${id.filter { it.isLetterOrDigit() || it == '-' }}?after=$NO_STEPS")
        val number = if (answer.ok) try { JSONObject(answer.body).opt("number") as? Number } catch (_: JSONException) { null } else null
        return when {
            number == null -> Readable.UNKNOWN
            number.toLong() > 0 -> {
                sealed(id)
                Readable.NO
            }
            else -> Readable.YES
        }
    }
}

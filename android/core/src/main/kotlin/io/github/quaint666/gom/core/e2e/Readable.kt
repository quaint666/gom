package io.github.quaint666.gom.core.e2e

import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.Kept
import io.github.quaint666.gom.core.chats.Conversation

/** Whether readable words may go into a chat. [UNKNOWN]: it cannot be told yet, and nothing is sent until it can. */
enum class Readable { YES, NO, UNKNOWN }

/**
 * Says before anything readable leaves the phone whether its chat takes it (E2E-38): the server's refusal would come only after
 * the words had reached it. With encryption on, a one-to-one chat and a group take none, keys or not. A chat seen to be
 * encrypted is remembered in [kept] and stays so, whatever the server says later. [encryption] is null while the server's facts
 * have never been read; [chat] is the list's row.
 */
class ReadableWords(private val kept: Kept, private val encryption: () -> Boolean?, private val chat: (String) -> Conversation?) {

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
            true -> Readable.NO
        }
    }

    /** Why readable words may not be sent to [id] now; null when they may. */
    fun refusal(id: String): Failure? = when (judge(id)) {
        Readable.YES -> null
        Readable.NO -> Failure("chat_encrypted")
        Readable.UNKNOWN -> Failure("network")
    }
}

package io.github.quaint666.gom.core.share

import io.github.quaint666.gom.SharedFile
import io.github.quaint666.gom.Shares
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.e2e.Readable
import io.github.quaint666.gom.core.e2e.ReadableWords

/** Whether [me], the owner or not, may write in [chat] at all: the announcements are the owner's, a deleted account takes nothing. */
private fun writable(chat: Conversation, owner: Boolean): Boolean = when {
    chat.announcements -> owner
    chat.kind == "direct" -> chat.peerId != null
    else -> true
}

/**
 * The conversations a share can go into, newest first, hidden ones left out (PLT-51). Where this phone cannot seal ([seals] is
 * false: it does not hold the person's keys), one known to take nothing readable is left out too (E2E-38); a group whose keys only
 * the server can tell of is asked about once it is chosen. Blocks: never on the main thread.
 */
fun shareTargets(chats: List<Conversation>, owner: Boolean, knownSealed: (String) -> Boolean, readable: ReadableWords,
    seals: Boolean = false): List<Conversation> =
    newestFirst(chats.filter { chat ->
        !chat.hidden && writable(chat, owner) && (seals ||
            if (chat.group) !knownSealed(chat.id) && chat.lastMessage?.sealed != true else readable.judge(chat.id) != Readable.NO)
    })

/** Whether some chat is off the list only because this phone holds no keys to seal for it, which is then said. Blocks. */
fun someNeedKeys(chats: List<Conversation>, owner: Boolean, knownSealed: (String) -> Boolean, readable: ReadableWords,
    seals: Boolean): Boolean =
    !seals && shareTargets(chats, owner, knownSealed, readable, true).size > shareTargets(chats, owner, knownSealed, readable).size

internal fun newestFirst(chats: List<Conversation>): List<Conversation> = chats.sortedByDescending { it.lastMessage?.createdAt ?: 0L }

/** What became of putting the share into a chat. */
sealed interface HandOver {
    /** Its files are in the chat's tray; [words] are for the message field. */
    data class Done(val words: String) : HandOver
    /** Nothing has left the share: it goes on waiting. */
    data class Refused(val failure: Failure) : HandOver
    /** There is no share any more. */
    data object Gone : HandOver
}

/**
 * Puts the waiting share into [chat]: each file to [add], the words to the caller. A tray sends a file up as soon as it has it,
 * sealed where the chat takes nothing readable, so nothing is added while that is not known, or where it must be sealed and this
 * phone cannot ([seals], E2E-38). Blocks: never on the main thread.
 */
fun handOver(shares: Shares, chat: String, readable: ReadableWords, seals: Boolean = false, add: (SharedFile) -> Unit): HandOver {
    val held = shares.held() ?: return HandOver.Gone
    readable.refusal(chat)?.takeUnless { seals && readable.judge(chat) == Readable.NO }?.let { return HandOver.Refused(it) }
    held.files.forEach(add)
    shares.taken(held)
    return HandOver.Done(held.text)
}

/** The message field with [shared] after what it held, at most [most] long (0 sets no limit), never half a character. */
fun joined(before: String, shared: String, most: Int): String {
    if (shared.isBlank()) return before
    val all = if (before.isBlank()) shared else "$before\n$shared"
    if (most <= 0 || all.length <= most) return all
    return all.substring(0, if (all[most - 1].isHighSurrogate()) most - 1 else most)
}

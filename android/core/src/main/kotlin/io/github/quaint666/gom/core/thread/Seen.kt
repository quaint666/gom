package io.github.quaint666.gom.core.thread

/** The newest message and who has read it, when it is one to say "seen" under. */
data class Seen(val message: ThreadMessage, val readers: List<String>)

/**
 * "Seen" stands under the newest message only, and only when that message is [me]'s: not taken back, nothing of theirs still on
 * its way after it, their own reading shared and someone's up to it (MSG-37).
 */
fun seen(messages: List<ThreadMessage>, pending: List<ThreadMessage>, reads: Reads, me: String): Seen? {
    val last = messages.lastOrNull { it.notice == null } ?: return null
    if (last.senderId != me || last.deleted) return null
    val confirmed = messages.mapTo(HashSet()) { it.key }
    if (pending.any { it.key !in confirmed }) return null
    val readers = reads.seenBy(last.seq).filter { it != me }
    return if (readers.isEmpty()) null else Seen(last, readers)
}

package io.github.quaint666.gom.core.screens

import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.thread.ChatThread
import io.github.quaint666.gom.core.thread.ThreadMessage

/** How many chats are made ready at a time, and how many messages of each. */
private const val CHATS_AHEAD = 10
private const val MESSAGES_AHEAD = 50

/**
 * Opens ahead, newest first, what [chats] hold that is new: the unread ones are fetched, and the rest read from the phone. What
 * is opened is kept (MSG-66), so a chat is ready when it is pressed. [done] holds each chat's last number already seen to.
 * Blocks.
 */
internal fun openAhead(gom: Gom, me: String, chats: List<Conversation>, done: MutableMap<String, Long>,
    /** Where what does not open of a chat is noted. */
    shut: (String) -> MutableSet<Locked>) {
    val e2e = gom.e2e?.takeIf { it.holds(me) } ?: return
    val next = chats.filter { !it.announcements && !it.hidden && done[it.id] != it.lastSeq }
        .sortedByDescending { it.unread > 0 }.take(CHATS_AHEAD)
    for (chat in next) {
        done[chat.id] = chat.lastSeq
        if (chat.unread > 0) ChatThread(chat.id, gom.chats) { gom.http.get(it) }.apply { restore() }.load(chat.lastSeq)
        val from = gom.chats.startOf(chat.id, MESSAGES_AHEAD, Long.MAX_VALUE) ?: continue
        for (message in gom.chats.messages(chat.id, from).mapNotNull(ThreadMessage::of).asReversed()) {
            val sealed = message.envelope ?: continue
            if (e2e.open(me, chat.id, message.senderId, message.clientId, sealed, chat.group) == null) {
                shut(chat.id).let { synchronized(it) { it.add(Locked(message.senderId, message.clientId, sealed)) } }
            }
        }
    }
}

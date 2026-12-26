package io.github.quaint666.gom.core.screens

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.e2e.Content
import io.github.quaint666.gom.core.e2e.E2e
import io.github.quaint666.gom.core.e2e.Envelope64
import io.github.quaint666.gom.core.e2e.Opened
import io.github.quaint666.gom.core.thread.Quote
import io.github.quaint666.gom.core.thread.ThreadMessage

/** An encrypted message by everything its signature covers. */
data class Locked(val sender: String, val clientId: String, val envelope: Envelope64)

private fun ThreadMessage.locked(): Locked? = envelope?.takeUnless { deleted }?.let { Locked(senderId, clientId, it) }

private fun Quote.locked(): Locked? {
    val sender = senderId
    val id = clientId
    val sealed = envelope
    return if (sender == null || id == null || sealed == null) null else Locked(sender, id, sealed)
}

/** [chars] of [text], never half a character. */
private fun cut(text: String, chars: Int): String =
    if (chars <= 0 || text.length <= chars) text else text.substring(0, if (text[chars - 1].isHighSurrogate()) chars - 1 else chars)

/** What a message reads as once opened. Its files are not opened by this app yet, so none is drawn (E2E-98). */
internal fun ThreadMessage.reading(said: Opened?, cannotOpen: Boolean = said == null): ThreadMessage {
    if (cannotOpen) return copy(sealed = true, body = "", sticker = null, attachments = emptyList())
    val content = said?.content ?: return this
    return copy(sealed = false, unchecked = said.unchecked, attachments = emptyList(),
        body = (content as? Content.Words)?.text.orEmpty(), sticker = (content as? Content.Sticker)?.sticker)
}

/**
 * The words of one conversation's encrypted messages, in memory only (MSG-66). [draw] reads what is known; [open], off the main
 * thread, finds out the rest. A message not yet looked at is left out rather than shown as one that cannot be opened.
 */
class OpenedWords(private val e2e: E2e?, private val me: String, private val chat: String) {
    /** What has been looked at: null for one that did not open. */
    private var looked by mutableStateOf(emptyMap<Locked, Opened?>())
    /** A whole conversation has been looked at once: until then nothing of it is drawn, so that it appears in one piece. */
    private var settled by mutableStateOf(false)
    /** Goes up when what did not open is to be tried again: [open] is then called once more. */
    var tries by mutableIntStateOf(0)
        private set

    private fun known(locked: Locked): Opened? =
        e2e?.peek(me, chat, locked.sender, locked.clientId, locked.envelope) ?: looked[locked]

    /** [cannot] is what a quote says when its message does not open; [chars], how much of one it carries. */
    fun draw(messages: List<ThreadMessage>?, cannot: String, chars: Int): List<ThreadMessage>? {
        if (messages == null) return null
        var waiting = false
        val drawn = messages.mapNotNull { message ->
            val locked = message.locked()
            val said = locked?.let(::known)
            if (locked != null && said == null && locked !in looked) {
                waiting = true
                return@mapNotNull null
            }
            val read = if (locked == null) message else message.reading(said)
            val quote = read.reply
            val quoted = quote?.locked()
            if (quote == null || quoted == null) read else read.copy(reply = when (val content = known(quoted)?.content) {
                is Content.Words -> quote.copy(snippet = cut(content.text, chars))
                is Content.Sticker -> quote.copy(snippet = "", sticker = true)
                null -> quote.copy(snippet = cannot)
            })
        }
        return drawn.takeUnless { waiting && !settled }
    }

    /** Opens what [messages] hold and quote, the newest first; [group]: the chat is one. Blocks. */
    fun open(messages: List<ThreadMessage>, group: Boolean) {
        for (message in messages.asReversed()) {
            for (locked in listOfNotNull(message.locked(), message.reply?.locked())) {
                if (known(locked) != null || locked in looked) continue
                val said = e2e?.open(me, chat, locked.sender, locked.clientId, locked.envelope, group)
                synchronized(this) { looked = looked + (locked to said) }
            }
        }
        settled = true
    }

    /** What did not open is tried again, as after a new connection. */
    @Synchronized
    fun again() {
        looked = looked.filterValues { it != null }
        tries++
    }
}

/** The chat list's last lines as they read, for those of [chats] that are encrypted. Blocks. */
internal fun previews(e2e: E2e?, me: String, chats: List<Conversation>,
    /** Those that did not open, not to be asked about at every change of the list. */
    unopened: MutableSet<Envelope64>): Map<String, Pair<Envelope64, Opened>> =
    if (e2e == null) emptyMap() else chats.mapNotNull { chat ->
        val last = chat.lastMessage ?: return@mapNotNull null
        val sealed = last.envelope ?: return@mapNotNull null
        val sender = last.senderId
        val id = last.clientId
        if ((chat.kind != "direct" && !chat.group) || last.deleted || last.withheld || sender == null || id == null) return@mapNotNull null
        if (sealed in unopened) return@mapNotNull null
        val opened = e2e.open(me, chat.id, sender, id, sealed, chat.group)
        if (opened == null) unopened.add(sealed)
        opened?.let { chat.id to (sealed to it) }
    }.toMap()

/** [chat]'s row with its last line read; [chars] is how much of it a line carries. */
internal fun Conversation.reading(read: Pair<Envelope64, Opened>?, chars: Int): Conversation {
    val last = lastMessage ?: return this
    // A line opened before the chat's newest message is not this one's.
    if (read == null || read.first != last.envelope) return this
    val content = read.second.content
    return copy(lastMessage = last.copy(sealed = false, sticker = content is Content.Sticker,
        body = (content as? Content.Words)?.let { cut(it.text, chars) }.orEmpty()))
}

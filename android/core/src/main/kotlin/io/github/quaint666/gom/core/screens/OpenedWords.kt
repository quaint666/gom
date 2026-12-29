package io.github.quaint666.gom.core.screens

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import io.github.quaint666.gom.core.AttachmentPictures
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.e2e.Content
import io.github.quaint666.gom.core.e2e.E2e
import io.github.quaint666.gom.core.e2e.Envelope64
import io.github.quaint666.gom.core.e2e.FileKind
import io.github.quaint666.gom.core.e2e.Opened
import io.github.quaint666.gom.core.thread.Attached
import io.github.quaint666.gom.core.thread.namedIn
import io.github.quaint666.gom.core.thread.Quote
import io.github.quaint666.gom.core.thread.Reaction
import io.github.quaint666.gom.core.thread.SealedBy
import io.github.quaint666.gom.core.thread.ThreadMessage

private val SOUND = Regex("""\.(mp3|m4a|aac|ogg|oga|opus|flac|wav)$""", RegexOption.IGNORE_CASE)

/** An encrypted message by everything its signature covers. */
data class Locked(val sender: String, val clientId: String, val envelope: Envelope64)

private fun ThreadMessage.locked(): Locked? = envelope?.takeUnless { deleted }?.let { Locked(senderId, clientId, it) }

private fun Quote.locked(): Locked? {
    val sender = senderId
    val id = clientId
    val sealed = envelope
    return if (sender == null || id == null || sealed == null) null else Locked(sender, id, sealed)
}

/**
 * The server's row for a sealed file, described from inside the message: it names no kind, name or shape itself. One the list
 * does not describe cannot be opened (E2E-98).
 */
private fun Attached.described(said: Opened): Attached {
    if (removed) return this
    val ref = said.files?.firstOrNull { it.id == id && it.kind.word == kind } ?: return copy(shut = true)
    return copy(name = ref.name, width = ref.w, height = ref.h, size = ref.part.n.toLong(), sealed = ref,
        durationMs = ref.ms?.toLong(),
        // Drawn as a sound by its name, before it is opened; its bytes decide what it is when it is played (E2E-5).
        audio = ref.kind == FileKind.File && SOUND.containsMatchIn(ref.name), shut = false, animated = ref.anim)
}

/** The opened reactions put with the readable ones, one for each person. */
private fun ThreadMessage.withFelt(opened: Map<Pair<String, SealedBy>, String?>): ThreadMessage {
    if (sealedReactions.isEmpty() || deleted) return this
    val all = LinkedHashMap(reactions.associate { it.emoji to it.users })
    for (by in sealedReactions) {
        val emoji = opened[id to by] ?: continue
        if (all.values.any { users -> users.any { it.first == by.userId } }) continue
        all[emoji] = all[emoji].orEmpty() + (by.userId to by.name)
    }
    return copy(reactions = all.map { Reaction(it.key, it.value) })
}

/**
 * The mentions travel beside the sealed words, where the server cannot check them against what was written: one of you, or of
 * everyone, stands only if the opened words hold it (MSG-23; the web's `named.ts`).
 */
internal fun ThreadMessage.heldMentions(me: String, myName: () -> String?): ThreadMessage {
    if (!mentionsAll && me !in mentions) return this
    val words = body.takeUnless { sealed || sticker != null }.orEmpty()
    fun written(name: String?) = !name.isNullOrEmpty() && namedIn(words, mapOf("@$name" to null)).isNotEmpty()
    return copy(mentionsAll = mentionsAll && written("all"),
        mentions = if (me in mentions && !written(myName())) mentions - me else mentions)
}

/** [chars] of [text], never half a character. */
private fun cut(text: String, chars: Int): String =
    if (chars <= 0 || text.length <= chars) text else text.substring(0, if (text[chars - 1].isHighSurrogate()) chars - 1 else chars)

/** What a message reads as once opened, its files described by what is sealed inside it. */
internal fun ThreadMessage.reading(said: Opened?, cannotOpen: Boolean = said == null): ThreadMessage {
    if (cannotOpen) return copy(sealed = true, body = "", sticker = null, attachments = emptyList())
    val content = said?.content ?: return this
    return copy(sealed = false, unchecked = said.unchecked, attachments = attachments.map { it.described(said) },
        body = (content as? Content.Words)?.text.orEmpty(), sticker = (content as? Content.Sticker)?.sticker)
}

/**
 * The words of one conversation's encrypted messages, in memory only (MSG-66). [draw] reads what is known; [open], off the main
 * thread, finds out the rest. A message not yet looked at is left out rather than shown as one that cannot be opened.
 */
class OpenedWords(private val e2e: E2e?, private val me: String, private val chat: String,
    /** Where the keys of the files drawn are held, to fetch them by. */
    private val pictures: AttachmentPictures? = null,
    /** This person's name as a mention writes it; asked only of a message that says it mentions them. */
    private val myName: () -> String? = { null },
    /** The six the server takes: nothing else is shown (E2E-78). */
    private val reactions: () -> List<String> = { emptyList() },
    /** What of this chat did not open before: drawn at once as that, and tried again (UX-22). Kept for as long as the app runs. */
    private val shut: MutableSet<Locked> = mutableSetOf()) {
    /** What has been looked at: null for one that did not open. */
    private var looked by mutableStateOf<Map<Locked, Opened?>>(synchronized(shut) { shut.associateWith { null } })
    /** Those of them to be tried again; they stay drawn until then. */
    private var stale: Set<Locked> = looked.keys
    /** Likewise for reactions, by their message. */
    private var felt by mutableStateOf(emptyMap<Pair<String, SealedBy>, String?>())
    /** A whole conversation has been looked at once: until then nothing of it is drawn, so that it appears in one piece. */
    private var settled by mutableStateOf(false)
    /** Goes up when what did not open is to be tried again: [open] is then called once more. */
    var tries by mutableIntStateOf(0)
        private set

    private fun known(locked: Locked): Opened? =
        e2e?.peek(me, chat, locked.sender, locked.clientId, locked.envelope) ?: looked[locked]

    /** Whether some message is still to open: until none is, the place a chat opens at is not final. */
    var waiting = false
        private set

    /** What was kept of [messages] from before, read at once, so that a chat opens with it (MSG-65, 66). Reads the disk. */
    fun restore(messages: List<ThreadMessage>?) {
        val found = messages.orEmpty().flatMap { listOfNotNull(it.locked(), it.reply?.locked()) }.mapNotNull { locked ->
            if (looked[locked] != null) return@mapNotNull null
            e2e?.stored(me, chat, locked.sender, locked.clientId, locked.envelope)?.let { locked to it }
        }
        if (found.isNotEmpty()) looked = looked + found
        // And the reactions to them, so that they are not put in under messages already drawn.
        val kept = messages.orEmpty().filterNot { it.deleted }.flatMap { message ->
            message.sealedReactions.mapNotNull { by ->
                if ((message.id to by) in felt) return@mapNotNull null
                e2e?.storedReaction(me, chat, message.id, by.userId, by.keyNumber, by.device, by.sealed, by.signature)
                    ?.let { (message.id to by) to it }
            }
        }
        if (kept.isNotEmpty()) felt = felt + kept
    }

    /** [cannot] is what a quote says when its message does not open; [chars], how much of one it carries. */
    fun draw(messages: List<ThreadMessage>?, cannot: String, chars: Int): List<ThreadMessage>? {
        if (messages == null) return null
        var unopened = false
        var words = false
        val drawn = messages.mapNotNull { message ->
            val locked = message.locked()
            // Until new words are opened, those it had before stand, so that an edit does not take the row away.
            val said = locked?.let { known(it) ?: if (it in looked) null else earlier(it) }
            if (locked != null && said == null && locked !in looked) {
                unopened = true
                return@mapNotNull null
            }
            if (said != null) words = true
            val read = (if (locked == null) message else message.reading(said).heldMentions(me, myName)).withFelt(felt)
            pictures?.let { read.attachments.forEach(it::hold) }
            val quote = read.reply
            val quoted = quote?.locked()
            if (quote == null || quoted == null) read else read.copy(reply = when (val content = known(quoted)?.content) {
                is Content.Words -> quote.copy(snippet = cut(content.text, chars))
                is Content.Sticker -> quote.copy(snippet = "", sticker = true)
                // Not opened yet says nothing; only one that was tried and did not open says so.
                null -> quote.copy(snippet = if (quoted in looked) cannot else "")
            })
        }
        waiting = unopened
        // With words open, they show at once and the rest fills in; with none yet, the chat waits and appears in one piece (UX-22).
        return drawn.takeUnless { unopened && !settled && !words }
    }

    private fun earlier(locked: Locked): Opened? = looked.entries.firstOrNull {
        it.key.sender == locked.sender && it.key.clientId == locked.clientId && it.key.envelope.revision < locked.envelope.revision
    }?.value

    /** Opens what [messages] hold and quote, and the reactions to them, the newest first; [group]: the chat is one. Blocks. */
    fun open(messages: List<ThreadMessage>, group: Boolean) {
        for (message in messages.asReversed()) {
            for (locked in listOfNotNull(message.locked(), message.reply?.locked())) {
                // An edit already known is still opened once, which records its revision (E2E-41).
                if (locked !in stale && (locked in looked || (locked.envelope.revision == 0 && known(locked) != null))) continue
                val said = e2e?.open(me, chat, locked.sender, locked.clientId, locked.envelope, group)
                synchronized(this) {
                    looked = looked + (locked to said)
                    stale = stale - locked
                }
                synchronized(shut) { if (said == null) shut.add(locked) else shut.remove(locked) }
            }
        }
        settled = true
        for (message in messages.asReversed()) {
            for (by in message.sealedReactions) {
                if (message.deleted || (message.id to by) in felt) continue
                val emoji = e2e?.openReaction(me, chat, message.id, by.userId, by.keyNumber, by.device, by.sealed, by.signature,
                    reactions())
                synchronized(this) { felt = felt + ((message.id to by) to emoji) }
            }
        }
    }

    /** What did not open is tried again, as after a new connection. */
    @Synchronized
    fun again() {
        stale = looked.filterValues { it == null }.keys
        felt = felt.filterValues { it != null }
        tries++
    }
}

/** The chat list's last lines as they read, for those of [chats] that are encrypted. Blocks. */
internal fun previews(e2e: E2e?, me: String, chats: List<Conversation>,
    /** Those that did not open, not to be asked about at every change of the list. */
    unopened: MutableSet<Envelope64>): Map<String, Pair<Envelope64, Opened>> =
    lastLines(chats) { chat, sender, id, sealed ->
        if (sealed in unopened) null else e2e?.open(me, chat.id, sender, id, sealed, chat.group).also { if (it == null && e2e != null) unopened.add(sealed) }
    }

/** Those of them this phone already opened and kept, read without the server as the list is first drawn (UX-21). */
internal fun shelvedPreviews(e2e: E2e?, me: String, chats: List<Conversation>): Map<String, Pair<Envelope64, Opened>> =
    lastLines(chats) { chat, sender, id, sealed -> e2e?.stored(me, chat.id, sender, id, sealed) }

private fun lastLines(chats: List<Conversation>, open: (Conversation, String, String, Envelope64) -> Opened?): Map<String, Pair<Envelope64, Opened>> =
    chats.mapNotNull { chat ->
        val last = chat.lastMessage ?: return@mapNotNull null
        val sealed = last.envelope ?: return@mapNotNull null
        val sender = last.senderId
        val id = last.clientId
        if ((chat.kind != "direct" && !chat.group) || last.deleted || last.withheld || sender == null || id == null) return@mapNotNull null
        open(chat, sender, id, sealed)?.let { chat.id to (sealed to it) }
    }.toMap()

/** [chat]'s row with its last line read; [chars] is how much of it a line carries. */
internal fun Conversation.reading(read: Pair<Envelope64, Opened>?, chars: Int, tried: Boolean = true): Conversation {
    val last = lastMessage ?: return this
    // A line opened before the chat's newest message is not this one's. One still to be tried says nothing yet.
    if (read == null || read.first != last.envelope) return if (tried || !last.sealed) this else copy(lastMessage = last.copy(sealed = false, body = ""))
    val content = read.second.content
    return copy(lastMessage = last.copy(sealed = false, sticker = content is Content.Sticker,
        body = (content as? Content.Words)?.let { cut(it.text, chars) }.orEmpty()))
}

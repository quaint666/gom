package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.TextRange
import io.github.quaint666.gom.core.thread.Quote
import io.github.quaint666.gom.core.thread.ThreadMessage

/**
 * What is being written in one chat: the words, the message they answer, or the one of yours being changed, whose words took the
 * field's place for a while (`chat/composer.tsx`).
 */
@Stable
class Writing(text: String = "", reply: Quote? = null, editing: String? = null, private var stash: String = "") {
    val draft = TextFieldState(text)
    var reply by mutableStateOf(reply)
        private set
    var editing by mutableStateOf(editing)
        private set

    /** Who was chosen from the "@" list, or is named by the message being changed: ids, sent where still written (MSG-23). */
    var mentions: Set<String> = emptySet()
        private set

    fun named(id: String) {
        mentions = mentions + id
    }

    /** The next message answers [message]; [chars] is how much of it the quote carries. */
    fun answer(message: ThreadMessage, chars: Int) {
        cancelEdit()
        val body = message.body
        val cut = if (chars > 0 && body.length > chars) body.substring(0, if (body[chars - 1].isHighSurrogate()) chars - 1 else chars) else body
        reply = Quote(message.id, message.senderId, message.senderName, cut, message.sticker != null, message.attachments.firstOrNull()?.kind)
    }

    /** Puts [message]'s words in the field, to change them (MSG-11). */
    fun edit(message: ThreadMessage) {
        if (editing == null) stash = draft.text.toString()
        editing = message.id
        reply = null
        mentions = mentions + message.mentions
        draft.setTextAndPlaceCursorAtEnd(message.body)
    }

    private fun cancelEdit() {
        if (editing == null) return
        editing = null
        draft.setTextAndPlaceCursorAtEnd(stash)
    }

    /** Lets go of the change or the answer: a change's words go with it, an answer's stay. */
    fun cancel() {
        if (editing != null) cancelEdit() else reply = null
    }

    private var gone = false

    /** Nothing has been typed, chosen or sent here. */
    val untouched: Boolean
        get() = !gone && draft.text.isEmpty() && reply == null && editing == null && !draft.undoState.canUndo

    /** The words have gone, with what they answered. */
    fun sent() {
        gone = true
        draft.setTextAndPlaceCursorAtEnd("")
        reply = null
        mentions = emptySet()
    }

    /** Adds words that could not be sent from a notification after what is typed (E2E-53). */
    fun waited(words: String) {
        fun after(typed: String) = if (typed.isBlank()) words else "$typed\n$words"
        if (editing == null) draft.setTextAndPlaceCursorAtEnd(after(draft.text.toString())) else stash = after(stash)
    }

    /** Puts [emoji] where the cursor was, in place of what was selected (MED-24). */
    fun insert(emoji: String) = draft.edit {
        val at = selection.min
        replace(at, selection.max, emoji)
        selection = TextRange(at + emoji.length)
    }

    /** A sticker has gone as the answer: what was typed stays. */
    fun answered() {
        reply = null
    }

    /** [message] was taken back: there is nothing left to answer or change. */
    fun gone(message: String) {
        if (editing == message) cancelEdit()
        if (reply?.id == message) reply = null
    }

    private fun saved(chat: String): ArrayList<String?> = arrayListOf(chat, draft.text.toString(), editing, stash, reply?.id,
        reply?.senderId, reply?.senderName, reply?.snippet, reply?.attachment, reply?.sticker?.toString(), mentions.joinToString(","))

    companion object {
        /**
         * [SAVER] for the drafts every window shares, kept while the app is, also when Android ends it (MSG-67): what was saved
         * goes back where nothing has been typed or sent since.
         */
        fun keptIn(all: MutableMap<String, Writing>): Saver<MutableMap<String, Writing>, ArrayList<ArrayList<String?>>> = Saver(
            save = { with(SAVER) { save(all) } },
            restore = { saved ->
                all.also { SAVER.restore(saved)?.forEach { (chat, writing) -> if (it[chat]?.untouched != false) it[chat] = writing } }
            },
        )

        val SAVER: Saver<MutableMap<String, Writing>, ArrayList<ArrayList<String?>>> = Saver(
            save = { all -> ArrayList(all.map { (chat, writing) -> writing.saved(chat) }) },
            restore = { saved ->
                saved.associateTo(mutableMapOf()) { of ->
                    val reply = of[4]?.let { Quote(it, of[5], of[6], of[7], of[9].toBoolean(), of[8]) }
                    val writing = Writing(of[1].orEmpty(), reply, of[2], of[3].orEmpty())
                    of[10].orEmpty().split(',').filter(String::isNotEmpty).forEach(writing::named)
                    of[0].orEmpty() to writing
                }
            },
        )
    }
}

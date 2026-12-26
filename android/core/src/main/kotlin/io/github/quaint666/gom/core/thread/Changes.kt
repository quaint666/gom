package io.github.quaint666.gom.core.thread

import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.e2e.Content
import io.github.quaint666.gom.core.e2e.E2e
import io.github.quaint666.gom.core.e2e.Readable
import io.github.quaint666.gom.core.e2e.ReadableWords
import io.github.quaint666.gom.core.e2e.Sealing

/**
 * What changes a message after it is sent, its words and the reactions to it (`e2e/changes.ts`): sealed where the chat takes
 * nothing readable (E2E-41, E2E-78), a one-to-one chat's or a group's with keys. Each answers null when done, else why not.
 * Blocks: never on the main thread.
 */
class Changes(private val me: String, private val chat: String, private val group: Boolean, private val actions: MessageActions,
    private val words: ReadableWords, private val e2e: E2e?) {

    /** Null [emoji] takes yours back, which says nothing new. */
    fun react(message: String, emoji: String?): Failure? {
        if (emoji == null) return actions.react(message, null)
        if (words.judge(chat) != Readable.NO) return words.refusal(chat) ?: actions.react(message, emoji)
        return sealed({ it.sealReaction(me, chat, message, emoji, group) }) {
            actions.reactSealed(message, it.keyNumber, it.ciphertext, it.signature)
        }
    }

    /**
     * New words for your [message], as the server holds it. One sent sealed goes sealed, under the next revision, with the same
     * files sealed again beside them.
     */
    fun edit(message: ThreadMessage, body: String, mentions: List<String> = emptyList()): Failure? {
        val old = message.envelope ?: return words.refusal(chat) ?: actions.edit(message.id, body, mentions)
        val said = e2e?.open(me, chat, me, message.clientId, old, group)
        // A sticker has no words; a list of files that does not open could not be sealed again.
        if (said?.content !is Content.Words || (message.attachments.isNotEmpty() && said.files == null)) {
            return Failure("not_editable")
        }
        val revision = old.revision + 1
        return sealed({ it.seal(me, chat, message.clientId, Content.Words(body), old.replyTo, said.files.orEmpty(), revision, group) }) {
            actions.editSealed(message.id, it.keyNumber, it.ciphertext, it.signature, revision, mentions,
                namedIn(body, mapOf(MENTION_ALL to null)).isNotEmpty())
        }
    }

    private fun sealed(seal: (E2e) -> Sealing, send: (Sealing.Done) -> Failure?): Failure? {
        val phone = e2e ?: return Failure("chat_encrypted")
        return when (val out = seal(phone)) {
            is Sealing.Refused -> Failure(out.code)
            is Sealing.Done -> send(out)
        }
    }
}

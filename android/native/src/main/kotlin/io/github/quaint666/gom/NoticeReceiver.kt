package io.github.quaint666.gom

import android.content.Context
import io.github.quaint666.gom.core.e2e.ReadableWords
import io.github.quaint666.gom.core.e2e.Sealing
import io.github.quaint666.gom.core.live.Timers
import io.github.quaint666.gom.core.thread.Outbox
import io.github.quaint666.gom.core.thread.Posted
import io.github.quaint666.gom.core.wordsFor
import io.github.quaint666.gom.nativeapp.NativeApp
import io.github.quaint666.gom.notices.R

/** Nothing is tried again from here: what did not go waits for the app (NOT-24). */
private object NoRetry : Timers {
    override fun now() = 0L
    override fun later(ms: Long, task: () -> Unit) = AutoCloseable {}
}

/**
 * Reply from a notification, also on a locked phone (NOT-25): kept with the unsent messages first, so that one that cannot go out,
 * or a process Android ends, loses nothing (NOT-24, MSG-7).
 */
class NoticeReceiver : NoticeActions() {
    override fun reply(context: Context, conversation: String, seq: Long, words: String) {
        val gom = (context.applicationContext as NativeApp).gom
        gom.carryOver()
        // Right after an update nothing has said whose the phone's copies are: asked now, as what waits with no owner is dropped.
        if (gom.account.keptMe() == null) gom.account.state()
        // Signed out since the notification went up: nobody's reply to send.
        if (!gom.account.signedIn) {
            Notices.clear(context, conversation)
            return
        }
        val me = gom.account.keptMe()
        if (me == null) {
            val failed = context.getString(R.string.reply_failed)
            afterFailedReply(words, failed, { Notices.addOwnLine(context, conversation, it) }) { Notices.restore(context, conversation) }
            return
        }
        var lifetime: Long? = null
        // As in the app: nothing readable goes into an encrypted chat (E2E-38).
        val readable = ReadableWords(gom.kept, { gom.client.kept()?.let { it.limits["encryption"] == true } }, gom::keptRow,
            { gom.http.get(it) })
        val outbox = Outbox(me.id, "", gom.chats, NoRetry,
            { chat, body -> gom.http.send("POST", "/api/conversations/$chat/messages", body) },
            sent = { chat, message ->
                gom.chats.sent(chat, message)
                lifetime = Expiry.lifetime(message.toString())
            }, changed = {}, readable = readable::judge, begins = { gom.begins(me.id, gom.keptRow(it)) },
            // As in the app: a one-to-one chat's or a group's keys, never the announcements, and no chat of a kind not known.
            seal = { chat, clientId, content, replyTo, files ->
                val row = gom.keptRow(chat)?.takeUnless { it.announcements }
                val sealing = row?.let { gom.e2e?.seal(me.id, chat, clientId, content, replyTo, files, group = it.group) }
                if (row?.group == true && sealing is Sealing.Done) readable.sealed(chat)
                sealing ?: Sealing.Refused("chat_encrypted")
            })
        val note = when (outbox.postOnce(conversation, words)) {
            Posted.SENT -> {
                markRead(conversation, seq)
                if (!Notices.addOwnLine(context, conversation, words, lifetime)) Notices.clear(context, conversation)
                return
            }
            Posted.WAITS -> wordsFor(me.language, context.resources.configuration.locales[0]).app.replyWaits
            // Not sealed, so not sent: the words are in the chat's message field, and this says it did not go (E2E-53).
            Posted.IN_FIELD -> context.getString(R.string.reply_failed)
        }
        afterFailedReply(words, note, { Notices.addOwnLine(context, conversation, it) }) { Notices.restore(context, conversation) }
    }
}

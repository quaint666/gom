package io.github.quaint666.gom

import android.content.Context
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.e2e.ReadableWords
import io.github.quaint666.gom.core.e2e.Sealing
import io.github.quaint666.gom.core.live.Timers
import io.github.quaint666.gom.core.thread.Outbox
import io.github.quaint666.gom.core.thread.Posted
import io.github.quaint666.gom.core.wordsFor
import io.github.quaint666.gom.nativeapp.NativeApp
import io.github.quaint666.gom.notices.R
import org.json.JSONArray
import org.json.JSONException

/** Nothing is tried again from here: what did not go waits for the app (NOT-24). */
private object NoRetry : Timers {
    override fun now() = 0L
    override fun later(ms: Long, task: () -> Unit) = AutoCloseable {}
}

/** The chat's row as the list last kept it: what says whether it takes readable words. */
private fun keptRow(gom: Gom, chat: String): Conversation? {
    val list = gom.account.keptMe()?.let { gom.chats.keptList(it.id) } ?: return null
    val rows = try { JSONArray(list) } catch (_: JSONException) { return null }
    return (0 until rows.length()).firstNotNullOfOrNull { at -> rows.optJSONObject(at)?.let(Conversation::of)?.takeIf { it.id == chat } }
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
        val readable = ReadableWords(gom.kept, { gom.client.kept()?.let { it.limits["encryption"] == true } }, { keptRow(gom, it) },
            { gom.http.get(it) })
        val outbox = Outbox(me.id, "", gom.chats, NoRetry,
            { chat, body -> gom.http.send("POST", "/api/conversations/$chat/messages", body) },
            sent = { chat, message ->
                gom.chats.sent(chat, message)
                lifetime = Expiry.lifetime(message.toString())
            }, changed = {}, readable = readable::judge,
            // Only a one-to-one chat is sealed by this app, as in the app.
            seal = { chat, clientId, content, replyTo ->
                val sealing = if (keptRow(gom, chat)?.kind == "direct") gom.e2e?.seal(me.id, chat, clientId, content, replyTo) else null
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

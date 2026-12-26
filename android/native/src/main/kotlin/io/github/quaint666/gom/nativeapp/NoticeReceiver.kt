package io.github.quaint666.gom.nativeapp

import android.content.Context
import io.github.quaint666.gom.Expiry
import io.github.quaint666.gom.NoticeActions
import io.github.quaint666.gom.Notices
import io.github.quaint666.gom.afterFailedReply
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.e2e.ReadableWords
import io.github.quaint666.gom.core.live.Timers
import io.github.quaint666.gom.core.thread.Outbox
import io.github.quaint666.gom.core.wordsFor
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
        // Signed out since the notification went up: nobody's reply to send.
        if (!gom.account.signedIn) {
            Notices.clear(context, conversation)
            return
        }
        var lifetime: Long? = null
        // As in the app: nothing readable goes into an encrypted chat (E2E-38).
        val readable = ReadableWords(gom.kept, { gom.client.kept()?.let { it.limits["encryption"] == true } }, { keptRow(gom, it) },
            { gom.http.get(it) })
        val outbox = Outbox("", "", gom.chats, NoRetry,
            { chat, body -> gom.http.send("POST", "/api/conversations/$chat/messages", body) },
            sent = { chat, message ->
                gom.chats.sent(chat, message)
                lifetime = Expiry.lifetime(message.toString())
            }, changed = {}, readable = readable::judge)
        if (outbox.postOnce(conversation, words)) {
            markRead(conversation, seq)
            if (!Notices.addOwnLine(context, conversation, words, lifetime)) Notices.clear(context, conversation)
        } else {
            val note = wordsFor(gom.account.keptMe()?.language, context.resources.configuration.locales[0]).app.replyWaits
            afterFailedReply(words, note, { Notices.addOwnLine(context, conversation, it) }) { Notices.restore(context, conversation) }
        }
    }
}

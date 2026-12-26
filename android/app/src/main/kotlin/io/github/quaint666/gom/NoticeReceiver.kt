package io.github.quaint666.gom

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.widget.Toast
import io.github.quaint666.gom.notices.R
import java.util.UUID
import org.json.JSONObject

/**
 * The released app's [NoticeActions]. Reply sends the typed words as a message (one more try with the same client id: the server keeps
 * the first and answers a repeat with it), reads up to the shown message, and leaves the notification with the person's line added,
 * silent. A reply that fails says so in a toast and puts the notification back, so Reply can be tried again.
 */
class NoticeReceiver : NoticeActions() {
    override fun reply(context: Context, conversation: String, seq: Long, words: String) {
        val body = JSONObject().put("clientId", UUID.randomUUID().toString()).put("body", words).toString()
        // The same client id twice: if the first got through and only its answer was lost, the second is the same message.
        fun send() = Requests.post("/api/conversations/$conversation/messages", body).takeIf { it.ok }
        val sent = send() ?: send()
        if (sent == null) {
            Handler(Looper.getMainLooper()).post { Toast.makeText(context, R.string.reply_failed, Toast.LENGTH_LONG).show() }
            // The typed words stay, marked as not sent: there is no queue here to send them later.
            afterFailedReply(words, context.getString(R.string.reply_failed), { Notices.addOwnLine(context, conversation, it) }) { Notices.restore(context, conversation) }
            return
        }
        markRead(conversation, seq)
        if (!Notices.addOwnLine(context, conversation, words, Expiry.lifetime(sent.body))) Notices.clear(context, conversation)
    }
}

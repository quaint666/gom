package io.github.quaint666.gom

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.widget.Toast
import androidx.core.app.RemoteInput
import java.util.UUID
import java.util.concurrent.Executors
import org.json.JSONObject

/**
 * What a message notification's two buttons do, without opening the app, and the alarm that takes a disappearing message's line out. "Đánh dấu đã đọc" reads up to the newest message the notification
 * shows (its `seq`, never "everything": the server clamps to the newest, so a larger number would mark unseen messages read), then the
 * notification goes. Reply sends the typed words as a message (one more try with the same client id: the server keeps the first and answers a
 * repeat with it), reads up to the shown message, and leaves the notification with the person's line added, silent. A reply that fails says
 * so in a toast and puts the notification back, so Reply can be tried again.
 */
class NoticeReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val conversation = intent.getStringExtra(CONVERSATION)?.takeIf { Push.isId(it) } ?: return
        if (intent.action == EXPIRE) { Notices.expire(context.applicationContext, conversation); return }
        val seq = intent.getLongExtra(SEQ, -1).takeIf { it >= 0 } ?: return
        val app = context.applicationContext
        when (intent.action) {
            READ -> async { read(app, conversation, seq) }
            REPLY -> {
                val words = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(TEXT)?.toString()?.trim().orEmpty()
                if (words.isEmpty()) { Notices.restore(app, conversation); return }
                async { reply(app, conversation, seq, words) }
            }
        }
    }

    private fun async(work: () -> Unit) {
        val pending = goAsync()
        pool.execute { try { work() } finally { pending.finish() } }
    }

    private fun read(context: Context, conversation: String, seq: Long) {
        if (markRead(conversation, seq)) Notices.clear(context, conversation)
    }

    private fun reply(context: Context, conversation: String, seq: Long, words: String) {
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

    private fun markRead(conversation: String, seq: Long): Boolean = Requests.post("/api/conversations/$conversation/read", """{"seq":$seq}""").ok

    companion object {
        const val REPLY = "io.github.quaint666.gom.REPLY"
        const val READ = "io.github.quaint666.gom.MARK_READ"
        const val EXPIRE = "io.github.quaint666.gom.EXPIRE"
        const val CONVERSATION = "conversation"
        const val SEQ = "seq"
        /** The key of Reply's typed words. */
        const val TEXT = "reply"
        private val pool = Executors.newSingleThreadExecutor()
    }
}

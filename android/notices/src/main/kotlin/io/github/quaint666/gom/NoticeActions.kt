package io.github.quaint666.gom

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.RemoteInput
import java.util.concurrent.Executors

/**
 * What a message notification's two buttons do, without opening the app, and the alarm that takes a disappearing message's line out.
 * "Đánh dấu đã đọc" reads up to the newest message the notification shows (its `seq`, never "everything": the server clamps to the
 * newest, so a larger number would mark unseen messages read), then the notification goes. How a reply is sent is each app's own.
 */
abstract class NoticeActions : BroadcastReceiver() {
    /** Sends [words], typed into the notification of [conversation], which shows messages up to [seq]. Blocks. */
    protected abstract fun reply(context: Context, conversation: String, seq: Long, words: String)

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

    protected fun markRead(conversation: String, seq: Long): Boolean =
        Notices.host.post("/api/conversations/$conversation/read", """{"seq":$seq}""").ok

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

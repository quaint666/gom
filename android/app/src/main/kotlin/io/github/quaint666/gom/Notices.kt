package io.github.quaint666.gom

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.webkit.CookieManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import androidx.core.net.toUri
import io.github.quaint666.gom.calls.CallService
import java.net.HttpURLConnection
import java.net.URL

/**
 * The app's notifications, made as the page's service worker makes a browser's (`wwwroot/sw.js`): one per conversation, the words from
 * the server, and a tap that opens the conversation. A conversation's messages stack in one notification (a messaging style: who said
 * what, the person's own words as "Bạn"), with Reply and "Đánh dấu đã đọc" ([NoticeReceiver]); each new message sounds. The server is told
 * a message was delivered as soon as its notification is up, so the sender's tick does not wait for the page.
 */
object Notices {
    const val MESSAGES = "messages"
    const val OWNER = "owner"
    private const val ID = 1
    private const val MESSAGE_ID = "gom.m"
    /** The newest message number a notification shows (how far "mark as read" goes), in its extras. */
    private const val SEQ = "gom.seq"
    /** The message of each of the newest lines of a stacked notification (empty for the person's own reply). */
    private const val LINES = "gom.lines"
    /** A notification of a message taken back or a mention added later: it stays when the chat is only read elsewhere. */
    private const val KEPT = "gom.keep"
    private const val TIMEOUT_MS = 8_000
    /** How many messages one conversation's notification keeps. */
    private const val KEEP = 8

    /** The conversation the open page shows and the person is looking at (the page says so, [FromPage.Viewing]); its messages are not announced. */
    @Volatile var viewing: String? = null

    /** A message, an owner's notice, a friend request or word about the account: worded by the server, or the app's own plain line when it cannot be (a 404, no network). */
    fun show(context: Context, push: Push) {
        if (push is Push.Message && push.conversation == viewing) return   // on screen: the page has it already
        if (push is Push.Account) return account(context, push)
        val notice = words(push.noticePath) ?: when (push) {
            is Push.Message -> Notice("Gom", context.getString(R.string.new_message), "/c/${push.conversation}", push.conversation)
            is Push.Owner -> if (push.kind == "join") Notice("Gom", context.getString(R.string.new_notice), "/settings/requests", "join-requests")
                else Notice("Gom", context.getString(R.string.new_notice), "/settings/contact", "contact")
            is Push.Friend -> Notice("Gom", context.getString(R.string.new_notice), "/friends", "friends")
            is Push.Account, is Push.Recall, is Push.Read -> return
        }
        post(context, notice, if (push is Push.Owner || push is Push.Friend) OWNER else MESSAGES, (push as? Push.Message)?.message, silent = false, fresh = false,
            keep = (push as? Push.Message)?.keep == true)
        if (push is Push.Message && notice.seq != null) delivered(push.conversation, notice.seq)
    }

    /** Each on its own, so a later one never takes its place. A tap opens the chat list, where the card is. */
    private fun account(context: Context, push: Push.Account) {
        val said = push.noticePath.takeIf { it.isNotEmpty() }?.let { words(it) }?.body ?: context.getString(when (push.kind) {
            "sign_in" -> R.string.account_sign_in
            "password_changed" -> R.string.account_password_changed
            "password_reset" -> R.string.account_password_reset
            "two_step_on" -> R.string.account_two_step_on
            "two_step_off" -> R.string.account_two_step_off
            "encryption_device" -> R.string.account_encryption_device
            "keys_replaced" -> R.string.account_keys_replaced
            "recovery_key_changed" -> R.string.account_recovery_key_changed
            else -> R.string.account_reset_link
        })
        val body = timed(said, push.at, java.time.ZoneId.systemDefault(), context.resources.configuration.locales[0])
        post(context, Notice("Gom", body, "/", "account-${push.notice}"), OWNER, null, silent = false, fresh = true)
    }

    /** Tells the server the message reached this phone (the sender's tick), though the page is not open. */
    private fun delivered(conversation: String, seq: Long) { Requests.post("/api/conversations/$conversation/delivered", """{"seq":$seq}""") }

    /**
     * A message was taken back. Its line in the notification, if still shown, now says so, without a sound; the other lines of the
     * conversation stay as they are. Nothing is shown otherwise: this push is normal priority, so it need not show anything.
     */
    fun recall(context: Context, push: Push.Recall) {
        val shown = context.getSystemService(NotificationManager::class.java).activeNotifications
            .firstOrNull { it.tag == push.conversation && it.id == ID } ?: return
        val extras = shown.notification.extras
        val ids = extras.getStringArray(LINES)?.toList().orEmpty()
        val newest = extras.getString(MESSAGE_ID) == push.message
        if (!newest && push.message !in ids) return
        val notice = words(push.noticePath) ?: return
        val style = NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(shown.notification)
        val lines = style?.let { s -> notice.text?.let { said -> withReplaced(s.messages, ids, push.message) {
            NotificationCompat.MessagingStyle.Message(said, it.timestamp, it.person)
        } } }
        // Not a stack (no words at this level): the whole notification is the one message.
        if (style == null || lines == null) {
            if (newest) post(context, notice, MESSAGES, push.message, silent = true, fresh = true, keep = true)
            return
        }
        val redrawn = NotificationCompat.MessagingStyle(style.user)
        redrawn.conversationTitle = style.conversationTitle
        redrawn.isGroupConversation = style.isGroupConversation
        lines.forEach { redrawn.addMessage(it) }
        val builder = NotificationCompat.Builder(context, shown.notification).setStyle(redrawn).setSilent(true).setOnlyAlertOnce(true)
            .setContentText(lines.last().text)
        if (newest) builder.addExtras(android.os.Bundle().apply { putBoolean(KEPT, true) })
        notify(NotificationManagerCompat.from(context), push.conversation, builder.build())
    }

    /** Closes a conversation's notification: it was opened, or ([read]) only read, which leaves a kept one up. */
    fun clear(context: Context, conversation: String, read: Boolean = false) {
        if (read && active(context, conversation)?.notification?.extras?.getBoolean(KEPT) == true) return
        NotificationManagerCompat.from(context).cancel(conversation, ID)
    }

    /** Read on another device: the notification goes, unless it shows something newer or is one to keep. */
    fun read(context: Context, push: Push.Read) {
        val extras = active(context, push.conversation)?.notification?.extras ?: return
        if (extras.getLong(SEQ, Long.MAX_VALUE) <= push.seq) clear(context, push.conversation, read = true)
    }

    /** FCM dropped what it held for this phone: asks which chats have nothing unread and closes theirs. Blocks. */
    fun catchUp(context: Context) {
        val answer = Requests.get("/api/conversations")
        if (!answer.ok) return
        try {
            val chats = org.json.JSONArray(answer.body)
            for (i in 0 until chats.length()) {
                val chat = chats.getJSONObject(i)
                if (chat.getInt("unread") == 0) clear(context, chat.getString("id"), read = true)
            }
        } catch (_: org.json.JSONException) { /* not the list: nothing is closed */ }
    }

    /** A call nobody answered here (a `call-end` push said "missed" or "busy"): worded by the server, a tap opening the chat. */
    fun missedCall(context: Context, call: String) {
        val notice = words("/api/push/notice?call=$call") ?: return
        post(context, notice, CallService.MISSED_CALLS, null, silent = false, fresh = true)
    }

    private fun active(context: Context, tag: String) = NotificationManagerCompat.from(context).activeNotifications.firstOrNull { it.tag == tag && it.id == ID }

    private fun linesOf(context: Context, tag: String): List<String> =
        active(context, tag)?.notification?.extras?.getStringArray(LINES)?.toList().orEmpty()

    private fun person(name: String): Person = Person.Builder().setName(name).build()

    /** The conversation's stack: what it showed (the last few), and this message at the end; fresh starts over (a message taken back). */
    private fun messaging(context: Context, notice: Notice, fresh: Boolean): NotificationCompat.MessagingStyle {
        val style = NotificationCompat.MessagingStyle(person(context.getString(R.string.you)))
        if (notice.title != notice.sender) { style.conversationTitle = notice.title; style.isGroupConversation = true }
        if (!fresh) active(context, notice.tag)?.notification?.let { NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(it) }
            ?.messages?.takeLast(KEEP - 1)?.forEach { style.addMessage(it) }
        style.addMessage(notice.text.orEmpty(), System.currentTimeMillis(), person(notice.sender.orEmpty()))
        return style
    }

    /** Reply (the words go through [NoticeReceiver]) and "Đánh dấu đã đọc" (up to the newest message the notification shows). */
    private fun actions(context: Context, conversation: String, seq: Long, reply: Boolean): List<NotificationCompat.Action> {
        fun intent(action: String) = Intent(context, NoticeReceiver::class.java).setAction(action)
            .putExtra(NoticeReceiver.CONVERSATION, conversation).putExtra(NoticeReceiver.SEQ, seq)
        val answer = NotificationCompat.Action.Builder(R.drawable.ic_notification, context.getString(R.string.reply),
            PendingIntent.getBroadcast(context, conversation.hashCode(), intent(NoticeReceiver.REPLY), PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            .addRemoteInput(RemoteInput.Builder(NoticeReceiver.TEXT).setLabel(context.getString(R.string.reply)).build())
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY).setShowsUserInterface(false).setAllowGeneratedReplies(true).build()
        val read = NotificationCompat.Action.Builder(R.drawable.ic_notification, context.getString(R.string.mark_read),
            PendingIntent.getBroadcast(context, conversation.hashCode() + 1, intent(NoticeReceiver.READ), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ).setShowsUserInterface(false).build()
        return if (reply) listOf(answer, read) else listOf(read)
    }

    private fun post(context: Context, notice: Notice, channel: String, message: String?, silent: Boolean, fresh: Boolean, keep: Boolean = false) {
        val manager = NotificationManagerCompat.from(context)
        if (!manager.areNotificationsEnabled()) return
        val open = Intent(context, MainActivity::class.java)
            .setAction(Intent.ACTION_VIEW).setData(GomApp.origins.page(notice.url).toUri())
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val tap = PendingIntent.getActivity(context, notice.tag.hashCode(), open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val stacked = channel == MESSAGES && notice.sender != null && notice.text != null
        val builder = NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_notification)
            .setColor(context.getColor(R.color.gom))
            .setContentTitle(notice.title)
            .setContentText(notice.text ?: notice.body)
            .setStyle(if (stacked) messaging(context, notice, fresh) else NotificationCompat.BigTextStyle().bigText(notice.body))
            .setCategory(if (channel == MESSAGES) NotificationCompat.CATEGORY_MESSAGE else NotificationCompat.CATEGORY_SOCIAL)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(true)
            .setSilent(silent)
            .setContentIntent(tap)
        if (channel == MESSAGES && notice.seq != null && Push.isId(notice.tag)) actions(context, notice.tag, notice.seq, reply = !notice.noReply).forEach { builder.addAction(it) }
        builder.addExtras(android.os.Bundle().apply {
            if (message != null) putString(MESSAGE_ID, message)
            if (stacked) {
                val before = if (fresh) emptyList() else linesOf(context, notice.tag)
                val kept = if (fresh) 0 else active(context, notice.tag)?.notification
                    ?.let { NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(it) }?.messages?.takeLast(KEEP - 1)?.size ?: 0
                putStringArray(LINES, lineIds(before, kept, message.orEmpty()).toTypedArray())
            }
            if (notice.seq != null) putLong(SEQ, notice.seq)
            if (keep) putBoolean(KEPT, true)
        })
        notify(manager, notice.tag, builder.build())
    }

    /**
     * The person's own reply, added to the conversation's notification as a line of theirs, silent. Reply's progress goes away with it. False
     * when the notification is not there any more (the person swiped it).
     */
    fun addOwnLine(context: Context, conversation: String, text: String): Boolean {
        val shown = active(context, conversation) ?: return false
        val style = NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(shown.notification) ?: return false
        val none: Person? = null
        val ids = lineIds(linesOf(context, conversation), style.messages.size, "")
        style.addMessage(text, System.currentTimeMillis(), none)
        notify(NotificationManagerCompat.from(context), conversation,
            NotificationCompat.Builder(context, shown.notification).setStyle(style).setSilent(true).setOnlyAlertOnce(true)
                .addExtras(android.os.Bundle().apply { putStringArray(LINES, ids.toTypedArray()) }).build())
        return true
    }

    /** The notification as it was, quietly again: a reply that failed leaves Reply ready to try once more. */
    fun restore(context: Context, conversation: String) {
        val shown = active(context, conversation) ?: return
        notify(NotificationManagerCompat.from(context), conversation,
            NotificationCompat.Builder(context, shown.notification).setSilent(true).setOnlyAlertOnce(true).build())
    }

    @Suppress("MissingPermission")   // checked just before: areNotificationsEnabled covers POST_NOTIFICATIONS
    private fun notify(manager: NotificationManagerCompat, tag: String, notification: Notification) =
        try { manager.notify(tag, ID, notification) } catch (_: SecurityException) { /* the permission went in between */ }

    /** The words, asked for with the web view's cookies (the session, and any sign-in in front of the server). Blocks: not on the main thread. */
    fun words(path: String): Notice? {
        val origins = GomApp.origins
        if (!origins.configured) return null
        return try {
            val connection = URL(origins.origin + path).openConnection() as HttpURLConnection
            try {
                connection.connectTimeout = TIMEOUT_MS
                connection.readTimeout = TIMEOUT_MS
                connection.instanceFollowRedirects = false
                connection.setRequestProperty("Accept", "application/json")
                CookieManager.getInstance().getCookie(origins.origin)?.let { connection.setRequestProperty("Cookie", it) }
                if (connection.responseCode != 200) null
                else Notice.parse(connection.inputStream.bufferedReader().use { it.readText() })
            } finally { connection.disconnect() }
        } catch (_: java.io.IOException) { null }
    }
}

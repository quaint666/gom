package io.github.quaint666.gom

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import androidx.core.content.LocusIdCompat
import androidx.core.net.toUri
import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.notices.R

/** What the app around the notifications gives them: each app sets it in `Application.onCreate`, before any push or tap. */
interface NoticeHost {
    /** Gom asked with this app's sign-in. Blocks. */
    fun get(path: String): Answer

    fun post(path: String, json: String): Answer

    /** What a tap on a notification naming [path] (a path on Gom) starts. */
    fun open(context: Context, path: String): Intent

    /** The app's [NoticeActions]. */
    val receiver: Class<out NoticeActions>

    /** The colour of the notification's icon. */
    fun colour(context: Context): Int

    /** A message's [notice] with what this device alone can say of it: the native app opens an encrypted one (E2E-62). Blocks. */
    fun opened(push: Push.Message, notice: Notice): Notice = notice

    /** Whether Reply may be offered for this chat: the native app asks (NOT-25). Blocks. */
    fun mayReply(conversation: String): Boolean = true

    /** What lets the chat's notification be made a bubble, or null where it may not (NOT-27, 28). Blocks. */
    fun bubble(context: Context, conversation: String, notice: Notice): Bubble? = null
}

/**
 * The app's notifications, made as the page's service worker makes a browser's (`wwwroot/sw.js`): one per conversation, the words from
 * the server, and a tap that opens the conversation. A conversation's messages stack in one notification (a messaging style: who said
 * what, the person's own words as "Bạn"), with Reply and "Đánh dấu đã đọc" ([NoticeActions]); each new message sounds. The server is told
 * a message was delivered as soon as its notification is up, so the sender's tick does not wait for the page. A disappearing message's
 * line goes when its time runs out ([Expiry]): Android takes a whole notification down, an alarm has single lines taken out.
 */
object Notices {
    const val MESSAGES = "messages"
    const val OWNER = "owner"
    const val MISSED_CALLS = "missed_calls"
    private const val ID = 1
    private const val MESSAGE_ID = "gom.m"
    /** The newest message number a notification shows (how far "mark as read" goes), in its extras. */
    private const val SEQ = "gom.seq"
    /** The message of each of the newest lines of a stacked notification (empty for the person's own reply). */
    private const val LINES = "gom.lines"
    /** When each line runs out, in step with the style's lines (one alone for a notification that is no stack). */
    private const val UNTIL = "gom.until"
    /** A notification of a message taken back or a mention added later: it stays when the chat is only read elsewhere. */
    private const val KEPT = "gom.keep"
    /** A hushed bubble's notification: what it shows has been read. */
    private const val READ_HERE = "gom.read"
    /** How many messages one conversation's notification keeps. */
    private const val KEEP = 8

    lateinit var host: NoticeHost

    /** The kinds of notification the app always has, each its own channel so a person can tune them apart in Android's settings. */
    fun channels(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel(MESSAGES, context.getString(R.string.channel_messages), NotificationManager.IMPORTANCE_HIGH))
        manager.createNotificationChannel(
            NotificationChannel(OWNER, context.getString(R.string.channel_owner), NotificationManager.IMPORTANCE_DEFAULT))
    }

    /** The conversation on screen, which the person is looking at (the page or the native screen says so); its messages are not announced. */
    @Volatile var viewing: String? = null

    /** A message, an owner's notice, a friend request or word about the account: worded by the server, or the app's own plain line when it cannot be (a 404, no network). */
    fun show(context: Context, push: Push) {
        if (push is Push.Message && push.conversation == viewing) return   // on screen: the page has it already
        if (push is Push.Account) return account(context, push)
        val said = words(push.noticePath)
        val notice = if (said != null && push is Push.Message) host.opened(push, said) else said ?: when (push) {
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
    private fun delivered(conversation: String, seq: Long) { host.post("/api/conversations/$conversation/delivered", """{"seq":$seq}""") }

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
        val builder = NotificationCompat.Builder(context, shown.notification).setStyle(restyled(style, lines)).setSilent(true).setOnlyAlertOnce(true)
            .setContentText(lines.last().text)
        if (newest) builder.addExtras(android.os.Bundle().apply { putBoolean(KEPT, true) })
        runOut(context, push.conversation, builder, untilOf(shown.notification, lines.size))
        notify(NotificationManagerCompat.from(context), push.conversation, builder.build())
    }

    /** A line's time has come: it leaves the notification, silently; with no line left, the notification goes. */
    fun expire(context: Context, conversation: String) {
        val shown = active(context, conversation)?.notification ?: return
        val style = NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(shown)
        val until = untilOf(shown, style?.messages?.size ?: 1)
        val left = Expiry.shown(until, System.currentTimeMillis())
        // Nothing is left to say: the notification goes, and its bubble with it.
        if (left.isEmpty()) { cancel(context, conversation); return }
        if (style == null || left.size == until.size) return
        val lines = left.map { style.messages[it] }
        val all = Expiry.aligned(shown.extras.getStringArray(LINES)?.toList().orEmpty(), style.messages.size, "")
        val ids = left.map { all[it] }
        val kept = left.map { until[it] }
        val builder = NotificationCompat.Builder(context, shown).setStyle(restyled(style, lines)).setSilent(true).setOnlyAlertOnce(true)
            .setContentText(lines.last().text)
            .addExtras(android.os.Bundle().apply {
                putStringArray(LINES, ids.toTypedArray())
                // The newest line went: what is left is an ordinary notification of an older one.
                if (until.lastIndex !in left) { putString(MESSAGE_ID, ids.last()); putBoolean(KEPT, false) }
            })
        runOut(context, conversation, builder, kept)
        notify(NotificationManagerCompat.from(context), conversation, builder.build())
    }

    private fun restyled(style: NotificationCompat.MessagingStyle, lines: List<NotificationCompat.MessagingStyle.Message>) =
        NotificationCompat.MessagingStyle(style.user).also { redrawn ->
            redrawn.conversationTitle = style.conversationTitle
            redrawn.isGroupConversation = style.isGroupConversation
            lines.forEach { redrawn.addMessage(it) }
        }

    private fun untilOf(notification: Notification, lines: Int): List<Long> =
        Expiry.aligned(notification.extras.getLongArray(UNTIL)?.toList().orEmpty(), lines, Expiry.STAYS)

    /** Notes each line's time on the notification, has Android take it down after the last, and sets an alarm for an earlier one. */
    private fun runOut(context: Context, conversation: String, builder: NotificationCompat.Builder, until: List<Long>) {
        val now = System.currentTimeMillis()
        builder.addExtras(android.os.Bundle().apply { putLongArray(UNTIL, until.toLongArray()) })
        // Only a conversation's notification is ever posted again under the same tag.
        if (!Push.isId(conversation)) return
        builder.setTimeoutAfter(Expiry.timeout(until, now))
        val at = Expiry.redrawAt(until, now) ?: return
        val alarm = PendingIntent.getBroadcast(context, 0, Intent(context, host.receiver).setAction(NoticeActions.EXPIRE)
            .setData("gom-expire:$conversation".toUri()).putExtra(NoticeActions.CONVERSATION, conversation), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        // Not exact, which needs a permission of its own: a line may stay some minutes past its time on a sleeping phone.
        context.getSystemService(AlarmManager::class.java).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm)
    }

    /**
     * Closes a conversation's notification: it was opened, or ([read]) only read, which leaves a kept one up. A bubbled one is
     * hushed instead, so that the bubble stays (NOT-29).
     */
    fun clear(context: Context, conversation: String, read: Boolean = false) {
        val shown = active(context, conversation)?.notification
        if (read && shown?.extras?.getBoolean(KEPT) == true) return
        if (shown != null && closing(shown.flags and Notification.FLAG_BUBBLE != 0) == Close.HUSH) hush(context, conversation, shown)
        else cancel(context, conversation)
    }

    /** Takes down the notification of each of these chats that could be a bubble, and its bubble with it (NOT-28). */
    fun shut(context: Context, conversations: Set<String>) {
        if (conversations.isEmpty()) return
        NotificationManagerCompat.from(context).activeNotifications
            .filter { it.id == ID && it.tag in conversations && NotificationCompat.getBubbleMetadata(it.notification) != null }
            .forEach { cancel(context, it.tag!!) }
    }

    private fun cancel(context: Context, conversation: String) = NotificationManagerCompat.from(context).cancel(conversation, ID)

    /** Out of the shade and quiet, with its bubble left as it is. */
    private fun hush(context: Context, conversation: String, shown: Notification) {
        if (shown.extras.getBoolean(READ_HERE)) return
        val bubble = NotificationCompat.getBubbleMetadata(shown)
        val open = bubble?.intent
        val icon = bubble?.icon
        if (open == null || icon == null) { cancel(context, conversation); return }
        val builder = NotificationCompat.Builder(context, shown).setBubbleMetadata(bubbleOf(open, icon, hushed = true))
            .setSilent(true).setOnlyAlertOnce(true)
            .addExtras(android.os.Bundle().apply { putBoolean(READ_HERE, true) })
        val lines = NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(shown)?.messages?.size ?: 1
        runOut(context, conversation, builder, untilOf(shown, lines))
        notify(NotificationManagerCompat.from(context), conversation, builder.build())
    }

    /** Read on another device: the notification goes, unless it shows something newer or is one to keep. */
    fun read(context: Context, push: Push.Read) {
        val extras = active(context, push.conversation)?.notification?.extras ?: return
        if (extras.getLong(SEQ, Long.MAX_VALUE) <= push.seq) clear(context, push.conversation, read = true)
    }

    /** FCM dropped what it held for this phone: asks which chats have nothing unread and closes theirs. Blocks. */
    fun catchUp(context: Context) {
        val answer = host.get("/api/conversations")
        if (answer.ok) catchUp(context, answer.body)
    }

    /** The same from [list], the conversations as the server just answered them. */
    fun catchUp(context: Context, list: String) {
        try {
            val chats = org.json.JSONArray(list)
            for (i in 0 until chats.length()) {
                val chat = chats.getJSONObject(i)
                if (chat.getInt("unread") == 0) clear(context, chat.getString("id"), read = true)
            }
        } catch (_: org.json.JSONException) { /* not the list: nothing is closed */ }
    }

    /** A call nobody answered here (a `call-end` push said "missed" or "busy"): worded by the server, a tap opening the chat. */
    fun missedCall(context: Context, call: String) {
        val notice = words("/api/push/notice?call=$call") ?: return
        post(context, notice, MISSED_CALLS, null, silent = false, fresh = true)
    }

    private fun active(context: Context, tag: String) = NotificationManagerCompat.from(context).activeNotifications.firstOrNull { it.tag == tag && it.id == ID }

    private fun linesOf(context: Context, tag: String): List<String> =
        active(context, tag)?.notification?.extras?.getStringArray(LINES)?.toList().orEmpty()

    private fun person(name: String): Person = Person.Builder().setName(name).build()

    /** A conversation's stack of [lines], oldest first. */
    private fun messaging(context: Context, notice: Notice, lines: List<NotificationCompat.MessagingStyle.Message>): NotificationCompat.MessagingStyle {
        val style = NotificationCompat.MessagingStyle(person(context.getString(R.string.you)))
        if (notice.title != notice.sender) { style.conversationTitle = notice.title; style.isGroupConversation = true }
        lines.forEach { style.addMessage(it) }
        return style
    }

    /** Reply (the words go through [NoticeActions]) and "Đánh dấu đã đọc" (up to the newest message the notification shows). */
    private fun actions(context: Context, conversation: String, seq: Long, reply: Boolean): List<NotificationCompat.Action> {
        fun intent(action: String) = Intent(context, host.receiver).setAction(action)
            .putExtra(NoticeActions.CONVERSATION, conversation).putExtra(NoticeActions.SEQ, seq)
        val answer = NotificationCompat.Action.Builder(R.drawable.ic_notification, context.getString(R.string.reply),
            PendingIntent.getBroadcast(context, conversation.hashCode(), intent(NoticeActions.REPLY), PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            .addRemoteInput(RemoteInput.Builder(NoticeActions.TEXT).setLabel(context.getString(R.string.reply)).build())
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY).setShowsUserInterface(false).setAllowGeneratedReplies(true).build()
        val read = NotificationCompat.Action.Builder(R.drawable.ic_notification, context.getString(R.string.mark_read),
            PendingIntent.getBroadcast(context, conversation.hashCode() + 1, intent(NoticeActions.READ), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ).setShowsUserInterface(false).build()
        return if (reply) listOf(answer, read) else listOf(read)
    }

    private fun post(context: Context, notice: Notice, channel: String, message: String?, silent: Boolean, fresh: Boolean, keep: Boolean = false) {
        val manager = NotificationManagerCompat.from(context)
        if (!manager.areNotificationsEnabled()) return
        val open = host.open(context, notice.url)
        val tap = PendingIntent.getActivity(context, notice.tag.hashCode(), open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val stacked = channel == MESSAGES && notice.sender != null && notice.text != null
        val now = System.currentTimeMillis()
        val shown = active(context, notice.tag)?.notification
        val own = Expiry.deadline(notice.expiresIn, now)
        // A stack keeps what it showed (the last few, less what has run out) and takes this message at the end; [fresh] starts over,
        // as does one whose lines were read under a bubble.
        val seen = shown?.extras?.getBoolean(READ_HERE) == true
        val before = if (!stacked || fresh || shown == null) emptyList()
            else NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(shown)?.messages
                ?.takeLast(linesKept(seen, KEEP - 1)).orEmpty()
        var lines = emptyList<NotificationCompat.MessagingStyle.Message>()
        var ids = emptyList<String>()
        val until: List<Long>
        if (stacked) {
            val all = before + NotificationCompat.MessagingStyle.Message(notice.text.orEmpty(), now, person(notice.sender.orEmpty()))
            val allIds = lineIds(if (fresh) emptyList() else linesOf(context, notice.tag), before.size, message.orEmpty())
            val allUntil = (if (before.isEmpty() || shown == null) emptyList() else untilOf(shown, before.size)) + own
            val left = Expiry.shown(allUntil, now)
            lines = left.map { all[it] }
            ids = left.map { allIds[it] }
            until = left.map { allUntil[it] }
        } else {
            // One that stands for an earlier message too stays as long as the longer of the two.
            val earlier = if (fresh || shown == null) null else shown.extras.getLongArray(UNTIL)?.toList()?.reduceOrNull(Expiry::together) ?: Expiry.STAYS
            until = listOf(if (earlier == null) own else Expiry.together(earlier, own))
        }
        val builder = NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_notification)
            .setColor(host.colour(context))
            .setContentTitle(notice.title)
            .setContentText(notice.text ?: notice.body)
            .setStyle(if (stacked) messaging(context, notice, lines) else NotificationCompat.BigTextStyle().bigText(notice.body))
            .setCategory(if (channel == MESSAGES) NotificationCompat.CATEGORY_MESSAGE else NotificationCompat.CATEGORY_SOCIAL)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(true)
            .setSilent(silent || notice.quiet)
            .setContentIntent(tap)
        if (channel == MESSAGES && notice.seq != null && Push.isId(notice.tag)) actions(context, notice.tag, notice.seq, reply = !notice.noReply && host.mayReply(notice.tag)).forEach { builder.addAction(it) }
        builder.addExtras(android.os.Bundle().apply {
            if (message != null) putString(MESSAGE_ID, message)
            if (stacked) putStringArray(LINES, ids.toTypedArray())
            if (notice.seq != null) putLong(SEQ, notice.seq)
            if (keep) putBoolean(KEPT, true)
        })
        if (stacked) host.bubble(context, notice.tag, notice)?.let {
            builder.setShortcutId(it.shortcut).setLocusId(LocusIdCompat(it.shortcut))
                .setBubbleMetadata(bubbleOf(it.open, it.icon, hushed = false))
        }
        runOut(context, notice.tag, builder, until)
        notify(manager, notice.tag, builder.build())
    }

    /**
     * The person's own reply, added to the conversation's notification as a line of theirs, silent. Reply's progress goes away with it. False
     * when the notification is not there any more (the person swiped it). [secondsLeft]: how long a disappearing reply lives.
     */
    fun addOwnLine(context: Context, conversation: String, text: String, secondsLeft: Long? = null): Boolean {
        val shown = active(context, conversation) ?: return false
        val style = NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(shown.notification) ?: return false
        val none: Person? = null
        val ids = lineIds(linesOf(context, conversation), style.messages.size, "")
        val until = untilOf(shown.notification, style.messages.size) + Expiry.deadline(secondsLeft, System.currentTimeMillis())
        style.addMessage(text, System.currentTimeMillis(), none)
        val builder = NotificationCompat.Builder(context, shown.notification).setStyle(style).setSilent(true).setOnlyAlertOnce(true)
            .addExtras(android.os.Bundle().apply { putStringArray(LINES, ids.toTypedArray()) })
        runOut(context, conversation, builder, until)
        notify(NotificationManagerCompat.from(context), conversation, builder.build())
        return true
    }

    /** The notification as it was, quietly again: a reply that failed leaves Reply ready to try once more. */
    fun restore(context: Context, conversation: String) {
        val shown = active(context, conversation) ?: return
        val builder = NotificationCompat.Builder(context, shown.notification).setSilent(true).setOnlyAlertOnce(true)
        // Posted again, a time set before would start over: it is set from what is left.
        val lines = NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(shown.notification)?.messages?.size ?: 1
        runOut(context, conversation, builder, untilOf(shown.notification, lines))
        notify(NotificationManagerCompat.from(context), conversation, builder.build())
    }

    @Suppress("MissingPermission")   // checked just before: areNotificationsEnabled covers POST_NOTIFICATIONS
    private fun notify(manager: NotificationManagerCompat, tag: String, notification: Notification) =
        try { manager.notify(tag, ID, notification) } catch (_: SecurityException) { /* the permission went in between */ }

    /** The words, asked for with the app's sign-in (and any sign-in in front of the server). Blocks: not on the main thread. */
    fun words(path: String): Notice? {
        val answer = host.get(path)
        return if (answer.status == 200) Notice.parse(answer.body) else null
    }
}

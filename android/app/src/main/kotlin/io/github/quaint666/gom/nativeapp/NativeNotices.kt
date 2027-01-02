package io.github.quaint666.gom.nativeapp

import android.Manifest
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.edit
import androidx.core.graphics.drawable.IconCompat
import androidx.core.net.toUri
import io.github.quaint666.gom.Bubble
import io.github.quaint666.gom.Notice
import io.github.quaint666.gom.NoticeHost
import io.github.quaint666.gom.NoticeReceiver
import io.github.quaint666.gom.Notices
import io.github.quaint666.gom.Push
import io.github.quaint666.gom.Registration
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.notify.PhoneNotices
import io.github.quaint666.gom.core.notify.PushServer
import io.github.quaint666.gom.core.notify.mayReply as replyAllowed
import io.github.quaint666.gom.core.notify.pushServer
import io.github.quaint666.gom.core.notify.sealedNotice
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.share.ChatShortcut
import io.github.quaint666.gom.core.chats.find
import io.github.quaint666.gom.core.share.faceOf
import io.github.quaint666.gom.core.share.mayBubble
import io.github.quaint666.gom.core.wordsFor
import io.github.quaint666.gom.notices.R
import io.github.quaint666.gom.shared.Colours
import io.github.quaint666.gom.shared.Lists

/** The extra a tapped notification opens [MainActivity] with: the path on Gom it names. */
const val TAPPED = "tapped"

private const val PREFS = "gom.notices"
private const val LEVEL = "level"
private const val GOOGLE_SERVICES = "com.google.android.gms"

/** The native app's side of the notifications: what the shared ones ask of it, and what the screens ask of the phone. */
class NativeNotices(private val context: Context, private val gom: () -> Gom) : PhoneNotices, NoticeHost {
    /** The message and owner channels, made before anything can post to one; the calls make their own. */
    fun channels() = Notices.channels(context)

    override val available = listOf(BuildConfig.FIREBASE_PROJECT_ID, BuildConfig.FIREBASE_APP_ID, BuildConfig.FIREBASE_API_KEY,
        BuildConfig.FIREBASE_SENDER_ID).all { it.isNotEmpty() }

    override val service: Boolean
        get() = try {
            context.packageManager.getApplicationInfo(GOOGLE_SERVICES, 0).enabled
        } catch (_: PackageManager.NameNotFoundException) {
            false
        }

    override fun allowed(): Boolean = NotificationManagerCompat.from(context).areNotificationsEnabled()

    // Before Android 13 there is no question: notifications are on unless turned off in Android's settings.
    override fun canAsk(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !Registration.asked(context) &&
        context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED

    override fun asked() = Registration.markAsked(context)

    override fun channelOff(): Boolean = context.getSystemService(NotificationManager::class.java).notificationChannels
        .any { it.importance == NotificationManager.IMPORTANCE_NONE }

    override fun openSettings() = context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
        .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))

    override fun bubblesOff(): Boolean = !context.getSystemService(NotificationManager::class.java).areBubblesEnabled()

    override fun openBubbleSettings() = context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_BUBBLE_SETTINGS)
        .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))

    override fun id(): String? = Registration.fid(context)

    override fun register(done: (String?) -> Unit) = Registration.register(context, done)

    override fun unregister() = Registration.unregister(context)

    override fun level(level: String) = prefs().edit { putString(LEVEL, level) }

    override fun viewing(chat: String?) {
        Notices.viewing = chat
        if (chat != null) Notices.clear(context, chat)
    }

    override fun connected(list: String) = Notices.catchUp(context, list)

    override fun shut(chats: Set<String>) {
        Notices.shut(context, chats)
        forgetChats { it in chats }
    }

    /** Android keeps settings of its own for a chat that was made a bubble, under the chat's name: they go too (ACC-41). */
    private fun forgetChats(which: (String) -> Boolean) {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.notificationChannels.filter { it.conversationId?.let(which) == true }.forEach { manager.deleteNotificationChannel(it.id) }
    }

    override fun wipe() {
        NotificationManagerCompat.from(context).cancelAll()
        forgetChats { true }
        unregister()
        prefs().edit { clear() }
    }

    // Also the buttons of a notification posted before the update, which can be the first thing the app does.
    override fun get(path: String) = gom().also { it.carryOver() }.http.get(path)

    override fun post(path: String, json: String) = gom().also { it.carryOver() }.http.send("POST", path, json)

    override fun open(context: Context, path: String): Intent = Intent(context, MainActivity::class.java)
        .setAction(Intent.ACTION_VIEW).setData((gom().origin + path).toUri()).putExtra(TAPPED, path)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)

    override val receiver = NoticeReceiver::class.java

    // The chat as the phone last kept it says whether it may be one; Android wants a shortcut for it, and a window to open.
    override fun bubble(context: Context, conversation: String, notice: Notice): Bubble? {
        val phone = gom()
        val rows = phone.keptRows()
        if (!Push.isId(conversation) || !mayBubble(rows, conversation)) return null
        // A thread is found as its group's row, and so has its group's picture.
        val face = rows.find(conversation)?.let { faceOf(it, phone.kept, context) }
        val drawn = phone.shortcuts.ensure(ChatShortcut(conversation, notice.title, share = false, face = face))
        val window = Intent(context, BubbleActivity::class.java).setAction(Intent.ACTION_VIEW)
            .setData((phone.origin + "/c/$conversation").toUri())
        // Android adds to a bubble's intent, so it may not be immutable; it names its own activity.
        val open = PendingIntent.getActivity(context, 0, window, PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return Bubble(conversation, open,
            drawn?.let(IconCompat::createWithAdaptiveBitmap) ?: IconCompat.createWithResource(context, context.applicationInfo.icon))
    }

    override fun colour(context: Context): Int =
        Colours.pairs.getValue(Lists.palettes.first()).btn.colour(isDark = false, pureBlack = false, lift = Lists.LIFT_DEFAULT)

    // The server has no words of an encrypted message and marks it "no reply": this phone opens it, and then both may be had, in a
    // one-to-one chat and a group alike (E2E-53).
    override fun opened(push: Push.Message, notice: Notice): Notice {
        if (!notice.noReply) return notice
        val seq = notice.seq ?: return notice
        val phone = gom().also { it.carryOver() }
        val level = heldLevel() ?: return notice
        val me = phone.account.keptMe() ?: return notice
        val e2e = phone.e2e ?: return notice
        val chars = phone.client.kept()?.limits?.number("quoteChars") ?: 0
        val found = sealedNotice(level, push.conversation, push.message, seq, chars, get("/api/conversations"), ::get,
            e2e::adopt) { message, envelope ->
            e2e.open(me.id, push.conversation, message.senderId, message.clientId, envelope)
        } ?: return notice
        val words = if (found.sticker) wordsFor(me.language, context.resources.configuration.locales[0]).chat.sentSticker else found.words
        // Files alone: the server's line says what kind came.
        if (words.isEmpty()) return notice.copy(noReply = false)
        val body = if (notice.title == notice.sender) words else "${notice.sender}: $words"
        return notice.copy(body = body, text = words, noReply = false)
    }

    private fun heldLevel(): String? = prefs().getString(LEVEL, null) ?: serverLevel()

    override fun mayReply(conversation: String): Boolean {
        val level = heldLevel() ?: return false
        return replyAllowed(level, conversation, get("/api/conversations"))
    }

    /** A phone updated from the web-view app has notifications on and has never been told their level: the server is asked. */
    private fun serverLevel(): String? = (pushServer(get("/api/push")) as? PushServer.Device)?.level?.also(::level)

    private fun prefs() = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
}

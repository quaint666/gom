package io.github.quaint666.gom.nativeapp

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.edit
import androidx.core.net.toUri
import io.github.quaint666.gom.NoticeHost
import io.github.quaint666.gom.NoticeReceiver
import io.github.quaint666.gom.Notices
import io.github.quaint666.gom.Registration
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.notify.PhoneNotices
import io.github.quaint666.gom.core.notify.PushServer
import io.github.quaint666.gom.core.notify.mayReply as replyAllowed
import io.github.quaint666.gom.core.notify.pushServer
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
    /** The channels, made before anything can post to one. */
    fun channels() {
        Notices.channels(context)
        context.getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(
            Notices.MISSED_CALLS, context.getString(R.string.channel_missed_calls), NotificationManager.IMPORTANCE_HIGH))
    }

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

    override fun id(): String? = Registration.fid(context)

    override fun register(done: (String?) -> Unit) = Registration.register(context, done)

    override fun unregister() = Registration.unregister(context)

    override fun level(level: String) = prefs().edit { putString(LEVEL, level) }

    override fun viewing(chat: String?) {
        Notices.viewing = chat
        if (chat != null) Notices.clear(context, chat)
    }

    override fun connected() = Notices.catchUp(context)

    override fun wipe() {
        NotificationManagerCompat.from(context).cancelAll()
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

    override fun colour(context: Context): Int =
        Colours.pairs.getValue(Lists.palettes.first()).btn.colour(isDark = false, pureBlack = false, lift = Lists.LIFT_DEFAULT)

    override fun mayReply(conversation: String): Boolean {
        val level = prefs().getString(LEVEL, null) ?: serverLevel() ?: return false
        return replyAllowed(level, conversation, get("/api/conversations"))
    }

    /** A phone updated from the web-view app has notifications on and has never been told their level: the server is asked. */
    private fun serverLevel(): String? = (pushServer(get("/api/push")) as? PushServer.Device)?.level?.also(::level)

    private fun prefs() = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
}

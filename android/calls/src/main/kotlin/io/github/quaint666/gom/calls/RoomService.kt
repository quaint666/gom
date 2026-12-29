package io.github.quaint666.gom.calls

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import androidx.lifecycle.LifecycleService
import androidx.lifecycle.lifecycleScope
import io.github.quaint666.gom.notices.R as NoticesR
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch

/**
 * Each change of the stay, but not the "in no room" held before the first join: that is read as the service is being created, and
 * stopping there leaves Android's start unanswered, which ends the app.
 */
internal suspend fun StateFlow<RoomView?>.followStay(changed: (RoomView?) -> Unit) = drop(1).collect(changed)

/**
 * Where a stay in an audio room lives: a foreground service of the `microphone` type, so it goes on with the screen off and the app
 * away. It runs the [RoomEngine] and the room's socket, plays the others on the speaker (a headset when there is one), and shows one
 * silent notification with Mute and Leave. A room is not a call: Android's call system is not told, nothing rings.
 */
class RoomService : LifecycleService() {
    private lateinit var engine: RoomEngine
    private lateinit var socket: LiveSocket<RoomFrame>
    private lateinit var audio: AudioManager
    private var focus: AudioFocusRequest? = null
    private var awake: PowerManager.WakeLock? = null

    override fun onCreate() {
        super.onCreate()
        engine = RoomEngine(HttpRoomServer(CallService.http()), RoomRtc(this), lifecycleScope) {
            CallService.view.value.let { it != null && it.phase != Phase.ENDED }
        }
        socket = LiveSocket(CallService.http(), lifecycleScope, RoomFrame::parse, engine::frame, engine::resync)
        audio = getSystemService(AudioManager::class.java)
        awake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "gom:room")
        lifecycleScope.launch { engine.view.followStay(::changed) }
        running = this
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        super.onStartCommand(intent, flags, startId)
        val i = intent ?: return START_NOT_STICKY
        when (i.action) {
            JOIN -> {
                val room = i.getStringExtra(EXTRA_ROOM).orEmpty()
                val name = i.getStringExtra(EXTRA_NAME).orEmpty()
                // Android wants it shown at once for every start it was asked for.
                show(notification(name, muted = engine.view.value?.muted == true))
                engine.join(i.getStringExtra(EXTRA_GROUP).orEmpty(), i.getStringExtra(EXTRA_UNDER).orEmpty(), room, name)
                changed(engine.view.value)
            }
            LEAVE -> engine.leave()
            MUTE -> engine.mute()
            SHARE -> IntentCompat.getParcelableExtra(i, EXTRA_GRANT, Intent::class.java)?.let(::shareScreen)
            STOP_SHARE -> engine.stopShare()
        }
        return START_NOT_STICKY
    }

    private var sounding = false
    private var sharing = false

    /** A screen that is locked shows nothing to the room any more (THR-26). */
    private val locked = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = engine.stopShare()
    }

    /** Android's leave has come. The service takes the screen's type before the capture starts, as Android 14 and later ask. */
    private fun shareScreen(grant: Intent) {
        val v = engine.view.value ?: return
        if (!v.shareable) return
        show(notification(v.name, v.muted), screen = true)
        engine.share(ScreenGrant(grant))
        changed(engine.view.value)
    }

    /** While this phone's screen goes out: "Stop sharing" in a notification of its own, and the end of it when the screen locks. */
    private fun share(on: Boolean) {
        if (on == sharing) return
        sharing = on
        val manager = NotificationManagerCompat.from(this)
        if (!on) {
            unregisterReceiver(locked)
            manager.cancel(SHARE_ID)
            return
        }
        ContextCompat.registerReceiver(this, locked, IntentFilter(Intent.ACTION_SCREEN_OFF), ContextCompat.RECEIVER_NOT_EXPORTED)
        if (!manager.areNotificationsEnabled()) return
        val notice = NotificationCompat.Builder(this, ROOMS)
            .setSmallIcon(NoticesR.drawable.ic_notification)
            .setColor(getColor(R.color.gom))
            .setContentTitle(getString(R.string.call_sharing))
            // Public, or Android blanks it, button and all, while the whole screen is shared. So it names nobody.
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setSilent(true)
            .addAction(0, getString(R.string.call_stop_share), pending(STOP_SHARE))
            .build()
        try { manager.notify(SHARE_ID, notice) } catch (_: SecurityException) { /* the permission went in between */ }
    }

    private fun changed(v: RoomView?) {
        shown.value = v
        share(v?.sharing == true)
        if (v == null || v.problem != null) {
            // Over: the sound and the notification go; a problem stays on the app's screen until closed.
            quiet()
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
            stopSelf()
            return
        }
        if (!sounding) loud()
        socket.open()
        show(notification(v.name, v.muted), screen = v.sharing)
    }

    private fun loud() {
        sounding = true
        val voice = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
        focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT).setAudioAttributes(voice).build()
            .also { audio.requestAudioFocus(it) }
        audio.mode = AudioManager.MODE_IN_COMMUNICATION
        val devices = audio.availableCommunicationDevices
        (devices.firstOrNull { it.type in HEADSETS } ?: devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER })
            ?.let(audio::setCommunicationDevice)
        awake?.acquire(MOST_MS)
    }

    private fun quiet() {
        socket.close()
        if (!sounding) return
        sounding = false
        audio.clearCommunicationDevice()
        audio.mode = AudioManager.MODE_NORMAL
        focus?.let(audio::abandonAudioFocusRequest)
        focus = null
        if (awake?.isHeld == true) awake?.release()
    }

    private fun show(notification: Notification, screen: Boolean = false) =
        ServiceCompat.startForeground(this, ROOM_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or
            (if (screen) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION else 0))

    private fun pending(action: String): PendingIntent =
        PendingIntent.getService(this, action.hashCode(), Intent(this, RoomService::class.java).setAction(action), PendingIntent.FLAG_IMMUTABLE)

    private fun notification(name: String, muted: Boolean): Notification {
        val open = packageManager.getLaunchIntentForPackage(packageName)
            ?.let { PendingIntent.getActivity(this, ROOM_ID, it, PendingIntent.FLAG_IMMUTABLE) }
        return NotificationCompat.Builder(this, ROOMS)
            .setSmallIcon(NoticesR.drawable.ic_notification)
            .setColor(getColor(R.color.gom))
            .setContentTitle(getString(R.string.room_in, name))
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setOngoing(true)
            .setSilent(true)
            .addAction(if (muted) R.drawable.ic_pip_mic_off else R.drawable.ic_pip_mic, getString(R.string.call_mute), pending(MUTE))
            .addAction(R.drawable.ic_pip_end, getString(R.string.room_leave), pending(LEAVE))
            .setContentIntent(open)
            .build()
    }

    override fun onDestroy() {
        // Destroyed while still in (the app's task was swept away): the others hear of it at once.
        if (engine.view.value?.problem == null) { engine.leave(); shown.value = null }
        share(false)
        quiet()
        running = null
        super.onDestroy()
    }

    companion object {
        const val ROOMS = "rooms"
        private const val ROOM_ID = 6
        /** A wake lock is never held for ever. */
        private const val MOST_MS = 6 * 60 * 60 * 1000L
        private const val JOIN = "io.github.quaint666.gom.room.JOIN"
        private const val LEAVE = "io.github.quaint666.gom.room.LEAVE"
        private const val MUTE = "io.github.quaint666.gom.room.MUTE"
        private const val SHARE = "io.github.quaint666.gom.room.SHARE"
        private const val STOP_SHARE = "io.github.quaint666.gom.room.STOP_SHARE"
        private const val EXTRA_GRANT = "grant"
        private const val SHARE_ID = 7
        private const val EXTRA_GROUP = "group"
        private const val EXTRA_UNDER = "under"
        private const val EXTRA_ROOM = "room"
        private const val EXTRA_NAME = "name"
        private val HEADSETS = setOf(AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLE_HEADSET,
            AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES)

        private var running: RoomService? = null
        private val shown = MutableStateFlow<RoomView?>(null)
        /** The room this phone is in, or the word of why not any more; null when neither. */
        val view: StateFlow<RoomView?> = shown

        /** Only with the microphone allowed, and from the app on screen, so the microphone may start. */
        fun join(context: Context, group: String, under: String, room: String, name: String) {
            if (!CallProtocol.isId(group) || !CallProtocol.isId(room) || !CallService.hasMic(context)) return
            ContextCompat.startForegroundService(context, Intent(context, RoomService::class.java).setAction(JOIN)
                .putExtra(EXTRA_GROUP, group).putExtra(EXTRA_UNDER, under).putExtra(EXTRA_ROOM, room).putExtra(EXTRA_NAME, name))
        }

        private fun command(context: Context, action: String) {
            if (running != null) context.startService(Intent(context, RoomService::class.java).setAction(action))
        }

        fun leave(context: Context) = command(context, LEAVE)
        fun mute(context: Context) = command(context, MUTE)
        /** With Android's leave to capture the screen, from [RoomShareActivity]. */
        fun share(context: Context, grant: Intent) {
            if (running != null) context.startService(Intent(context, RoomService::class.java).setAction(SHARE).putExtra(EXTRA_GRANT, grant))
        }

        fun stopShare(context: Context) = command(context, STOP_SHARE)

        /** Mute, or Leave, for the floating window ([roomFloatParams]). */
        fun button(context: Context, mute: Boolean): PendingIntent {
            val action = if (mute) MUTE else LEAVE
            return PendingIntent.getService(context, action.hashCode(), Intent(context, RoomService::class.java).setAction(action),
                PendingIntent.FLAG_IMMUTABLE)
        }

        /** The word of why the room is over has been read. */
        fun close() { if (shown.value?.problem != null) shown.value = null }

        fun channel(context: Context) {
            context.getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(ROOMS, context.getString(R.string.channel_rooms), NotificationManager.IMPORTANCE_LOW))
        }
    }
}

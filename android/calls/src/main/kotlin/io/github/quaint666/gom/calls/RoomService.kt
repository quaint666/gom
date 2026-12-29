package io.github.quaint666.gom.calls

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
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
        }
        return START_NOT_STICKY
    }

    private var sounding = false

    private fun changed(v: RoomView?) {
        shown.value = v
        if (v == null || v.problem != null) {
            // Over: the sound and the notification go; a problem stays on the app's screen until closed.
            quiet()
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
            stopSelf()
            return
        }
        if (!sounding) loud()
        socket.open()
        show(notification(v.name, v.muted))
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

    private fun show(notification: Notification) =
        ServiceCompat.startForeground(this, ROOM_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)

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
        /** The word of why the room is over has been read. */
        fun close() { if (shown.value?.problem != null) shown.value = null }

        fun channel(context: Context) {
            context.getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(ROOMS, context.getString(R.string.channel_rooms), NotificationManager.IMPORTANCE_LOW))
        }
    }
}

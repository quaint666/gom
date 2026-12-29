package io.github.quaint666.gom.calls

import android.Manifest
import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.net.Uri
import android.media.AudioManager
import android.os.PowerManager
import android.telecom.DisconnectCause
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.ServiceCompat
import androidx.core.content.IntentCompat
import androidx.core.content.ContextCompat
import androidx.core.telecom.CallAttributesCompat
import androidx.core.telecom.CallControlScope
import androidx.core.telecom.CallEndpointCompat
import androidx.core.telecom.CallException
import androidx.core.telecom.CallsManager
import androidx.lifecycle.LifecycleService
import androidx.lifecycle.lifecycleScope
import io.github.quaint666.gom.Notices
import io.github.quaint666.gom.core.GomHttp
import io.github.quaint666.gom.notices.R as NoticesR
import java.util.UUID
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/**
 * Where a call lives while it goes on (docs/voice-calls.md, decision 30): a foreground service of the `phoneCall` type that registers
 * the call with Android's call system (`core-telecom`), so Android treats it as a call (the microphone with the screen off, the
 * earpiece, a regular phone call arriving). It runs the [CallEngine], opens the call's socket, and shows the call as a notification:
 * ringing (full screen over the lock screen), and in progress. While ringing it is only `phoneCall`; the microphone is added once the
 * person answers or calls, since Android lets an app start the microphone only after a tap; `mediaProjection` while the screen is shared.
 */
class CallService : LifecycleService() {
    private lateinit var engine: CallEngine
    private lateinit var socket: LiveSocket<Frame>
    private lateinit var calls: CallsManager
    private var control: CallControlScope? = null
    private var telecom: Job? = null
    /** A ring whose call the engine does not show yet. */
    private val pending = PendingRing()
    private var foreground = 0
    /** The call screen is not shown, floating neither: as it says when it goes and comes (its PAUSE). */
    private var away = false
    private lateinit var ringer: Ringer
    private lateinit var audio: AudioManager
    /** Android's own word on where the call's sound goes: the route shown is the one really in use (see [route]). */
    private val deviceChanged = AudioManager.OnCommunicationDeviceChangedListener { refreshRoutes() }
    /** Turns the screen off while the phone is at the ear (the earpiece in use, a call going on). */
    private var ear: PowerManager.WakeLock? = null
    /** Keeps the screen on while yours is being shown: you are then in other apps, where the call screen's own flag does not reach. */
    private var lit: PowerManager.WakeLock? = null

    override fun onCreate() {
        super.onCreate()
        running = true
        engine = CallEngine(HttpCallServer(http()), WebRtcMedia(this), lifecycleScope, System::currentTimeMillis) { UUID.randomUUID().toString() }
        socket = LiveSocket(http(), lifecycleScope, Frame::parse, engine::frame, engine::resync)
        calls = CallsManager(this)
        try { calls.registerAppWithTelecom(CallsManager.CAPABILITY_SUPPORTS_VIDEO_CALLING) } catch (_: UnsupportedOperationException) { /* no Telecom: the call goes on without it */ }
        ringer = Ringer(this)
        audio = getSystemService(AudioManager::class.java)
        audio.addOnCommunicationDeviceChangedListener(mainExecutor, deviceChanged)
        ear = getSystemService(PowerManager::class.java)
            .takeIf { it.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK) }
            ?.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "gom:call")
        // Deprecated for windows, which have their own flag; a share has no window of Gom's in front, and nothing else does this.
        @Suppress("DEPRECATION")
        val dim = PowerManager.SCREEN_DIM_WAKE_LOCK
        lit = getSystemService(PowerManager::class.java).newWakeLock(dim, "gom:share")
        lifecycleScope.launch {
            var last: CallView? = null
            engine.view.collect { v -> changed(last, v); last = v; shown.value = v; earLock(); shareLight(v) }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        super.onStartCommand(intent, flags, startId)
        val i = intent ?: return START_NOT_STICKY
        when (i.action) {
            // Checked before starting (dial, ring), so the service always shows the call it was started for.
            DIAL -> {
                val conversation = i.getStringExtra(EXTRA_CONVERSATION).orEmpty()
                val peer = Peer(i.getStringExtra(EXTRA_NAME).orEmpty(), i.getStringExtra(EXTRA_AVATAR))
                val video = i.getBooleanExtra(EXTRA_VIDEO, false)
                // Android wants the call shown at once for every start it was asked for, also while a call is on (then that one).
                val now = engine.view.value
                if (now == null || now.phase == Phase.ENDED) show(ongoing(CallView(null, conversation, peer, mine = true, phase = Phase.OUTGOING)), IN_CALL)
                else changed(now, now)
                engine.start(conversation, peer, video)
            }
            RING -> ring(i.getStringExtra(EXTRA_ID).orEmpty())
            ANSWER -> if (!pending.answer()) answer(fromTelecom = false)
            // On a call that has ended (its ending still shown), the notification's button closes it.
            HANG_UP -> {
                val waiting = pending.decline()
                if (waiting != null) decline(waiting) else if (engine.view.value?.phase == Phase.ENDED) engine.close() else engine.hangUp()
            }
            MUTE -> engine.mute(i.getBooleanExtra(EXTRA_ON, false))
            CAMERA -> engine.camera(i.getBooleanExtra(EXTRA_ON, false))
            FLIP -> engine.flip()
            SHARE -> IntentCompat.getParcelableExtra(i, EXTRA_GRANT, Intent::class.java)?.let(::shareScreen)
            STOP_SHARE -> engine.stopShare()
            PAUSE -> { away = i.getBooleanExtra(EXTRA_ON, false); engine.pause(away) }
            ROUTE -> { speaker.chosen(); route(i.getStringExtra(EXTRA_ID).orEmpty()) }
            CLOSE -> engine.close()
            ENDED -> {
                val id = i.getStringExtra(EXTRA_ID).orEmpty()
                engine.ended(id, i.getStringExtra(EXTRA_OUTCOME).orEmpty())
                if (pending.ended(id)) unring()
                return stopIfIdle()
            }
            else -> return stopIfIdle()
        }
        return START_NOT_STICKY
    }

    /** A push says a call rings: shown at once (FCM's rule, and Android's for a foreground service), then checked and worded. */
    private fun ring(id: String) {
        // In a call already: the server made this one busy. Android still wants the call shown for this start: the one that is on.
        // An ending still shown gives way.
        engine.view.value?.takeIf { it.phase != Phase.ENDED }?.let { changed(it, it); return }
        val unnamed = Peer(getString(R.string.call_voice))
        if (pending.id != null) { show(ringing(unnamed), ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL); return }
        pending.start(id)
        locked.value = unnamed.name   // nobody named until the server says the level allows it
        show(ringing(unnamed), ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL)
        ringer.incoming()
        lifecycleScope.launch {
            val info = HttpCallServer(http()).readRinging(id) { pending.id == id }
            val answerTapped = pending.take(id) ?: return@launch
            if (info == null || info.state != "ringing" ||
                !engine.ringing(id, info.conversation, Peer(info.callerName, info.callerAvatar), info.ringSeconds, info.video)) { unring(); return@launch }
            if (answerTapped) answer(fromTelecom = false)
            val words = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { Notices.words("/api/push/notice?call=$id") }
            val v = engine.view.value?.takeIf { it.id == id } ?: return@launch
            // At the "nothing" level the server's title names nobody: the lock screen then shows no name (decision 8).
            locked.value = if (words == null) unnamed.name else words.title.takeIf { it != info.callerName }
            if (v.phase == Phase.INCOMING) show(ringing(v.peer), ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL)
        }
    }

    /** Declined before the call was shown: the server is told first, as stopping the service would cancel the request. */
    private fun decline(id: String) {
        ringer.stop()
        lifecycleScope.launch {
            HttpCallServer(http()).decline(id)
            unring()
        }
    }

    /** The ring that waited is not to be shown: what was there before it comes back, or the service ends. */
    private fun unring() {
        val v = engine.view.value
        if (v == null) { ringer.stop(); stop() } else changed(v, v)
    }

    /** Answered here (the notification's button) or through Android (a headset's button, the system's call screen). */
    private fun answer(fromTelecom: Boolean) {
        val v = engine.view.value ?: return
        if (v.phase != Phase.INCOMING) return
        if (!hasMic()) { engine.hangUp(); return }   // the call screen asks for it first; a headset's button cannot
        show(ongoing(v), IN_CALL)
        socket.open()
        engine.answer()
        if (!fromTelecom) lifecycleScope.launch { control?.answer(callType(v.videoCall)) }
    }

    /**
     * Android's leave to capture the screen has come. The service takes the screen's type before the capture starts (Android 14 and
     * later ask that), and gives it back when the share is not taken up.
     */
    private fun shareScreen(grant: Intent) {
        val v = engine.view.value ?: return
        if (!v.shareable) return
        show(ongoing(v), IN_CALL or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        engine.share(ScreenGrant(grant))
        engine.view.value?.let { if (!it.sharing) changed(it, it) }
    }

    /** What a call going on is to Android; while sharing, also a screen capture. */
    private fun inCall(v: CallView) = if (v.sharing) IN_CALL or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION else IN_CALL

    /** Follows the call: the notification, the socket, Android's call system, and the service's own end. */
    private fun changed(before: CallView?, v: CallView?) {
        if (showsShareNotice(before) != showsShareNotice(v)) shareNotice(v?.takeIf(::showsShareNotice))
        // A ring that waits keeps ringing, and keeps the service, when the ending shown before it closes.
        val waiting = pending.id != null && (v == null || v.phase == Phase.ENDED)
        when {
            waiting || v?.phase == Phase.INCOMING -> ringer.incoming()
            v?.phase == Phase.OUTGOING && v.ringing -> ringer.ringback()
            else -> ringer.stop()
        }
        if (v == null) {
            // The first "no call" is where the service starts, before it is asked anything: nothing has ended.
            if (before == null) return
            socket.close()
            disconnect(before)
            if (!waiting) stop()
            return
        }
        if (needsTelecom(before, v)) { speaker = PictureSpeaker(); telecom(v) }
        // A picture (a camera's, or their screen) came or went: Android's call system is told, and the sound moves for it ([PictureSpeaker]).
        if (before != null && pictured(before) != pictured(v)) {
            val video = pictured(v)
            lifecycleScope.launch { control?.requestCallType(callType(video)) }
            if (v.phase != Phase.ENDED) soundFor(video)
        }
        when (v.phase) {
            // Not again for a change the notification does not show (the camera button): a ringing notification posted over the call
            // screen takes the taps at its top. Each start Android was asked for is still answered ([before] is then [v] itself).
            Phase.INCOMING -> if (before === v || before?.phase != Phase.INCOMING || before.peer != v.peer || before.videoCall != v.videoCall) {
                show(ringing(v.peer), ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL)
            }
            Phase.OUTGOING, Phase.CONNECTING, Phase.ACTIVE -> {
                if (v.mine) socket.open()
                show(ongoing(v, alert = alertsShare(before, v, away)), inCall(v))
                if (v.phase == Phase.ACTIVE && before?.phase != Phase.ACTIVE && v.mine) lifecycleScope.launch { control?.setActive() }
            }
            Phase.ENDED -> {
                socket.close()
                disconnect(v)
                // Never the screen's type: the capture is over, and Android refuses that type without one.
                val type = foreground.takeIf { it != 0 } ?: ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL
                show(ended(v), type and ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION.inv())
                // An ending that waits to be read is closed by the screen; one nobody opens still goes after a while.
                if (v.ending?.problem == true) lifecycleScope.launch { delay(UNREAD_ENDING_MS); if (engine.view.value === v) engine.close() }
            }
        }
    }

    /** A camera is on in a call that goes on, yours or theirs. */
    private fun filmed(v: CallView): Boolean = v.phase != Phase.ENDED && (v.camera && v.video == true || v.peerCamera)

    /** There is something to look at: a camera, or a shared screen (which alone does not make it a video call by name). */
    private fun pictured(v: CallView): Boolean = filmed(v) || v.phase != Phase.ENDED && (v.peerScreen || v.sharing)

    private fun callType(video: Boolean) = if (video) CallAttributesCompat.CALL_TYPE_VIDEO_CALL else CallAttributesCompat.CALL_TYPE_AUDIO_CALL

    private fun soundFor(picture: Boolean) { speaker.picture(picture, routes.value)?.let { route(it.id) } }

    /** The call, told to Android's call system. Refused (another app's call is being set up), the call goes on without it. */
    private fun telecom(v: CallView) {
        telecom?.cancel()
        control = null
        val attributes = CallAttributesCompat(v.peer.name, Uri.fromParts("gom", v.id ?: v.conversation, null),
            if (v.mine) CallAttributesCompat.DIRECTION_OUTGOING else CallAttributesCompat.DIRECTION_INCOMING,
            callType(v.videoCall), 0)
        telecom = lifecycleScope.launch {
            try {
                calls.addCall(attributes,
                    onAnswer = { answer(fromTelecom = true) },
                    onDisconnect = { engine.hangUp() },
                    onSetActive = { },
                    // A regular phone call wants the line: Gom's call cannot be held, so it ends (decision 5).
                    onSetInactive = { engine.hangUp() },
                ) {
                    control = this
                    // Answered before Android had the call (a tap held while it was being set up): told now.
                    val now = engine.view.value
                    if (!v.mine && now != null && (now.phase == Phase.CONNECTING || now.phase == Phase.ACTIVE)) launch { control?.answer(callType(now.videoCall)) }
                    launch { isMuted.collect { muted -> if (engine.view.value?.muted != muted) engine.mute(muted) } }
                    launch { availableEndpoints.collect { list -> endpoints = list; refreshRoutes() } }
                    launch {
                        var first = true
                        currentCallEndpoint.collect { now ->
                            telecomCurrent = routeOf(now)
                            refreshRoutes()
                            // A video call dialled or answered here starts on the loudspeaker.
                            if (first) { first = false; if (v.videoCall) soundFor(true) }
                        }
                    }
                }
            } catch (_: CallException) { control = null }
        }
    }

    private var endpoints: List<CallEndpointCompat> = emptyList()
    private var telecomCurrent: Route? = null
    private var speaker = PictureSpeaker()

    /**
     * Where the sound can go (Telecom's list, or Android's own devices when Telecom gives none) and where it really goes: Android's
     * communication device, when it says, else what Telecom says.
     */
    private fun refreshRoutes() {
        val list = endpoints.map(::routeOf).ifEmpty { audio.availableCommunicationDevices.mapNotNull(::routeOf).distinctBy { it.kind } }
        val actual = audio.communicationDevice?.let { kindOfDevice(it.type) }
        routes.value = Routes(list, actual?.let { k -> list.firstOrNull { it.kind == k } } ?: telecomCurrent)
        earLock()
    }

    /**
     * Where the sound goes: asked of Android's call system first, as Google asks of calling apps. Some phones (Samsung, Android 14)
     * are reported to accept and not move the sound; so after [ROUTE_CHECK_MS] the device in use is checked, and if it is not the
     * one asked for, it is set directly.
     */
    private fun route(id: String) {
        val target = routes.value.list.firstOrNull { it.id == id } ?: return
        lifecycleScope.launch {
            endpoints.firstOrNull { it.identifier.toString() == id }?.let { control?.requestEndpointChange(it) }
            delay(ROUTE_CHECK_MS)
            if (audio.communicationDevice?.let { kindOfDevice(it.type) } != target.kind) {
                audio.availableCommunicationDevices.firstOrNull { kindOfDevice(it.type) == target.kind }?.let { audio.setCommunicationDevice(it) }
            }
            refreshRoutes()
        }
    }

    private fun shareLight(v: CallView?) {
        val lock = lit ?: return
        val want = v?.sharing == true && v.phase != Phase.ENDED
        if (want && !lock.isHeld) lock.acquire(EAR_MAX_MS)
        else if (!want && lock.isHeld) lock.release()
    }

    /** The screen goes off at the ear only while the earpiece plays a call that goes on. */
    private fun earLock() {
        val lock = ear ?: return
        val v = engine.view.value
        val want = v != null && !v.sharing && v.phase in setOf(Phase.OUTGOING, Phase.CONNECTING, Phase.ACTIVE) && routes.value.current?.kind == RouteKind.EARPIECE
        if (want && !lock.isHeld) lock.acquire(EAR_MAX_MS)
        else if (!want && lock.isHeld) lock.release(PowerManager.RELEASE_FLAG_WAIT_FOR_NO_PROXIMITY)
    }

    private fun disconnect(v: CallView?) {
        val scope = control ?: return
        control = null
        val cause = when (v?.ending) {
            null, is Ending.Talked, Ending.Ended -> DisconnectCause.LOCAL
            Ending.NoAnswer, Ending.AnsweredElsewhere -> if (v.mine) DisconnectCause.REMOTE else DisconnectCause.MISSED
            Ending.DeclinedByThem, Ending.Busy -> DisconnectCause.REMOTE
            else -> DisconnectCause.ERROR
        }
        lifecycleScope.launch { try { scope.disconnect(DisconnectCause(cause)) } catch (_: IllegalStateException) { } }
    }

    private fun person(peer: Peer): Person = Person.Builder().setName(peer.name).setImportant(true).build()

    /**
     * Ringing. The notification names nobody at the level "nothing" (the server's title, "Gom", stands in) or on a locked phone
     * ([ringingName]). The call screen over the lock screen follows the level alone (decision 8).
     */
    private fun ringing(peer: Peer): Notification {
        val hidden = locked.value
        val phoneLocked = getSystemService(KeyguardManager::class.java).isKeyguardLocked
        val name = ringingName(peer.name, hidden, phoneLocked, getString(R.string.call_voice))
        val public = NotificationCompat.Builder(this, CALLS).setSmallIcon(NoticesR.drawable.ic_notification)
            .setContentTitle(hidden ?: getString(R.string.call_voice)).setContentText(getString(R.string.call_incoming)).build()
        return NotificationCompat.Builder(this, CALLS)
            .setSmallIcon(NoticesR.drawable.ic_notification)
            .setColor(getColor(R.color.gom))
            .setContentTitle(name)
            .setContentText(getString(if (engine.view.value?.videoCall == true) R.string.call_incoming_video else R.string.call_incoming))
            .setStyle(NotificationCompat.CallStyle.forIncomingCall(person(Peer(name)), pending(HANG_UP), screen(CallActivity.ANSWER)))
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setOngoing(true)
            // An update (the caller's name arriving) does not drop the banner again over the screen already open.
            .setOnlyAlertOnce(true)
            .setVisibility(if (hidden == null) NotificationCompat.VISIBILITY_PUBLIC else NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(public)
            .setFullScreenIntent(screen(null), true)
            .setContentIntent(screen(null))
            .build()
            .apply { flags = flags or Notification.FLAG_INSISTENT }   // the ringtone repeats until answered or stopped
    }

    /** A call going on, silent but for the one post that says their share has begun ([alert]). */
    private fun ongoing(v: CallView, alert: Boolean = false): Notification = NotificationCompat.Builder(this, CALLS)
        .setSmallIcon(NoticesR.drawable.ic_notification)
        .setColor(getColor(R.color.gom))
        .setContentTitle(v.peer.name)
        .setContentText(when {
            v.downSince != null -> getString(R.string.call_reconnecting)
            v.peerScreen -> getString(R.string.call_they_share, v.peer.name)
            v.phase == Phase.ACTIVE -> getString(if (filmed(v)) R.string.call_video else R.string.call_voice)
            v.phase == Phase.CONNECTING -> getString(R.string.call_connecting)
            v.ringing -> getString(R.string.call_ringing)
            else -> getString(R.string.call_calling)
        })
        .setStyle(NotificationCompat.CallStyle.forOngoingCall(person(v.peer), pending(HANG_UP)))
        .setCategory(NotificationCompat.CATEGORY_CALL)
        .setOngoing(true)
        .setSilent(!alert)
        .apply { v.connectedAt?.let { setUsesChronometer(true).setWhen(it).setShowWhen(true) } }
        .setContentIntent(screen(null))
        .build()

    /**
     * The notification with "Stop sharing" while [v] shares, gone when null. An ordinary one, apart from the call's (see
     * [showsShareNotice]); silent, as a banner would be seen by the other side. Without the notification permission there is none, and
     * the call screen and Android's status bar chip still stop the share.
     */
    @Suppress("MissingPermission")   // checked just before: areNotificationsEnabled covers POST_NOTIFICATIONS
    private fun shareNotice(v: CallView?) {
        val manager = NotificationManagerCompat.from(this)
        if (v == null) return manager.cancel(SHARE_ID)
        if (!manager.areNotificationsEnabled()) return
        val notification = NotificationCompat.Builder(this, CALLS)
            .setSmallIcon(NoticesR.drawable.ic_notification)
            .setColor(getColor(R.color.gom))
            .setContentTitle(getString(R.string.call_sharing))
            // Public, or Android blanks it, button and all, while the whole screen is shared. So it names nobody: it can be read locked.
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setSilent(true)
            .addAction(0, getString(R.string.call_stop_share), pending(STOP_SHARE))
            .setContentIntent(screen(null))
            .build()
        try { manager.notify(SHARE_ID, notification) } catch (_: SecurityException) { /* the permission went in between */ }
    }

    /** The call is over and its ending shows on the call screen: no "Hang up" any more, a tap opens the ending. */
    private fun ended(v: CallView): Notification = NotificationCompat.Builder(this, CALLS)
        .setSmallIcon(NoticesR.drawable.ic_notification)
        .setColor(getColor(R.color.gom))
        .setContentTitle(v.peer.name)
        .setContentText(getString(if (v.ending?.problem == true || v.ending == Ending.Failed) R.string.call_failed else R.string.call_ended))
        .setCategory(NotificationCompat.CATEGORY_CALL)
        .setSilent(true)
        .setContentIntent(screen(null))
        .build()

    /** The call screen, over the lock screen; [action] [CallActivity.ANSWER] answers once the microphone is allowed. */
    private fun screen(action: String?): PendingIntent {
        val intent = Intent(this, CallActivity::class.java).setAction(action ?: Intent.ACTION_MAIN)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        return PendingIntent.getActivity(this, if (action == null) OPEN else ANSWERING, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private fun pending(action: String): PendingIntent =
        PendingIntent.getService(this, action.hashCode(), Intent(this, CallService::class.java).setAction(action), PendingIntent.FLAG_IMMUTABLE)

    private fun show(notification: Notification, type: Int) {
        // Every time, not only when the type changes: each start Android was asked for must be answered with startForeground.
        val allowed = if (hasMic()) type else type and ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE.inv()
        ServiceCompat.startForeground(this, CALL_ID, notification, allowed)
        foreground = allowed
    }

    private fun hasMic() = hasMic(this)

    override fun onDestroy() {
        running = false
        shareNotice(null)
        socket.close()
        ringer.stop()
        audio.removeOnCommunicationDeviceChangedListener(deviceChanged)
        audio.clearCommunicationDevice()   // a device set directly is let go with the call
        if (ear?.isHeld == true) ear?.release()
        if (lit?.isHeld == true) lit?.release()
        shown.value = null
        locked.value = null
        routes.value = Routes()
        super.onDestroy()
    }

    private fun stop() {
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        foreground = 0
        stopSelf()
    }

    private fun stopIfIdle(): Int { if (engine.view.value == null && foreground == 0) stopSelf(); return START_NOT_STICKY }

    companion object {
        /** The call notifications' channel, silent: the [Ringer] rings. ("calls", which rang by itself, is removed.) */
        const val CALLS = "ringing"
        const val MISSED_CALLS = Notices.MISSED_CALLS
        private const val OLD_CALLS = "calls"
        private const val CALL_ID = 2
        /** The sharing notification's; 3 and 4 are the call screen's pending intents. */
        private const val SHARE_ID = 5
        private const val OPEN = 3
        private const val ANSWERING = 4
        private const val UNREAD_ENDING_MS = 60_000L
        /** How long Telecom gets to move the sound before the device is checked (see [route]). */
        private const val ROUTE_CHECK_MS = 1_000L
        /** A call going on: the call itself, and the microphone (allowed after a tap). */
        private const val IN_CALL = ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        /** A call longer than this keeps the screen-off lock only until then (a lock is never held for ever). */
        private const val EAR_MAX_MS = 6 * 60 * 60 * 1000L

        private const val DIAL = "io.github.quaint666.gom.call.DIAL"
        private const val RING = "io.github.quaint666.gom.call.RING"
        private const val ANSWER = "io.github.quaint666.gom.call.ANSWER"
        private const val HANG_UP = "io.github.quaint666.gom.call.HANG_UP"
        private const val MUTE = "io.github.quaint666.gom.call.MUTE"
        private const val CAMERA = "io.github.quaint666.gom.call.CAMERA"
        private const val FLIP = "io.github.quaint666.gom.call.FLIP"
        private const val PAUSE = "io.github.quaint666.gom.call.PAUSE"
        private const val ROUTE = "io.github.quaint666.gom.call.ROUTE"
        private const val CLOSE = "io.github.quaint666.gom.call.CLOSE"
        private const val ENDED = "io.github.quaint666.gom.call.ENDED"
        private const val SHARE = "io.github.quaint666.gom.call.SHARE"
        private const val STOP_SHARE = "io.github.quaint666.gom.call.STOP_SHARE"
        private const val EXTRA_GRANT = "grant"
        private const val EXTRA_ID = "id"
        private const val EXTRA_CONVERSATION = "conversation"
        private const val EXTRA_NAME = "name"
        private const val EXTRA_AVATAR = "avatar"
        private const val EXTRA_OUTCOME = "outcome"
        private const val EXTRA_ON = "on"
        private const val EXTRA_VIDEO = "video"

        /** How the app around the calls asks Gom; each app sets it in `Application.onCreate`, before any push or tap. */
        lateinit var http: () -> GomHttp

        /** Whether this build makes and takes calls; the page offers calls only then (its hello says so). */
        const val AVAILABLE = true

        private val shown = MutableStateFlow<CallView?>(null)
        private val locked = MutableStateFlow<String?>(null)
        private val routes = MutableStateFlow(Routes())

        /** The call here, for the call screen; null when there is none. */
        val view: StateFlow<CallView?> = shown
        /** What the lock screen may say instead of the caller's name ("Gom" at the "nothing" level); null when it may name them. */
        val lockedTitle: StateFlow<String?> = locked
        /** Where the sound can go, and where it goes now. */
        val sound: StateFlow<Routes> = routes

        private fun command(context: Context, action: String, extra: Intent.() -> Unit = {}) {
            if (running) context.startService(Intent(context, CallService::class.java).setAction(action).apply(extra))
        }

        fun answer(context: Context) = command(context, ANSWER)
        fun hangUp(context: Context) = command(context, HANG_UP)
        fun mute(context: Context, on: Boolean) = command(context, MUTE) { putExtra(EXTRA_ON, on) }
        fun route(context: Context, id: String) = command(context, ROUTE) { putExtra(EXTRA_ID, id) }
        fun close(context: Context) = command(context, CLOSE)
        fun camera(context: Context, on: Boolean) = command(context, CAMERA) { putExtra(EXTRA_ON, on) }
        fun flip(context: Context) = command(context, FLIP)
        /** Shares the screen; [grant] is what Android's question gave. */
        fun share(context: Context, grant: Intent) = command(context, SHARE) { putExtra(EXTRA_GRANT, grant) }
        fun stopShare(context: Context) = command(context, STOP_SHARE)
        fun pause(context: Context, on: Boolean) = command(context, PAUSE) { putExtra(EXTRA_ON, on) }

        /** The floating window's buttons, which Android sends to this service. */
        fun muteButton(context: Context, on: Boolean): PendingIntent = PendingIntent.getService(context, if (on) 11 else 10,
            Intent(context, CallService::class.java).setAction(MUTE).putExtra(EXTRA_ON, on), PendingIntent.FLAG_IMMUTABLE)
        fun hangUpButton(context: Context): PendingIntent = PendingIntent.getService(context, 12,
            Intent(context, CallService::class.java).setAction(HANG_UP), PendingIntent.FLAG_IMMUTABLE)

        /** The last call a ring was asked for: its end is heard also while the service is still starting. */
        @Volatile private var asked: String? = null

        /** Whether the service runs (a call is on here, ringing or not). */
        @Volatile var running = false
            private set

        /**
         * The page asked to call. Only with the microphone allowed, since the service starts as soon as it is asked and must then
         * show the call at once; the app is on screen, so the microphone may start.
         */
        fun dial(context: Context, conversation: String, name: String, avatar: String?, video: Boolean = false) {
            if (!CallProtocol.isId(conversation) || !hasMic(context)) return
            ContextCompat.startForegroundService(context, Intent(context, CallService::class.java).setAction(DIAL)
                .putExtra(EXTRA_CONVERSATION, conversation).putExtra(EXTRA_NAME, name).putExtra(EXTRA_AVATAR, avatar).putExtra(EXTRA_VIDEO, video))
            // The call screen comes up with it, as the page's does when it calls.
            context.startActivity(Intent(context, CallActivity::class.java).setAction(CallActivity.DIALLING)
                .putExtra(CallActivity.EXTRA_NAME, name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }

        /**
         * A push as each app's push service hands it over: true when it was a call's. A ring starts the service, only when FCM
         * delivered it as high priority (Android lets the service start only then; a lowered one rings nowhere). An end stops the
         * ringing, and a call nobody answered here is then shown like a message.
         */
        fun push(context: Context, data: Map<String, String>, highPriority: Boolean): Boolean {
            when (val call = CallPush.parse(data)) {
                is CallPush.Ring -> if (highPriority) ring(context, call.id)
                is CallPush.End -> {
                    ended(context, call.id, call.outcome)
                    if (call.outcome == "missed" || call.outcome == "busy") Notices.missedCall(context, call.id)
                }
                null -> return false
            }
            return true
        }

        /** FCM says a call rings (a high-priority push lets the app start a foreground service from the background). */
        fun ring(context: Context, id: String) {
            if (!CallProtocol.isId(id)) return
            asked = id
            ContextCompat.startForegroundService(context, Intent(context, CallService::class.java).setAction(RING).putExtra(EXTRA_ID, id))
        }

        /** FCM says a call stopped ringing here, and how it ended: a call ringing or in progress here hears it. */
        fun ended(context: Context, id: String, outcome: String) {
            if (!running && asked != id) return
            context.startService(Intent(context, CallService::class.java).setAction(ENDED).putExtra(EXTRA_ID, id).putExtra(EXTRA_OUTCOME, outcome))
        }

        fun hasCamera(context: Context) =
            ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

        fun hasMic(context: Context) =
            ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

        /** The two call channels: ringing (the ringtone, over everything) and missed calls. */
        fun channels(context: Context) {
            val manager = context.getSystemService(NotificationManager::class.java)
            // A channel's sound cannot change once made: the old ringing channel goes, and the new one is silent.
            manager.deleteNotificationChannel(OLD_CALLS)
            manager.createNotificationChannel(android.app.NotificationChannel(CALLS, context.getString(R.string.channel_calls),
                NotificationManager.IMPORTANCE_HIGH).apply {
                setSound(null, null)
                enableVibration(false)
                lockscreenVisibility = Notification.VISIBILITY_PRIVATE
            })
            manager.createNotificationChannel(android.app.NotificationChannel(MISSED_CALLS, context.getString(NoticesR.string.channel_missed_calls),
                NotificationManager.IMPORTANCE_HIGH))
        }
    }
}

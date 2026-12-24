package io.github.quaint666.gom.calls

import android.content.Context
import android.Manifest
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.util.Log
import kotlin.coroutines.resume
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import org.webrtc.AudioSource
import org.webrtc.AudioTrack
import org.webrtc.Camera2Enumerator
import org.webrtc.CameraVideoCapturer
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.MediaStreamTrack
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpParameters
import org.webrtc.RtpReceiver
import org.webrtc.SdpObserver
import org.webrtc.RtpSender
import org.webrtc.RtpTransceiver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoSource
import org.webrtc.VideoTrack
import org.webrtc.audio.JavaAudioDeviceModule

/**
 * The call's sound and picture (decision 34; video: section 2c): Google's WebRTC as `io.github.webrtc-sdk` builds it. The microphone with the phone's own echo and
 * noise removal, played as a call's voice (`USAGE_VOICE_COMMUNICATION`, the voice-call stream Android's call guide asks for), so
 * Android's call system can send it to the earpiece, the speaker or a headset. Where the sound goes is Telecom's; WebRTC does no
 * routing of its own. A call that may carry a picture has its video stream from the first offer; the camera is put on it and taken off.
 * A second video stream, when the offer has one, is for a shared screen (sections 2e and 2f): theirs arrives on it, and yours goes
 * out on it. The two are told apart by their place among the video streams, the camera first.
 */
class WebRtcMedia(context: Context) : Media {
    private val app = context.applicationContext

    override fun open(servers: List<IceServer>, video: Boolean, screen: Boolean, link: (Link) -> Unit): Connection? {
        if (!CallService.hasMic(app)) return null
        initialize(app)
        val voice = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
        // Idle until the screen is shared: then the phone's own sound goes into the microphone's buffers.
        val sound = SoundMix()
        val adm = JavaAudioDeviceModule.builder(app)
            .setUseHardwareAcousticEchoCanceler(true)
            .setUseHardwareNoiseSuppressor(true)
            .setAudioAttributes(voice)
            .setAudioBufferCallback { buffer, _, channels, sampleRate, bytes, capturedAt -> sound.add(buffer, bytes, sampleRate, channels); capturedAt }
            .createAudioDeviceModule()
        val factory = PeerConnectionFactory.builder().setAudioDeviceModule(adm)
            .setVideoEncoderFactory(DefaultVideoEncoderFactory(VideoFeeds.egl.eglBaseContext, true, true))
            .setVideoDecoderFactory(DefaultVideoDecoderFactory(VideoFeeds.egl.eglBaseContext))
            .createPeerConnectionFactory()
        val source = factory.createAudioSource(MediaConstraints())
        val track = factory.createAudioTrack("mic", source)
        return RtcConnection(app, factory, adm, sound, source, track, servers, video, screen, link).takeIf { it.ready }
            ?: run { track.dispose(); source.dispose(); factory.dispose(); adm.release(); null }
    }

    private companion object {
        @Volatile var initialized = false

        fun initialize(context: Context) {
            if (initialized) return
            synchronized(this) {
                if (initialized) return
                PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(context).createInitializationOptions())
                initialized = true
            }
        }
    }
}

private class RtcConnection(
    private val app: Context,
    private val factory: PeerConnectionFactory,
    private val adm: JavaAudioDeviceModule,
    private val phoneSound: SoundMix,
    private val source: AudioSource,
    private val track: AudioTrack,
    servers: List<IceServer>,
    /** The offer this side makes has a video stream. */
    private val offersVideo: Boolean,
    /** And with it a second one, for a shared screen. */
    private val offersScreen: Boolean,
    private val link: (Link) -> Unit,
) : Connection {
    private val config = PeerConnection.RTCConfiguration(servers.map(::iceServer)).apply {
        sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
    }
    /** Completed when the addresses are all gathered; a new one for each gathering (a restart gathers again). */
    @Volatile private var gathered = CompletableDeferred<Unit>()
    /** Whether it ever connected, for the log when it closes. */
    @Volatile private var connected = false

    /** What sends this side's picture; null in a call without a video stream. */
    @Volatile private var sender: RtpSender? = null
    private var capturer: CameraVideoCapturer? = null
    private var texture: SurfaceTextureHelper? = null
    private var cameraSource: VideoSource? = null
    private var cameraTrack: VideoTrack? = null
    /** What sends the microphone, and with it the phone's sound while sharing. */
    @Volatile private var voiceSender: RtpSender? = null
    /** What sends this phone's screen; null in a call without a stream for one. */
    @Volatile private var screenSender: RtpSender? = null
    private var capture: ScreenCapture? = null
    /** What their camera and their shared screen arrive on; null without the stream. */
    @Volatile private var theirCamera: VideoTrack? = null
    @Volatile private var theirScreen: VideoTrack? = null

    /** The connection; replaced only before anything is sent, when its first offer or answer had no addresses (see [firstDescription]). */
    @Volatile private var pc: PeerConnection? = newPc()

    /** A connection carrying the microphone, whose news counts only while it is the one in use. */
    private fun newPc(): PeerConnection? {
        val watch = Watch()
        return factory.createPeerConnection(config, watch)?.also {
            watch.of = it
            voiceSender = it.addTrack(track, listOf("gom"))
            sender = null
            screenSender = null
            theirCamera = null
            theirScreen = null
            if (offersVideo) {
                carry(videoStream(it))
                if (offersScreen) carryScreen(videoStream(it))
            }
        }
    }

    private fun videoStream(pc: PeerConnection): RtpTransceiver = pc.addTransceiver(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO,
        RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.SEND_RECV, listOf("gom")))

    private inner class Watch : PeerConnection.Observer {
        var of: PeerConnection? = null
        private val current get() = of != null && of === pc
        override fun onConnectionChange(state: PeerConnection.PeerConnectionState) {
            if (!current) return
            when (state) {
                PeerConnection.PeerConnectionState.CONNECTED -> { connected = true; logChosen("connected"); link(Link.CONNECTED) }
                PeerConnection.PeerConnectionState.DISCONNECTED -> { Log.i(CallLog.TAG, "down"); link(Link.DOWN) }
                PeerConnection.PeerConnectionState.FAILED -> { logChosen("failed"); link(Link.FAILED) }
                else -> Unit
            }
        }
        override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) {
            if (current && state == PeerConnection.IceGatheringState.COMPLETE) gathered.complete(Unit)
        }
        override fun onSignalingChange(state: PeerConnection.SignalingState) = Unit
        override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) = Unit
        override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit
        override fun onIceCandidate(candidate: IceCandidate) = Unit   // no trickle: every address goes in the offer or answer
        override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) = Unit
        override fun onAddStream(stream: MediaStream) = Unit
        override fun onRemoveStream(stream: MediaStream) = Unit
        override fun onDataChannel(channel: DataChannel) = Unit
        override fun onRenegotiationNeeded() = Unit
        // The other side's voice plays by itself; their pictures go to the call screen, each by its stream's place, never by the order
        // they arrive in.
        override fun onAddTrack(receiver: RtpReceiver, streams: Array<out MediaStream>) {
            if (current) showTheirs()
        }
    }

    val ready: Boolean get() = pc != null

    override val picture: Boolean get() = sender != null

    @Volatile override var onCameraLost: () -> Unit = {}

    override val screenSlot: Boolean get() = screenSender != null

    @Volatile override var onShareEnded: () -> Unit = {}

    /** The camera's own news: only a camera that is gone matters, and only while it is the one in use. */
    private inner class Lost : CameraVideoCapturer.CameraEventsHandler {
        var of: CameraVideoCapturer? = null
        private fun gone() { if (of != null && of === capturer) { Log.w(CallLog.TAG, "camera lost"); onCameraLost() } }
        override fun onCameraError(error: String?) = gone()
        override fun onCameraDisconnected() = gone()
        override fun onCameraFreezed(error: String?) = Unit
        override fun onCameraOpening(name: String?) = Unit
        override fun onFirstFrameAvailable() = Unit
        override fun onCameraClosed() = Unit
    }

    private fun showTheirs() = VideoFeeds.pictures.update { it.copy(theirs = theirCamera, screen = theirScreen) }

    /** This video stream sends and takes a camera's picture; what this camera gives, if it is on, goes on it. */
    private fun carry(slot: RtpTransceiver) {
        slot.direction = RtpTransceiver.RtpTransceiverDirection.SEND_RECV
        sender = slot.sender
        theirCamera = slot.receiver.track() as? VideoTrack
        cameraTrack?.let { slot.sender.setTrack(it, false) }
        showTheirs()
    }

    /** A shared screen's stream: theirs arrives on it, and this phone's goes out on it while shared. */
    private fun carryScreen(slot: RtpTransceiver) {
        slot.direction = RtpTransceiver.RtpTransceiverDirection.SEND_RECV
        screenSender = slot.sender
        theirScreen = slot.receiver.track() as? VideoTrack
        showTheirs()
    }

    override suspend fun camera(on: Boolean): Boolean {
        if (!on) { stopCamera(); return false }
        val sender = sender ?: return false
        if (app.checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) return false
        val cameras = Camera2Enumerator(app)
        val front = VideoFeeds.pictures.value.front
        val name = cameras.deviceNames.firstOrNull { cameras.isFrontFacing(it) == front } ?: cameras.deviceNames.firstOrNull() ?: return false
        return try {
            val news = Lost()
            val capture = cameras.createCapturer(name, news) ?: return false
            news.of = capture
            val helper = SurfaceTextureHelper.create("camera", VideoFeeds.egl.eglBaseContext)
            val source = factory.createVideoSource(false)
            capture.initialize(helper, app, source.capturerObserver)
            capture.startCapture(CallProtocol.VIDEO_WIDTH, CallProtocol.VIDEO_HEIGHT, FRAMES)
            val video = factory.createVideoTrack("camera", source)
            capturer = capture; texture = helper; cameraSource = source; cameraTrack = video
            sender.setTrack(video, false)
            limit(sender, if (this.capture == null) CallProtocol.VIDEO_MAX_BITRATE else CallProtocol.CAMERA_WHILE_SHARING)
            VideoFeeds.pictures.update { it.copy(mine = video, front = cameras.isFrontFacing(name), several = cameras.deviceNames.size > 1) }
            true
        } catch (e: RuntimeException) {   // another app holds the camera, or it will not start
            Log.w(CallLog.TAG, "camera not started: ${e.javaClass.simpleName}")
            stopCamera()
            false
        }
    }

    override fun flip() {
        capturer?.switchCamera(object : CameraVideoCapturer.CameraSwitchHandler {
            override fun onCameraSwitchDone(front: Boolean) { VideoFeeds.pictures.update { it.copy(front = front) } }
            override fun onCameraSwitchError(error: String?) { Log.w(CallLog.TAG, "camera not switched") }
        })
    }

    private fun stopCamera() {
        VideoFeeds.pictures.update { it.copy(mine = null) }
        sender?.setTrack(null, false)
        try { capturer?.stopCapture() } catch (_: InterruptedException) { Thread.currentThread().interrupt() }
        capturer?.dispose(); cameraTrack?.dispose(); cameraSource?.dispose(); texture?.dispose()
        capturer = null; cameraTrack = null; cameraSource = null; texture = null
    }

    override suspend fun share(grant: ScreenGrant): Boolean {
        val to = screenSender ?: return false
        endShare()
        return try {
            val started = ScreenCapture(app, factory, grant) { onShareEnded() }
            capture = started
            to.setTrack(started.track, false)
            // Sharp text first: the screen's size is kept and frames are dropped, as the page sends one.
            limit(to, CallProtocol.SCREEN_MAX_BITRATE, keepSize = true)
            sender?.let { limit(it, CallProtocol.CAMERA_WHILE_SHARING) }
            voiceSender?.let { limit(it, CallProtocol.SOUND_SHARING_BITRATE) }
            started.projection?.let { from -> phoneSound.share { rate, channels -> PhoneSound(from, rate, channels) } }
            true
        } catch (e: RuntimeException) {   // the leave was used or taken back, or the capture will not start
            Log.w(CallLog.TAG, "screen not shared: ${e.javaClass.simpleName}")
            endShare()
            false
        }
    }

    override suspend fun unshare() = endShare()

    private fun endShare() {
        val was = capture ?: return
        capture = null
        phoneSound.stop()
        screenSender?.setTrack(null, false)
        sender?.let { limit(it, CallProtocol.VIDEO_MAX_BITRATE) }
        voiceSender?.let { limit(it, null) }
        was.stop()
    }

    private fun limit(sender: RtpSender, bitsPerSecond: Int?, keepSize: Boolean = false) {
        val parameters = sender.parameters
        parameters.encodings.forEach { it.maxBitrateBps = bitsPerSecond }
        if (keepSize) parameters.degradationPreference = RtpParameters.DegradationPreference.MAINTAIN_RESOLUTION
        sender.parameters = parameters
    }

    override val waitingForAnswer: Boolean get() = pc?.signalingState() == PeerConnection.SignalingState.HAVE_LOCAL_OFFER
    override val stable: Boolean get() = pc?.signalingState() == PeerConnection.SignalingState.STABLE

    override suspend fun offer(restart: Boolean): String {
        if (restart) {   // mid-call: the connection in use restarts; with no network it has no addresses, and the call waits for one
            val pc = pc ?: return ""
            pc.restartIce()
            return local(pc, create { pc.createOffer(it, MediaConstraints()) })
        }
        return firstDescription { pc -> local(pc, create { pc.createOffer(it, MediaConstraints()) }) }
    }

    override suspend fun answer(offer: String): String {
        if (!taken("offer", offer)) return ""
        Log.i(CallLog.TAG, "offer there: ${CallLog.kinds(offer)}")
        val make: suspend (PeerConnection) -> String = { pc ->
            set { pc.setRemoteDescription(it, SessionDescription(SessionDescription.Type.OFFER, offer)) }
            // The offer's video streams, in its order. Taken once for a connection: WebRTC's list, asked for again, disposes the
            // handles it gave before, the tracks on the screen with them.
            if (sender == null) {
                val streams = pc.transceivers.filter { it.mediaType == MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO }
                streams.getOrNull(0)?.let(::carry)
                streams.getOrNull(1)?.let(::carryScreen)
            }
            local(pc, create { pc.createAnswer(it, MediaConstraints()) })
        }
        // A later answer is made on the connection in use, which a new one must never replace.
        val pc = pc ?: return ""
        return if (pc.localDescription != null) make(pc) else firstDescription(make)
    }

    /**
     * A call's first offer or answer, made by [make], with addresses in it, or "" when there is none to send ([withAddresses]). WebRTC
     * learns the phone's networks only once a connection starts gathering, a few milliseconds late, and a connection that gathered
     * before then has none and never gathers again. A new connection made a moment later, while the first still holds WebRTC's watch
     * on the networks, makes it again; the first then goes.
     */
    private suspend fun firstDescription(make: suspend (PeerConnection) -> String): String = withAddresses(ATTEMPTS, RETRY_MS,
        first = { pc?.let { make(it) }.orEmpty() },
        again = again@{ attempt ->
            if (closed) return@again null   // no new connection from a factory already disposed
            Log.i(CallLog.TAG, "no addresses yet, trying again ($attempt of $ATTEMPTS)")
            val old = pc
            pc = newPc()
            val made = pc?.let { make(it) }
            if (made != null) old?.dispose()
            made
        })

    override suspend fun accept(answer: String) {
        val pc = pc ?: return
        if (!taken("answer", answer)) return
        Log.i(CallLog.TAG, "answer there: ${CallLog.kinds(answer)}")
        set { pc.setRemoteDescription(it, SessionDescription(SessionDescription.Type.ANSWER, answer)) }
    }

    /** Only a call's description reaches WebRTC ([CallProtocol.videos]); another is left unread, and the call fails. */
    private fun taken(what: String, sdp: String): Boolean = (CallProtocol.videos(sdp) != null).also { if (!it) Log.w(CallLog.TAG, "$what there refused: not a call's streams") }

    override fun servers(list: List<IceServer>) {
        config.iceServers = list.map(::iceServer)
        pc?.setConfiguration(config)
    }

    // The microphone is emptied, not the track turned off: the phone's sound, mixed in after it, still goes while sharing.
    override fun mute(on: Boolean) { adm.setMicrophoneMute(on) }

    private var closed = false

    override fun close() {
        closed = true
        if (!connected) Log.i(CallLog.TAG, "closed before it connected")
        endShare()
        stopCamera()
        sender = null
        screenSender = null
        VideoFeeds.pictures.value = VideoFeeds.Pictures()
        val last = pc
        pc = null
        last?.dispose()
        track.dispose()
        source.dispose()
        factory.dispose()
        adm.release()
    }

    /** Sets this side's offer or answer, then waits for every address, or [CallProtocol.GATHER_MS]; a gathering left from before does not count. */
    private suspend fun local(pc: PeerConnection, description: SessionDescription?): String {
        if (description == null) return ""
        gathered = CompletableDeferred()
        set { pc.setLocalDescription(it, description) }
        val complete = withTimeoutOrNull(CallProtocol.GATHER_MS) { gathered.await() } != null
        if (closed) return ""   // hung up while gathering: the connection is disposed, and reading it would crash
        val sdp = pc.localDescription?.description.orEmpty()
        Log.i(CallLog.TAG, "${description.type.canonicalForm()} here: ${CallLog.kinds(sdp)}${if (complete) "" else " (still gathering after ${CallProtocol.GATHER_MS} ms)"}")
        return sdp
    }

    /** Writes which pair of addresses the connection uses, or tried last. */
    private fun logChosen(what: String) {
        pc?.getStats { report ->
            val stats = report.statsMap.mapValues { (_, s) -> CallLog.Stat(s.type, s.members) }
            Log.i(CallLog.TAG, "$what: ${CallLog.chosen(stats) ?: "no pair chosen"}")
        }
    }

    private suspend fun create(make: (SdpObserver) -> Unit): SessionDescription? = suspendCancellableCoroutine { k ->
        make(object : SdpObserver {
            override fun onCreateSuccess(d: SessionDescription) { if (k.isActive) k.resume(d) }
            override fun onCreateFailure(error: String?) { if (k.isActive) k.resume(null) }
            override fun onSetSuccess() = Unit
            override fun onSetFailure(error: String?) = Unit
        })
    }

    private suspend fun set(apply: (SdpObserver) -> Unit): Boolean = suspendCancellableCoroutine { k ->
        apply(object : SdpObserver {
            override fun onCreateSuccess(d: SessionDescription) = Unit
            override fun onCreateFailure(error: String?) = Unit
            override fun onSetSuccess() { if (k.isActive) k.resume(true) }
            override fun onSetFailure(error: String?) { if (k.isActive) k.resume(false) }
        })
    }

    private companion object {
        /** Tries at an offer or answer with addresses, and the wait between them (see [firstDescription]). */
        const val ATTEMPTS = 3
        const val RETRY_MS = 200L

        const val FRAMES = 30

        fun iceServer(s: IceServer): PeerConnection.IceServer = PeerConnection.IceServer.builder(s.urls)
            .apply { s.username?.let { setUsername(it) }; s.credential?.let { setPassword(it) } }
            .createIceServer()
    }
}

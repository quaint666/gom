package io.github.quaint666.gom.calls

import android.content.Context
import android.media.AudioAttributes
import android.util.Log
import java.nio.ByteBuffer
import kotlin.coroutines.resume
import kotlin.math.sqrt
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import org.webrtc.AudioTrack
import org.webrtc.DataChannel
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.MediaStreamTrack
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpParameters
import org.webrtc.RtpReceiver
import org.webrtc.RtpSender
import org.webrtc.RtpTransceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.VideoTrack
import org.webrtc.audio.JavaAudioDeviceModule

/**
 * A room's sound: one microphone, and a connection to each other person that carries it, as a call's voice does ([WebRtcMedia]:
 * the phone's own echo and noise removal, played on the voice-call stream). Sound only: a room has no camera (THR-10).
 */
class RoomRtc(context: Context) : RoomMedia {
    private val app = context.applicationContext

    override fun open(): RoomSound? {
        if (!CallService.hasMic(app)) return null
        WebRtcMedia.initialize(app)
        val voice = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
        // This side's loudness, for the ring round your own picture: read off the buffers as they are captured.
        val level = Level()
        // Idle until the screen is shared: then the phone's own sound goes into the microphone's buffers, never the room's voices.
        val sound = SoundMix()
        val adm = JavaAudioDeviceModule.builder(app)
            .setUseHardwareAcousticEchoCanceler(true)
            .setUseHardwareNoiseSuppressor(true)
            .setAudioAttributes(voice)
            // The loudness is read before the phone's sound is added: the ring is for this person's voice.
            .setAudioBufferCallback { buffer, _, channels, sampleRate, bytes, capturedAt ->
                level.take(buffer, bytes)
                sound.add(buffer, bytes, sampleRate, channels)
                capturedAt
            }
            .createAudioDeviceModule()
        // The only video is a shared screen, someone else's or this phone's.
        val factory = PeerConnectionFactory.builder().setAudioDeviceModule(adm)
            .setVideoEncoderFactory(DefaultVideoEncoderFactory(VideoFeeds.egl.eglBaseContext, true, true))
            .setVideoDecoderFactory(DefaultVideoDecoderFactory(VideoFeeds.egl.eglBaseContext))
            .createPeerConnectionFactory()
        val source = factory.createAudioSource(MediaConstraints())
        val track = factory.createAudioTrack("mic", source)
        return object : RoomSound {
            override fun link(servers: List<IceServer>, relayOnly: Boolean): RoomLink? = RtcLink.of(factory, track, servers, relayOnly)
            override fun mute(on: Boolean) { adm.setMicrophoneMute(on) }
            override suspend fun talking() = level.now > RoomTimes.TALKING
            private var capture: ScreenCapture? = null
            override fun share(grant: ScreenGrant, ended: () -> Unit): Any? {
                unshare()
                return try {
                    val started = ScreenCapture(app, factory, grant, ended)
                    capture = started
                    started.projection?.let { from -> sound.share { rate, channels -> PhoneSound(from, rate, channels) } }
                    started.track
                } catch (e: RuntimeException) {   // the leave was used or taken back, or the capture will not start
                    Log.w(CallLog.TAG, "screen not shared: ${e.javaClass.simpleName}")
                    null
                }
            }
            override fun unshare() {
                sound.stop()
                capture?.stop()
                capture = null
            }
            override fun close() {
                unshare()
                track.dispose()
                source.dispose()
                factory.dispose()
                adm.release()
            }
        }
    }

    /** The root mean square of the last buffer of 16-bit samples, 0 to 1. */
    private class Level {
        @Volatile var now = 0.0

        fun take(bytes: ByteBuffer, size: Int) {
            var sum = 0.0
            val samples = size / 2
            for (i in 0 until samples) {
                val s = ((bytes.get(2 * i + 1).toInt() shl 8) or (bytes.get(2 * i).toInt() and 0xff)).toShort() / 32768.0
                sum += s * s
            }
            now = if (samples == 0) 0.0 else sqrt(sum / samples)
        }
    }
}

private class RtcLink private constructor(private val config: PeerConnection.RTCConfiguration) : RoomLink, PeerConnection.Observer {
    private lateinit var pc: PeerConnection
    private var closed = false
    /** Where the voice and this phone's screen go out; the second once the connection has its video slot. */
    private var voice: RtpSender? = null
    private var picture: RtpSender? = null
    private var shared: VideoTrack? = null
    private var most = 0
    @Volatile private var gathered = CompletableDeferred<Unit>()
    @Volatile override var onChange: () -> Unit = {}
    @Volatile override var connected = false
        private set

    override val waitingForAnswer: Boolean get() = !closed && pc.signalingState() == PeerConnection.SignalingState.HAVE_LOCAL_OFFER

    @Volatile override var screen: Any? = null
        private set

    override suspend fun offer(restart: Boolean): String {
        if (closed) return ""
        // The offer carries a slot for their screen, so that sharing later needs no new offer.
        if (screen == null) pc.addTransceiver(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO,
            RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.SEND_RECV))?.let { carry(it) }
        if (restart) pc.restartIce()
        return local(create { pc.createOffer(it, MediaConstraints()) })
    }

    override suspend fun answer(offer: String): String {
        if (closed || CallProtocol.videos(offer) == null) return ""   // sound, and at most a screen's slot
        if (!set { pc.setRemoteDescription(it, SessionDescription(SessionDescription.Type.OFFER, offer)) } || closed) return ""
        // Taken once: WebRTC's list, asked for again, disposes the handles it gave before.
        if (screen == null) pc.transceivers.firstOrNull { it.mediaType == MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO }?.let {
            it.direction = RtpTransceiver.RtpTransceiverDirection.SEND_RECV
            carry(it)
        }
        return local(create { pc.createAnswer(it, MediaConstraints()) })
    }

    override suspend fun accept(answer: String) {
        if (closed || CallProtocol.videos(answer) == null) return
        set { pc.setRemoteDescription(it, SessionDescription(SessionDescription.Type.ANSWER, answer)) }
    }

    private fun carry(slot: RtpTransceiver) {
        screen = slot.receiver.track() as? VideoTrack
        picture = slot.sender
        put()
    }

    override fun share(screen: Any?, bitsPerSecond: Int) {
        if (closed) return
        shared = screen as? VideoTrack
        most = bitsPerSecond
        put()
    }

    private fun put() {
        val to = picture ?: return
        val on = shared
        to.setTrack(on, false)
        // Sharp text first, and the phone's sound at a music's rate, as a call's share is sent.
        if (on != null) limit(to, most, keepSize = true)
        voice?.let { limit(it, if (on != null) CallProtocol.SOUND_SHARING_BITRATE else null) }
    }

    private fun limit(sender: RtpSender, bitsPerSecond: Int?, keepSize: Boolean = false) {
        val parameters = sender.parameters
        parameters.encodings.forEach { it.maxBitrateBps = bitsPerSecond }
        if (keepSize) parameters.degradationPreference = RtpParameters.DegradationPreference.MAINTAIN_RESOLUTION
        sender.parameters = parameters
    }

    override fun servers(list: List<IceServer>) {
        if (closed) return
        config.iceServers = list.map(::iceServer)
        pc.setConfiguration(config)
    }

    override suspend fun talking(): Boolean {
        if (closed || !connected) return false
        return suspendCancellableCoroutine { k ->
            pc.getStats { report ->
                val loud = report.statsMap.values.any {
                    it.type == "inbound-rtp" && (it.members["audioLevel"] as? Double ?: 0.0) > RoomTimes.TALKING
                }
                if (k.isActive) k.resume(loud)
            }
        }
    }

    override fun close() {
        if (closed) return
        closed = true
        connected = false
        pc.dispose()
    }

    /** Sets this side's offer or answer, then waits for every address, or [CallProtocol.GATHER_MS]. */
    private suspend fun local(description: SessionDescription?): String {
        if (description == null || closed) return ""
        gathered = CompletableDeferred()
        if (!set { pc.setLocalDescription(it, description) }) return ""
        withTimeoutOrNull(CallProtocol.GATHER_MS) { gathered.await() }
        return if (closed) "" else pc.localDescription?.description.orEmpty()
    }

    override fun onConnectionChange(state: PeerConnection.PeerConnectionState) {
        connected = state == PeerConnection.PeerConnectionState.CONNECTED
        Log.i(CallLog.TAG, "room link ${state.name.lowercase()}")
        onChange()
    }
    override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) {
        if (state == PeerConnection.IceGatheringState.COMPLETE) gathered.complete(Unit)
    }
    override fun onSignalingChange(state: PeerConnection.SignalingState) = Unit
    override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) = Unit
    override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit
    override fun onIceCandidate(candidate: IceCandidate) = Unit
    override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) = Unit
    override fun onAddStream(stream: MediaStream) = Unit
    override fun onRemoveStream(stream: MediaStream) = Unit
    override fun onDataChannel(channel: DataChannel) = Unit
    override fun onRenegotiationNeeded() = Unit
    override fun onAddTrack(receiver: RtpReceiver, streams: Array<out MediaStream>) = Unit   // their voice plays by itself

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

    companion object {
        fun of(factory: PeerConnectionFactory, track: AudioTrack, servers: List<IceServer>, relayOnly: Boolean): RtcLink? {
            val config = PeerConnection.RTCConfiguration(servers.map(::iceServer)).apply {
                sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
                if (relayOnly) iceTransportsType = PeerConnection.IceTransportsType.RELAY
            }
            val link = RtcLink(config)
            link.pc = factory.createPeerConnection(config, link) ?: return null
            link.voice = link.pc.addTrack(track, listOf("gom"))
            return link
        }

        private fun iceServer(s: IceServer): PeerConnection.IceServer = PeerConnection.IceServer.builder(s.urls)
            .apply { s.username?.let { setUsername(it) }; s.credential?.let { setPassword(it) } }
            .createIceServer()
    }
}

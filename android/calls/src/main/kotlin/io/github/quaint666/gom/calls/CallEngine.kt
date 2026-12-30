package io.github.quaint666.gom.calls

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** How the connection is doing, as WebRTC reports it. */
enum class Link { CONNECTED, DOWN, FAILED }

/** One call's connection with the microphone on it (6d: WebRTC). Its offers and answers carry every address (no trickle). */
interface Connection {
    /** A new offer, every address gathered or what there is after [CallProtocol.GATHER_MS]; [restart] gathers them all again. */
    suspend fun offer(restart: Boolean = false): String
    /** Takes the other side's offer and gives this side's answer. */
    suspend fun answer(offer: String): String
    /** Takes the other side's answer to this side's offer. */
    suspend fun accept(answer: String)
    /** Whether an offer of this side's waits for its answer, and whether nothing is in flight (only then may a restart begin). */
    val waitingForAnswer: Boolean
    val stable: Boolean
    /** Fresh relay logins for the connection (a long call). */
    fun servers(list: List<IceServer>)
    fun mute(on: Boolean)
    /** The connection has a stream for cameras: made with its offer, or found in the other side's. */
    val picture: Boolean
    /** Told when the camera stops by itself: taken by another app, or broken. */
    var onCameraLost: () -> Unit
    /** Your camera on or off in that stream; false when it cannot be had. */
    suspend fun camera(on: Boolean): Boolean
    /** Front camera or back. */
    fun flip()
    /** The call has a stream to send this phone's screen on (section 2f). */
    val screenSlot: Boolean
    /** Told when Android ends the capture by itself: a locked screen, or the status bar's chip. */
    var onShareEnded: () -> Unit
    /** This phone's screen on that stream; false when it cannot be captured. */
    suspend fun share(grant: ScreenGrant): Boolean
    suspend fun unshare()
    fun close()
}

/** Android's leave to capture the screen, as its question gave it; only the connection looks inside. */
class ScreenGrant(val data: Any)

/**
 * Opens a call's connection, or null when the microphone cannot be had. [video] makes a video stream for the cameras with the offer,
 * and [screen] with it a second one for a shared screen (the caller's side; the person called takes theirs from the offer). [link]
 * hears how the connection is doing.
 */
fun interface Media {
    fun open(servers: List<IceServer>, video: Boolean, screen: Boolean, link: (Link) -> Unit): Connection?
}

enum class Phase { OUTGOING, INCOMING, CONNECTING, ACTIVE, ENDED }

/** How a call ended, for the one reading it; [problem]s stay until closed, the others close after [CallProtocol.ENDED_MS]. */
sealed interface Ending {
    val problem: Boolean get() = false

    data class Talked(val seconds: Long) : Ending
    data object Ended : Ending
    data object NoAnswer : Ending
    data object DeclinedByThem : Ending
    data object Busy : Ending
    data object AnsweredElsewhere : Ending
    data object Failed : Ending
    data object NeedMic : Ending { override val problem get() = true }
    /** The server refused (its error code; null when there was no answer at all). */
    data class Refused(val error: String?) : Ending { override val problem get() = true }
}

data class Peer(val name: String, val avatar: String? = null)

/** What the call screens and the notification show. Null when there is no call. */
data class CallView(
    val id: String?,
    val conversation: String,
    val peer: Peer,
    val mine: Boolean,
    val phase: Phase,
    /** The caller's phone rings out (the other side's phone is ringing). */
    val ringing: Boolean = false,
    val muted: Boolean = false,
    val connectedAt: Long? = null,
    /** When the connection went down, while it is down ("reconnecting"). */
    val downSince: Long? = null,
    val ending: Ending? = null,
    /** It rang, or was started, as a video call. */
    val videoCall: Boolean = false,
    /** Whether the call can carry a picture; null until that is known. */
    val video: Boolean? = null,
    /** You want your camera on (it may be paused, the screen gone); theirs is on. */
    val camera: Boolean = false,
    val peerCamera: Boolean = false,
    /** They are sharing their screen: the second video stream holds it (nothing on that stream is shown otherwise). */
    val peerScreen: Boolean = false,
    /** The camera was refused or could not be opened. */
    val cameraRefused: Boolean = false,
    /** The camera stopped by itself. */
    val cameraStopped: Boolean = false,
    /** Whether this call can carry your screen; null until that is known. */
    val screenPossible: Boolean? = null,
    /** You are sharing: from the leave given until it stops. */
    val sharing: Boolean = false,
    /** Why your last try did not go through: the server's error, "network" or "capture_failed". */
    val screenProblem: String? = null,
)

/** Their shared screen is shown, so a phone may be turned sideways to watch it (section 2f). */
val CallView.turnable: Boolean get() = peerScreen && phase != Phase.INCOMING && phase != Phase.ENDED

/**
 * One call at a time, as the page's `createCalls` (`Scripts/calls/call.tsx`) runs it, without its screen: the call steps with the
 * server, the connection, keeping it alive, restarting it after a network change (the caller only), and renewing relay logins.
 * Everything runs on [scope]'s thread; [now] is in milliseconds.
 */
class CallEngine(
    private val server: CallServer,
    private val media: Media,
    private val scope: CoroutineScope,
    private val now: () -> Long,
    private val newId: () -> String,
) {
    private val state = MutableStateFlow<CallView?>(null)
    val view: StateFlow<CallView?> = state

    private companion object {
        /** [Current.offered] for an offer that never left. */
        const val LOST = -1L
    }

    private class Current(var view: CallView) {
        var connection: Connection? = null
        val jobs = mutableListOf<Job>()
        /** Hung up before the server gave the call its id: hung up as soon as it does. */
        var cancelled = false
        var rev = 0
        /** When a restart's offer went out, [LOST] when it could not be sent; null before the first. */
        var offered: Long? = null
        /** Takes the note about what did not work off the screen. */
        var note: Job? = null
        /** Looks for a restart's answer until it is taken. */
        var chase: Job? = null
        var ringSeconds = 0L
        var answered = false
        var paused = false
        var filming = false
        /** What the server was last told of this camera. */
        var told = false
        /** Camera changes run one at a time, so a quick off and on cannot leave two cameras open. */
        val camera = Mutex()
        /** Screen changes too, so a stop never overtakes the start before it. */
        val screen = Mutex()
    }

    private var cur: Current? = null
    /** Calls heard to have ended before they were known here: a decline faster than the start's answer, or a caller who gave up as it began to ring. */
    private val endedEarly = mutableMapOf<String, String>()

    private fun live(c: Current?): Boolean = c != null && c === cur && c.view.phase != Phase.ENDED

    private fun show(c: Current, change: (CallView) -> CallView) {
        c.view = change(c.view)
        if (c === cur) state.value = c.view
    }

    private fun later(c: Current, ms: Long, block: suspend () -> Unit) {
        c.jobs += scope.launch { delay(ms); if (c === cur) block() }
    }

    /** A note about what did not work goes by itself after [CallProtocol.NOTE_MS]; a new one starts the time again. */
    private fun fades(c: Current) {
        c.note?.cancel()
        c.note = scope.launch {
            delay(CallProtocol.NOTE_MS)
            if (live(c)) show(c) { it.copy(cameraRefused = false, cameraStopped = false, screenProblem = null) }
        }.also { c.jobs += it }
    }

    /** Lets go of the connection, the microphone and the timers. */
    private fun release(c: Current) {
        for (j in c.jobs) j.cancel()
        c.jobs.clear()
        c.connection?.close()
        c.connection = null
    }

    /** The call is over here: says how, then closes (by itself, or when closed if it needs reading). Null closes at once. */
    private fun finish(c: Current, ending: Ending?) {
        if (c !== cur || c.view.phase == Phase.ENDED) return
        release(c)
        if (ending == null) { cur = null; state.value = null; return }
        show(c) { it.copy(phase = Phase.ENDED, ending = ending, downSince = null, ringing = false, sharing = false) }
        if (!ending.problem) later(c, CallProtocol.ENDED_MS) { close() }
    }

    /** Closes the ended call's screen. */
    fun close() {
        val c = cur ?: return
        release(c)
        cur = null
        state.value = null
    }

    /** What the server's outcome means to this side. The person called hears nothing of a call that never rang through. */
    private fun endingOf(c: Current, outcome: String): Ending? {
        c.view.connectedAt?.let { return Ending.Talked((now() - it + 500) / 1000) }
        if (outcome == "failed") return Ending.Failed
        if (!c.view.mine) return null
        return when (outcome) {
            "missed" -> Ending.NoAnswer
            "declined" -> Ending.DeclinedByThem
            "busy" -> Ending.Busy
            else -> Ending.Ended
        }
    }

    /** Makes the camera match what is wanted now, and tells the server once the call is answered. */
    private fun film(c: Current) {
        scope.launch {
            c.camera.withLock {
                val connection = c.connection
                if (!live(c) || connection == null || !connection.picture) return@withLock
                val want = c.view.camera && !c.paused
                if (want != c.filming) {
                    c.filming = connection.camera(want) && want
                    if (want && !c.filming) { show(c) { it.copy(camera = false, cameraRefused = true) }; fades(c) }
                }
                val id = c.view.id
                if (c.answered && id != null && c.filming != c.told && live(c)) { c.told = c.filming; server.camera(id, c.filming) }
            }
        }
    }

    /** Whether the call can carry a picture is known now: without, no camera is wanted. */
    private fun possible(c: Current, yes: Boolean) {
        show(c) { it.copy(video = yes, camera = it.camera && yes) }
        if (yes) film(c)
    }

    private fun connect(c: Current, servers: List<IceServer>, video: Boolean, screen: Boolean): Connection? {
        val connection = media.open(servers, video, screen) { link -> scope.launch { onLink(c, link) } } ?: return null
        c.connection = connection
        if (c.view.muted) connection.mute(true)   // tapped before there was a connection
        connection.onCameraLost = { scope.launch { lost(c) } }
        connection.onShareEnded = { scope.launch { if (c === cur) stopShare() } }
        return connection
    }

    private fun lost(c: Current) {
        if (!live(c) || !c.view.camera) return
        show(c) { it.copy(camera = false, cameraStopped = true) }
        fades(c)
        film(c)
    }

    private fun onLink(c: Current, link: Link) {
        if (!live(c)) return
        when {
            link == Link.CONNECTED -> {
                if (c.view.phase != Phase.ACTIVE) show(c) { it.copy(phase = Phase.ACTIVE, connectedAt = it.connectedAt ?: now(), downSince = null) }
                else show(c) { it.copy(downSince = null) }
            }
            c.view.phase == Phase.ACTIVE -> {
                if (c.view.downSince != null) return
                show(c) { it.copy(downSince = now()) }
                later(c, CallProtocol.RECONNECT_AFTER_MS) { down(c) }
            }
            link == Link.FAILED -> {
                c.view.id?.let { id -> scope.launch { server.hangUp(id) } }
                finish(c, Ending.Failed)
            }
        }
    }

    /** Still down: the caller restarts the connection (only the caller, so the two never offer at once), and either gives up. */
    private suspend fun down(c: Current) {
        val since = c.view.downSince
        if (!live(c) || since == null) return
        if (now() - since >= CallProtocol.GIVE_UP_MS) {
            c.view.id?.let { server.hangUp(it) }
            finish(c, Ending.Failed)
            return
        }
        if (c.view.mine) scope.launch { restart(c) }
        later(c, CallProtocol.RECONNECT_EVERY_MS) { down(c) }
    }

    /** A new offer that gathers every address again (an ICE restart), sent through the server; the answer comes as a frame. */
    private suspend fun restart(c: Current) {
        val connection = c.connection
        val id = c.view.id
        if (!live(c) || connection == null || id == null) return
        if (!connection.stable && !(connection.waitingForAnswer && offerLost(c))) return
        c.offered = now()
        chase(c)
        val offer = connection.offer(restart = true)
        if (live(c) && server.sdp(id, "offer", offer) is Reply.Failed) c.offered = LOST
    }

    /**
     * A restart is not over until its answer is in, also when this side is connected again: the offer may never have arrived, and the
     * other side is then still down. Looks again every [CallProtocol.RECONNECT_EVERY_MS] until the answer is taken.
     */
    private fun chase(c: Current) {
        if (c.chase?.isActive == true) return
        c.chase = scope.launch {
            do {
                delay(CallProtocol.RECONNECT_EVERY_MS)
                if (!live(c) || c.connection?.waitingForAnswer != true) break
                restart(c)
            } while (true)
        }.also { c.jobs += it }
    }

    /** Whether the restart's offer still waiting will get no answer: it never left, or none has come in [CallProtocol.ANSWER_WAIT_MS]. */
    private fun offerLost(c: Current): Boolean = c.offered.let { it != null && (it == LOST || now() - it >= CallProtocol.ANSWER_WAIT_MS) }

    /** A mid-call offer (the caller restarted) is answered; an answer (to my restart) is taken. Older ones are ignored. */
    private suspend fun renegotiate(c: Current, d: Description) {
        val connection = c.connection
        val id = c.view.id
        if (!live(c) || connection == null || id == null || d.rev <= c.rev) return
        c.rev = d.rev
        if (d.type == "answer") {
            if (c.view.mine && connection.waitingForAnswer) connection.accept(d.sdp)
            return
        }
        if (c.view.mine) return
        val answer = connection.answer(d.sdp)
        if (live(c)) server.sdp(id, "answer", answer)
    }

    /** Fresh relay logins before the old ones run out (decision 22); the caller restarts once the other side has surely renewed. */
    private fun renewLater(c: Current, seconds: Long) {
        if (seconds > 0) later(c, CallProtocol.renewAfterMs(seconds)) { renew(c) }
    }

    private suspend fun renew(c: Current) {
        val id = c.view.id
        if (!live(c) || id == null || c.connection == null) return
        val servers = server.servers(call = id)
        if (!live(c)) return
        if (servers !is Reply.Ok) { later(c, CallProtocol.RENEW_RETRY_MS) { renew(c) }; return }
        c.connection?.servers(servers.data.iceServers)
        renewLater(c, servers.data.seconds)
        if (c.view.mine) later(c, (c.ringSeconds + CallProtocol.RESTART_AFTER_RING_S) * 1000) { restart(c) }
    }

    private fun keepAlive(c: Current, seconds: Long) {
        val every = maxOf(1, seconds) * 1000
        c.jobs += scope.launch {
            while (true) {
                delay(every)
                if (!live(c)) return@launch
                val id = c.view.id ?: continue
                val r = server.alive(id)
                if (r is Reply.Failed && r.error == "call_ended") finish(c, endingOf(c, "completed"))
            }
        }
    }

    private fun begin(c: Current) {
        cur = c
        state.value = c.view
    }

    /** Calls the friend of this one-to-one chat. Does nothing while a call is on; one that has ended gives way ("Call back"). */
    fun start(conversation: String, peer: Peer, video: Boolean = false) {
        cur?.let { if (it.view.phase != Phase.ENDED) return; release(it) }
        val c = Current(CallView(null, conversation, peer, mine = true, phase = Phase.OUTGOING, videoCall = video, camera = video))
        begin(c)
        scope.launch { dial(c) }
    }

    private suspend fun dial(c: Current) {
        val servers = server.servers(conversation = c.view.conversation)
        if (!live(c)) return
        if (servers !is Reply.Ok) { finish(c, Ending.Refused((servers as Reply.Failed).error)); return }
        val connection = connect(c, servers.data.iceServers, servers.data.video, servers.data.screen) ?: run { finish(c, Ending.NeedMic); return }
        renewLater(c, servers.data.seconds)
        possible(c, servers.data.video)
        show(c) { it.copy(screenPossible = servers.data.screen && connection.screenSlot) }
        val offer = connection.offer()
        if (!live(c)) return
        if (offer.isEmpty()) { finish(c, Ending.Failed); return }   // no addresses to offer (CAL-10)
        // Once the start is on its way it is followed to its answer also when [scope] ends: the service stops soon after a
        // hang up, and a call given up before it had an id would then ring the other side until the server gave it up.
        withContext(NonCancellable) {
            val clientId = newId()
            suspend fun send() = server.start(c.view.conversation, clientId, offer, c.view.videoCall && servers.data.video)
            var started = send()
            // The reply may be what was lost: the same start again is the same call, so they are not left ringing for nobody.
            if (unanswered(started)) started = send()
            if (started !is Reply.Ok) {
                if (live(c)) refused(c, started as Reply.Failed)
                return@withContext
            }
            val call = started.data
            if (c.cancelled || !live(c)) { server.hangUp(call.id); return@withContext }
            show(c) { it.copy(id = call.id) }
            c.ringSeconds = call.ringSeconds
            val early = endedEarly.remove(call.id)
            if (call.state == "ended" || early != null) { finish(c, endingOf(c, call.outcome ?: early ?: "failed")); return@withContext }
            show(c) { it.copy(ringing = true) }
            keepAlive(c, call.aliveSeconds)
        }
    }

    /** No answer at all came back: the request may or may not have arrived. */
    private fun unanswered(r: Reply<*>): Boolean = r is Reply.Failed && r.error == null && r.status == 0

    /** A start the server refused. When they were calling at the same moment, this call gives way and theirs rings here. */
    private suspend fun refused(c: Current, why: Reply.Failed) {
        val theirs = why.id.takeIf { why.error == "call_waiting" }
        val info = theirs?.let { (server.get(it) as? Reply.Ok)?.data }
        if (!live(c)) return
        if (info == null || info.state != "ringing") { finish(c, Ending.Refused(why.error)); return }
        release(c)
        cur = null
        ringing(info.id, info.conversation, Peer(info.callerName, info.callerAvatar), info.ringSeconds, info.video)
    }

    /**
     * A call ringing for this person (from a push, or the socket). Ignored while another call is on (the server made it busy), and
     * when it was already heard to have ended; an ending still shown gives way. It stops ringing by itself after [ringSeconds] and a
     * little, since the push that says so may never come. False when it was ignored.
     */
    fun ringing(id: String, conversation: String, peer: Peer, ringSeconds: Long, video: Boolean = false): Boolean {
        cur?.let { if (it.view.phase != Phase.ENDED) return false }
        if (endedEarly.remove(id) != null) return false
        cur?.let(::release)
        val c = Current(CallView(id, conversation, peer, mine = false, phase = Phase.INCOMING, videoCall = video, camera = video))
        c.ringSeconds = ringSeconds
        begin(c)
        later(c, ringSeconds * 1000 + CallProtocol.RING_SLACK_MS) { if (c.view.phase == Phase.INCOMING) finish(c, null) }
        return true
    }

    /** Answers the call ringing here. */
    fun answer() {
        val c = cur ?: return
        if (!live(c) || c.view.phase != Phase.INCOMING) return
        show(c) { it.copy(phase = Phase.CONNECTING) }
        scope.launch { pickUp(c) }
    }

    private suspend fun pickUp(c: Current) {
        val id = c.view.id ?: return
        val servers = server.servers(call = id)
        val info = server.get(id)
        if (!live(c)) return
        if (servers !is Reply.Ok) { finish(c, Ending.Refused((servers as Reply.Failed).error)); return }
        if (info !is Reply.Ok) { finish(c, Ending.Refused((info as Reply.Failed).error)); return }
        val offer = info.data.offer ?: run { finish(c, if (info.data.state == "ended") null else Ending.Failed); return }
        c.ringSeconds = info.data.ringSeconds
        val connection = connect(c, servers.data.iceServers, video = false, screen = false) ?: run { server.decline(id); finish(c, Ending.NeedMic); return }
        renewLater(c, servers.data.seconds)
        val answer = connection.answer(offer)
        if (!live(c)) return
        // No addresses to answer with (CAL-10). Not declined: another of the person's devices may still answer.
        if (answer.isEmpty()) { finish(c, Ending.Failed); return }
        show(c) { it.copy(peerCamera = info.data.peerCamera, peerScreen = info.data.peerScreen, screenPossible = servers.data.screen && connection.screenSlot) }
        possible(c, connection.picture)
        deadline(c)
        when (val accepted = server.accept(id, answer)) {
            is Reply.Ok -> { keepAlive(c, accepted.data.aliveSeconds); c.answered = true; film(c) }
            // The answer may have arrived with its reply lost: the caller would then be connecting to nobody.
            is Reply.Failed -> if (unanswered(accepted)) { server.hangUp(id); finish(c, Ending.Refused(null)) } else if (live(c)) when (accepted.error) {
                "call_answered" -> finish(c, Ending.AnsweredElsewhere)
                "call_ended" -> finish(c, null)
                else -> finish(c, Ending.Refused(accepted.error))
            }
        }
    }

    /** Answered: the connection has [CallProtocol.CONNECT_MS] to come up, else the call ends as one that could not connect. */
    private fun deadline(c: Current) {
        later(c, CallProtocol.CONNECT_MS) {
            if (c.view.phase != Phase.CONNECTING) return@later
            c.view.id?.let { server.hangUp(it) }
            finish(c, Ending.Failed)
        }
    }

    /** Ends the call from this side: declines one ringing here, gives up one ringing out, hangs up one in progress. */
    fun hangUp() {
        val c = cur ?: return
        if (!live(c)) return
        val id = c.view.id
        if (c.view.phase == Phase.INCOMING) {
            if (id != null) scope.launch { server.decline(id) }
            finish(c, null)
            return
        }
        if (id == null) c.cancelled = true else scope.launch { server.hangUp(id) }
        finish(c, endingOf(c, "completed"))
    }

    /** Your camera on or off; while it rings, whether answering films. */
    fun camera(on: Boolean) {
        val c = cur ?: return
        if (!live(c) || c.view.video == false) return
        show(c) { it.copy(camera = on, cameraRefused = if (on) false else it.cameraRefused, cameraStopped = if (on) false else it.cameraStopped) }
        film(c)
    }

    /** The call screen is gone (not floating): the camera stops until it is back. */
    fun pause(on: Boolean) {
        val c = cur ?: return
        if (!live(c) || c.paused == on) return
        c.paused = on
        film(c)
    }

    fun flip() {
        val c = cur ?: return
        if (live(c) && c.filming) c.connection?.flip()
    }

    /** Shares this phone's screen, with Android's leave for it: only in an answered call that can carry it, while they do not share. */
    fun share(grant: ScreenGrant) {
        val c = cur ?: return
        if (!live(c) || !c.answered || !c.view.shareable) return
        show(c) { it.copy(sharing = true, screenProblem = null) }
        scope.launch { c.screen.withLock { send(c, grant) } }
    }

    /** Claims the turn and only then captures, as the page does (`screen.ts`); a try that does not go through gives the turn back. */
    private suspend fun send(c: Current, grant: ScreenGrant) {
        val connection = c.connection
        val id = c.view.id
        if (!live(c) || !c.view.sharing || connection == null || id == null) return
        val claim = server.screen(id, true)
        if (!live(c) || !c.view.sharing) return   // stopped meanwhile: what stopped it tells the server next
        if (claim is Reply.Failed) {
            show(c) { it.copy(sharing = false, screenProblem = claim.error ?: "network") }
            fades(c)
            // Unless the turn is someone else's, the server may have heard: give it back.
            if (claim.error != "screen_taken") server.screen(id, false)
            return
        }
        if (!connection.share(grant)) {
            show(c) { it.copy(sharing = false, screenProblem = "capture_failed") }
            fades(c)
            server.screen(id, false)
        }
    }

    fun stopShare() {
        val c = cur ?: return
        if (!live(c) || !c.view.sharing) return
        show(c) { it.copy(sharing = false) }
        scope.launch {
            c.screen.withLock {
                c.connection?.unshare()
                c.view.id?.let { server.screen(it, false) }
            }
        }
    }

    /** The server may have forgotten who is sharing (it restarted): says so again, and stops if the other side has the turn. */
    private fun claimAgain(c: Current) {
        scope.launch {
            c.screen.withLock {
                val id = c.view.id
                if (!live(c) || !c.view.sharing || id == null) return@withLock
                val claim = server.screen(id, true)
                if ((claim as? Reply.Failed)?.error != "screen_taken" || !live(c) || !c.view.sharing) return@withLock
                stopShare()
                show(c) { it.copy(screenProblem = "screen_taken") }
                fades(c)
            }
        }
    }

    fun mute(on: Boolean) {
        val c = cur ?: return
        if (!live(c)) return
        c.connection?.mute(on)
        show(c) { it.copy(muted = on) }
    }

    /** A call frame from the socket. */
    fun frame(f: Frame) {
        val c = cur
        if (f is Frame.Incoming) return   // a second call: the server makes it busy; a first one comes by push
        if (c == null || c.view.id != f.id) {
            if (f is Frame.Ended && c != null && c.view.mine && c.view.id == null) endedEarly[f.id] = f.outcome
            return
        }
        when (f) {
            is Frame.Accepted -> {
                val connection = c.connection
                if (!c.view.mine || !live(c) || connection == null || c.view.phase != Phase.OUTGOING) return
                show(c) { it.copy(phase = Phase.CONNECTING, ringing = false) }
                deadline(c)
                scope.launch { connection.accept(f.sdp) }
                c.answered = true
                film(c)
            }
            is Frame.Camera -> show(c) { it.copy(peerCamera = f.on) }
            is Frame.Screen -> show(c) { it.copy(peerScreen = f.on, screenProblem = it.screenProblem.takeUnless { p -> !f.on && p == "screen_taken" }) }
            is Frame.Sdp -> scope.launch { renegotiate(c, f.description) }
            is Frame.AnsweredElsewhere -> if (c.view.phase == Phase.INCOMING) finish(c, null)
            is Frame.Ended -> finish(c, endingOf(c, f.outcome))
            is Frame.Incoming -> Unit
        }
    }

    /** The call ended on the server (a push said so; the socket may be down). Kept for a call not shown yet. */
    fun ended(id: String, outcome: String) {
        if (cur?.view?.id != id) endedEarly[id] = outcome
        frame(Frame.Ended(id, outcome))
    }

    /**
     * The socket came back: what happened while it was away is asked for (an answer, a mid-call offer, the end), as the server keeps
     * the newest of each for a device that missed its frame.
     */
    fun resync() {
        val c = cur ?: return
        val id = c.view.id ?: return
        if (!live(c)) return
        scope.launch {
            val info = (server.get(id) as? Reply.Ok)?.data ?: return@launch
            if (!live(c)) return@launch
            show(c) { it.copy(peerCamera = info.peerCamera, peerScreen = info.peerScreen) }
            if (info.state != "ended") {
                claimAgain(c)
                // The server keeps the camera in memory only, and a restart forgets it: said again.
                if (c.told) { c.told = false; film(c) }
            }
            // No offer kept there: after a restart the server numbers them from 1 again, so the old count no longer says which is newer.
            if (info.state == "active" && info.sdp == null) c.rev = 0
            when {
                info.state == "ended" -> finish(c, endingOf(c, info.outcome ?: "completed"))
                c.view.mine && c.view.phase == Phase.OUTGOING && info.answer != null -> frame(Frame.Accepted(id, info.answer))
                info.sdp != null -> renegotiate(c, info.sdp)
            }
        }
    }
}

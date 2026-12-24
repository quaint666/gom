package io.github.quaint666.gom.calls

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope

/** The app's call engine with everything outside it faked: the server, the connection and the clock. */

/** Records each step and answers as told. */
internal class FakeServer : CallServer {
    val asked = mutableListOf<String>()
    var servers: Reply<Servers> = Reply.Ok(Servers(listOf(IceServer(listOf("stun:s.example"))), relay = false, seconds = 10_800))
    var start: Reply<CallInfo>? = null
    /** How many of the next starts get no answer back (a lost reply). */
    var startLost = 0
    /** Holds the start's answer until completed (a slow server). */
    var startGate: CompletableDeferred<Unit>? = null
    var get: Reply<CallInfo>? = null
    var accept: Reply<CallInfo>? = null
    var alive: Reply<Unit> = Reply.Ok(Unit)
    var screen: Reply<Unit> = Reply.Ok(Unit)
    /** Holds the claim's answer until completed (a slow server). */
    var screenGate: CompletableDeferred<Unit>? = null

    override suspend fun servers(conversation: String?, call: String?): Reply<Servers> { asked += "servers ${conversation ?: call}"; return servers }
    override suspend fun start(conversation: String, clientId: String, offer: String, video: Boolean): Reply<CallInfo> { asked += "start $conversation $offer${if (video) " video" else ""}"; startGate?.await(); return if (startLost-- > 0) Reply.Failed(null) else start!! }
    /** How many of the next reads do not get through (no network). */
    var getFails = 0
    override suspend fun get(id: String): Reply<CallInfo> { asked += "get"; return if (getFails-- > 0) Reply.Failed(null) else get!! }
    override suspend fun accept(id: String, answer: String): Reply<CallInfo> { asked += "accept $answer"; return accept!! }
    override suspend fun decline(id: String): Reply<Unit> { asked += "decline"; return Reply.Ok(Unit) }
    override suspend fun hangUp(id: String): Reply<Unit> { asked += "hangup $id"; return Reply.Ok(Unit) }
    /** How many of the next offers and answers do not get through (no network). */
    var sdpFails = 0
    override suspend fun sdp(id: String, type: String, sdp: String): Reply<Int> { asked += "sdp $type $sdp"; return if (sdpFails-- > 0) Reply.Failed("network") else Reply.Ok(1) }
    override suspend fun alive(id: String): Reply<Unit> { asked += "alive"; return alive }
    override suspend fun camera(id: String, on: Boolean): Reply<Unit> { asked += "camera $on"; return Reply.Ok(Unit) }
    override suspend fun screen(id: String, on: Boolean): Reply<Unit> { asked += "screen $on"; screenGate?.await(); return if (on) screen else Reply.Ok(Unit) }
}

internal class FakeConnection : Connection {
    val did = mutableListOf<String>()
    var offers = 0
    /** No try at a first offer or answer found an address: there is none to send. */
    var noAddresses = false
    /** The call has a video slot; whether a camera can be opened. */
    override var picture = false
    var hasCamera = true
    override var onCameraLost: () -> Unit = {}
    override suspend fun camera(on: Boolean): Boolean { did += "camera $on"; return hasCamera }
    override fun flip() { did += "flip" }
    /** The call has a stream to send a screen on; whether the capture can start. */
    override var screenSlot = false
    var canShare = true
    override var onShareEnded: () -> Unit = {}
    override suspend fun share(grant: ScreenGrant): Boolean { did += "share"; return canShare }
    override suspend fun unshare() { did += "unshare" }
    override var waitingForAnswer = false
    override val stable: Boolean get() = !waitingForAnswer
    override suspend fun offer(restart: Boolean): String { offers++; waitingForAnswer = true; did += "offer${if (restart) " restart" else ""}"; return if (noAddresses) "" else "v=0 offer$offers" }
    override suspend fun answer(offer: String): String { did += "answer to $offer"; if ("video" in offer) picture = true; if ("screen" in offer) screenSlot = true; return if (noAddresses) "" else "v=0 answer" }
    override suspend fun accept(answer: String) { waitingForAnswer = false; did += "took $answer" }
    override fun servers(list: List<IceServer>) { did += "servers ${list.size}" }
    override fun mute(on: Boolean) { did += "mute $on" }
    override fun close() { did += "close" }
}

@OptIn(ExperimentalCoroutinesApi::class)
internal class Setup(val scope: TestScope, mic: Boolean = true) {
    val server = FakeServer()
    val connection = FakeConnection()
    var link: ((Link) -> Unit)? = null
    /** Whether the connection was opened with a stream for a shared screen. */
    var screen: Boolean? = null
    val engine = CallEngine(server, { _, video, withScreen, l -> if (mic) { link = l; screen = withScreen; connection.picture = video; connection.screenSlot = withScreen; connection } else null }, scope.backgroundScope,
        { scope.testScheduler.currentTime }, { "client-1" })
    val view get() = engine.view.value
}

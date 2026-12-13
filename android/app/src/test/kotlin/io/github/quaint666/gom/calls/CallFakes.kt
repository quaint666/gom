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
    /** Holds the start's answer until completed (a slow server). */
    var startGate: CompletableDeferred<Unit>? = null
    var get: Reply<CallInfo>? = null
    var accept: Reply<CallInfo>? = null
    var alive: Reply<Unit> = Reply.Ok(Unit)

    override suspend fun servers(conversation: String?, call: String?): Reply<Servers> { asked += "servers ${conversation ?: call}"; return servers }
    override suspend fun start(conversation: String, clientId: String, offer: String, video: Boolean): Reply<CallInfo> { asked += "start $conversation $offer${if (video) " video" else ""}"; startGate?.await(); return start!! }
    override suspend fun get(id: String): Reply<CallInfo> { asked += "get"; return get!! }
    override suspend fun accept(id: String, answer: String): Reply<CallInfo> { asked += "accept $answer"; return accept!! }
    override suspend fun decline(id: String): Reply<Unit> { asked += "decline"; return Reply.Ok(Unit) }
    override suspend fun hangUp(id: String): Reply<Unit> { asked += "hangup $id"; return Reply.Ok(Unit) }
    override suspend fun sdp(id: String, type: String, sdp: String): Reply<Int> { asked += "sdp $type $sdp"; return Reply.Ok(1) }
    override suspend fun alive(id: String): Reply<Unit> { asked += "alive"; return alive }
    override suspend fun camera(id: String, on: Boolean): Reply<Unit> { asked += "camera $on"; return Reply.Ok(Unit) }
}

internal class FakeConnection : Connection {
    val did = mutableListOf<String>()
    var offers = 0
    /** The call has a video slot; whether a camera can be opened. */
    override var picture = false
    var hasCamera = true
    override var onCameraLost: () -> Unit = {}
    override suspend fun camera(on: Boolean): Boolean { did += "camera $on"; return hasCamera }
    override fun flip() { did += "flip" }
    override var waitingForAnswer = false
    override var stable = true
    override suspend fun offer(restart: Boolean): String { offers++; waitingForAnswer = true; did += "offer${if (restart) " restart" else ""}"; return "v=0 offer$offers" }
    override suspend fun answer(offer: String): String { did += "answer to $offer"; if ("video" in offer) picture = true; return "v=0 answer" }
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
    val engine = CallEngine(server, { _, video, withScreen, l -> if (mic) { link = l; screen = withScreen; connection.picture = video; connection } else null }, scope.backgroundScope,
        { scope.testScheduler.currentTime }, { "client-1" })
    val view get() = engine.view.value
}

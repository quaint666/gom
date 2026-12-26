package io.github.quaint666.gom.calls

import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeoutOrNull

/**
 * A ring a push announced that the engine does not show yet, while the server is asked about it. The notification is already up, so
 * a tap on it, or the call's end, can arrive first: each is kept here.
 */
class PendingRing {
    var id: String? = null
        private set
    private var answered = false

    fun start(call: String) {
        id = call
        answered = false
    }

    /** "Answer" was tapped: held until the call is shown. False when no ring waits. */
    fun answer(): Boolean {
        if (id == null) return false
        answered = true
        return true
    }

    /** "Decline" was tapped: the call to decline, which waits no longer; null when none waits. */
    fun decline(): String? = id.also { id = null }

    /** [call] ended: true when it was the one waiting. */
    fun ended(call: String): Boolean {
        if (call != id) return false
        id = null
        return true
    }

    /** The server has answered about [call]: null when it no longer waits (declined or ended), else whether "Answer" was tapped. */
    fun take(call: String): Boolean? {
        if (call != id) return null
        id = null
        return answered
    }
}

/**
 * The ringing call [id] as the server has it. No answer at all, or the server failing (the network not yet up as the phone wakes, a
 * restart), is asked again while the ring is [wanted] and can still be ringing; a refusal is not. Null when it was never read.
 */
suspend fun CallServer.readRinging(id: String, wanted: () -> Boolean): CallInfo? = withTimeoutOrNull(CallProtocol.RING_UNREAD_MS) {
    var read: CallInfo? = null
    while (wanted()) {
        val reply = get(id)
        if (reply is Reply.Ok) { read = reply.data; break }
        if (reply is Reply.Failed && reply.status in 1..499) break
        delay(CallProtocol.RING_RETRY_MS)
    }
    read
}

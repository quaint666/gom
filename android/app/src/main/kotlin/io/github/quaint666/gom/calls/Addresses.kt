package io.github.quaint666.gom.calls

import kotlinx.coroutines.delay

/**
 * A call's first offer or answer: [first], then [again] (null: no other can be made) until one has the phone's addresses in it, at most
 * [attempts] in all, [waitMs] apart. "" when none has: such a one is never sent (CAL-10).
 */
suspend fun withAddresses(attempts: Int, waitMs: Long, first: suspend () -> String, again: suspend (attempt: Int) -> String?): String {
    var sdp = first()
    for (attempt in 2..attempts) {
        if (sdp.isEmpty() || CallLog.hasAddresses(sdp)) break
        delay(waitMs)
        sdp = again(attempt) ?: break
    }
    return if (CallLog.hasAddresses(sdp)) sdp else ""
}

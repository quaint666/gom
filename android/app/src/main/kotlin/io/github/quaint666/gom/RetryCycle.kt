package io.github.quaint666.gom

/** One timer at a time: [after] replaces any that is waiting. Android's Handler in the app, a fake clock in the tests. */
interface Ticker {
    fun after(ms: Long, run: () -> Unit)
    fun cancel()
}

/** What the screen's status line says. */
sealed interface RetryStatus {
    data class Waiting(val seconds: Int) : RetryStatus
    data object Trying : RetryStatus
    data object Idle : RetryStatus
}

/**
 * When the "can't reach Gom" screen tries again by itself (`offline.js` does the same): after the steps of [OfflineRules.STEPS], counting
 * down in the status line, and at once when told ([retryNow]). A try is [attempt] (the page loads again); how it went comes back as
 * [failed] (it did not work) or [stop] (it did). Nothing counts while the app is in the background ([pause]).
 */
class RetryCycle(private val ticker: Ticker, private val attempt: () -> Unit, private val say: (RetryStatus) -> Unit) {
    private var step = 0
    private var left = 0
    private var counting = false
    private var trying = false
    private var paused = false

    private fun schedule() {
        counting = true
        left = OfflineRules.waitFor(step)
        step++
        tick()
    }

    private fun tick() {
        if (left <= 0) { begin(); return }
        say(RetryStatus.Waiting(left))
        left--
        ticker.after(1000) { tick() }
    }

    private fun begin() {
        counting = false
        trying = true
        say(RetryStatus.Trying)
        attempt()
    }

    /** The page could not be reached: the first time, or after a try. Waits for the next step, unless it is already waiting or the app is in the background. */
    fun failed() {
        trying = false
        if (paused) { say(RetryStatus.Idle); return }
        if (!counting) schedule()
    }

    /** Tries now: "Try again" ([reset] goes back to the first step, as a page loaded again would) or the network coming back (the steps go on). */
    fun retryNow(reset: Boolean) {
        if (trying && !reset) return   // a try is already on its way
        ticker.cancel()
        if (reset) step = 0
        begin()
    }

    /** The page loaded. */
    fun stop() {
        ticker.cancel()
        counting = false
        trying = false
        step = 0
        say(RetryStatus.Idle)
    }

    /** The app went to the background: nothing counts there. */
    fun pause() {
        paused = true
        ticker.cancel()
        counting = false
    }

    /** The app is back: a screen that is showing tries again soon, from the first step (the phone may be somewhere else now). */
    fun resume(showing: Boolean) {
        paused = false
        if (showing && !trying && !counting) { step = 0; schedule() }
    }
}

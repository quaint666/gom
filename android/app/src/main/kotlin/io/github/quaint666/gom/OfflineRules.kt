package io.github.quaint666.gom

import io.github.quaint666.gom.core.RETRY_STEPS

/**
 * The "can't reach Gom" screen's rules, apart from the views so they can be tested. The web page (`offline.js`) and the Linux app
 * (`recovery.ts`) say the same things: the same steps, the same list of answers that mean the server is away.
 */
object OfflineRules {
    /** Seconds to wait before each try; the last step repeats for as long as it goes on failing. */
    val STEPS = RETRY_STEPS

    /** What a proxy or the server itself says when Gom's server is not there: Cloudflare says 530 with its tunnel down and 502 with the app down. */
    val AWAY = setOf(502, 503, 504, 530)

    /** Why Gom cannot be reached: the phone has no network, or it has one and Gom's server does not answer. */
    enum class Cause { NETWORK, SERVER }

    /** Seconds to wait before try number [attempt] (0 is the first). */
    fun waitFor(attempt: Int): Int = STEPS[attempt.coerceIn(0, STEPS.lastIndex)]

    /** Whether a page's HTTP status means "Gom's server is away" (any other answer, even an error, is the page's own). */
    fun isAway(status: Int): Boolean = status in AWAY

    fun causeOf(hasNetwork: Boolean): Cause = if (hasNetwork) Cause.SERVER else Cause.NETWORK

    /**
     * Whether a request is the browser guessing the next page ahead of the person (Chromium's prefetch, which Cloudflare's Speed Brain asks
     * for, header `Sec-Purpose: prefetch` or the older `Purpose: prefetch`). Cloudflare refuses a page it will not prefetch with a 503, and
     * the web view reports that as an error of the main frame; it says nothing about whether Gom is there, so it must not show the
     * "can't reach Gom" screen (seen on an emulator against the real server, 2026-12-17: every tap on a tab showed it).
     */
    fun isPrefetch(headers: Map<String, String>?): Boolean =
        headers?.any { (name, value) -> (name.equals("Sec-Purpose", true) || name.equals("Purpose", true)) && value.contains("prefetch", true) } == true
}

/**
 * Whether the load that is ending failed. The web view says "finished" for a page that failed too, and for an HTTP error it tells the
 * app BEFORE it says the page started (seen on an emulator, 2026-12-16), so a failure is held until the load that ends takes it: not
 * cleared when a load starts.
 */
class LoadOutcome {
    private var failed = false

    fun fail() { failed = true }

    /** A load ended: whether it had failed. The next load starts clean. */
    fun end(): Boolean {
        val had = failed
        failed = false
        return had
    }
}

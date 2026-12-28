package io.github.quaint666.gom.core

/** How long an answer may wait to be taken: the two ask within moments of each other on opening. */
private const val FRESH_MS = 30_000L

/**
 * One answer passed from who asked first to who would ask the same a moment later (PLT-57): taken once, and only while it is
 * fresh. [now] counts the milliseconds since the phone started.
 */
class HandOver(private val now: () -> Long) {
    private var path: String? = null
    private var answer: Answer? = null
    private var at = 0L

    /** Asks, and keeps a good answer for the other. One asking for it meanwhile waits for it. */
    @Synchronized
    fun offer(path: String, ask: () -> Answer): Answer = ask().also {
        this.path = path.takeIf { _ -> it.ok }
        answer = it
        at = now()
    }

    /** The answer to [path] as just offered, once; null where there is none to take. */
    @Synchronized
    fun take(path: String): Answer? {
        if (path != this.path) return null
        this.path = null
        return answer?.takeIf { now() - at < FRESH_MS }
    }

    /** Something was changed: what was read before it says nothing now. */
    @Synchronized
    fun drop() {
        path = null
    }
}

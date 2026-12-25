package io.github.quaint666.gom.calls

/**
 * The connection in use, and the one it is replacing while the new one is tried. Closed (the call was hung up), both are disposed and
 * neither is read again: reading a disposed WebRTC connection crashes the app.
 */
class Held<T : Any>(private val dispose: (T) -> Unit) {
    @Volatile var now: T? = null
        private set
    private var old: T? = null
    private var closed = false

    fun start(first: T?) { now = first }

    /** Whether [value] is still the one in use: asked after every wait, before it is touched. */
    fun holds(value: T): Boolean = !closed && now === value

    /**
     * Puts a new one from [make] in use and tries it with [use]. The old one goes once that gave something. After [close] nothing is
     * made, and null comes back.
     */
    suspend fun <R : Any> renew(make: () -> T?, use: suspend (T) -> R): R? {
        if (closed) return null
        old = now
        now = make()
        val made = now?.let { use(it) }
        if (made != null) {
            old?.let(dispose)
            old = null
        }
        return made
    }

    fun close() {
        closed = true
        val all = listOfNotNull(now, old)
        now = null
        old = null
        all.forEach(dispose)
    }
}

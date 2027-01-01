package io.github.quaint666.gom.core.live

/** Starts something for its first holder and stops it when the last one leaves: one connection for however many windows. */
class Holds(private val start: () -> Unit, private val stop: () -> Unit) {
    private var held = 0

    @Synchronized
    fun enter() {
        if (held++ == 0) start()
    }

    @Synchronized
    fun leave() {
        if (held > 0 && --held == 0) stop()
    }
}

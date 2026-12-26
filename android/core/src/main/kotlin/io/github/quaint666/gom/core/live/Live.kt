package io.github.quaint666.gom.core.live

import org.json.JSONException
import org.json.JSONObject

/** One connection, as far as [Live] uses it. */
interface Wire {
    fun send(text: String)

    fun close()
}

/** What a connection tells. After [closed] or [failed] it says nothing more. */
interface WireEvents {
    fun frame(text: String)

    fun closed(code: Int)

    /** It could not be made, or broke; [status] is the answer refusing it, where there was one. */
    fun failed(status: Int?)
}

/** Opens a connection; null when this app is refused as too old and none may be made. */
fun interface Dial {
    fun open(events: WireEvents): Wire?
}

/** Time, and doing something after a while of it. */
interface Timers {
    fun now(): Long

    /** Runs [task] after [ms]; closing the result before then stops it. */
    fun later(ms: Long, task: () -> Unit): AutoCloseable
}

/** What the live connection tells the app, from its own threads. */
interface LiveListener {
    /** Connected, or connected again. */
    fun ready()

    fun frame(text: String)

    /** The connection is gone or could not be made; another is tried. */
    fun lost()

    /** The sign-in is over (4401), or this app is too old (4426): nothing more is tried. */
    fun ended(tooOld: Boolean)
}

private const val SILENT_MS = 60_000L
private const val WATCH_MS = 15_000L
private const val MOST_WAIT_MS = 30_000L
private const val SESSION_ENDED = 4401
private const val TOO_OLD = 4426

/**
 * The live socket (DLV-12, 13): held from [start] to [stop]. With nothing at all for a minute, or on another network, it is
 * replaced at once; a connection that fails is tried again after 1, 2, 4 … up to 30 seconds, [share] of which is taken off so
 * that phones do not all come back together.
 */
class Live(private val dial: Dial, private val timers: Timers, private val listener: LiveListener,
    private val share: () -> Double = { Math.random() / 2 }) {
    private var wire: Wire? = null
    /** Which connection is the current one: what an earlier one still says is not heard. */
    private var current = 0
    private var running = false
    private var attempt = 0
    private var heard = 0L
    private var retry: AutoCloseable? = null
    private var watch: AutoCloseable? = null

    @Synchronized
    fun start() {
        if (running) return
        running = true
        attempt = 0
        connect()
        watchSilence()
    }

    @Synchronized
    fun stop() {
        running = false
        current++
        retry?.close()
        watch?.close()
        retry = null
        watch = null
        wire?.close()
        wire = null
    }

    /** Sends a frame on the connection there is, if any. */
    @Synchronized
    fun send(text: String) {
        wire?.send(text)
    }

    /** The phone is on another network: what was open goes nowhere. */
    fun networkChanged() {
        synchronized(this) {
            if (!running) return
            attempt = 0
        }
        replace()
    }

    /** The person asked to try again: at once, without what is left of the wait (PLT-5). */
    fun retryNow() = networkChanged()

    private fun replace() {
        synchronized(this) {
            if (!running) return
            current++
            wire?.close()
            wire = null
            retry?.close()
            retry = null
        }
        listener.lost()
        synchronized(this) { if (running && wire == null) connect() }
    }

    private fun watchSilence() {
        watch = timers.later(WATCH_MS) {
            val silent = synchronized(this) {
                if (!running) return@later
                wire != null && timers.now() - heard >= SILENT_MS
            }
            if (silent) replace()
            synchronized(this) { if (running) watchSilence() }
        }
    }

    private fun connect() {
        val mine = ++current
        heard = timers.now()
        val opened = dial.open(object : WireEvents {
            override fun frame(text: String) = take(mine, text)

            override fun closed(code: Int) = gone(mine, code)

            override fun failed(status: Int?) = gone(mine, if (status == 401) SESSION_ENDED else 0)
        })
        if (opened == null) {
            running = false
            listener.ended(tooOld = true)
        } else if (mine == current) {
            wire = opened
        }
    }

    private fun take(mine: Int, text: String) {
        val ready = synchronized(this) {
            if (mine != current || !running) return
            heard = timers.now()
            val type = try { JSONObject(text).opt("t") } catch (_: JSONException) { null }
            if (type == "ready") attempt = 0
            type == "ready"
        }
        if (ready) listener.ready() else listener.frame(text)
    }

    private fun gone(mine: Int, code: Int) {
        synchronized(this) {
            if (mine != current || !running) return
            current++
            wire = null
            if (code == SESSION_ENDED || code == TOO_OLD) {
                running = false
                watch?.close()
            } else {
                val wait = minOf(MOST_WAIT_MS, 1000L shl minOf(attempt, 5))
                attempt++
                retry = timers.later((wait * (1 - share())).toLong()) {
                    synchronized(this) { if (running && wire == null) connect() }
                }
            }
        }
        if (code == SESSION_ENDED || code == TOO_OLD) listener.ended(tooOld = code == TOO_OLD) else listener.lost()
    }
}

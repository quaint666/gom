package io.github.quaint666.gom.core.live

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** When the socket is opened, given up and tried again. */
class LiveTest {
    private class Opened(val events: WireEvents) : Wire {
        var closed = false
        override fun send(text: String) {}
        override fun close() { closed = true }
    }

    private val timers = FakeTimers()
    private val opened = mutableListOf<Opened>()
    private val told = mutableListOf<String>()
    private var refused = false
    private val live = Live({ events -> if (refused) null else Opened(events).also(opened::add) }, timers, object : LiveListener {
        override fun ready() { told.add("ready") }
        override fun frame(text: String) { told.add(text) }
        override fun lost() { told.add("lost") }
        override fun ended(tooOld: Boolean) { told.add(if (tooOld) "too old" else "ended") }
    }, share = { 0.0 })

    private val last get() = opened.last().events

    // Requirement: DLV-13
    @Test
    fun a_connection_that_fails_is_tried_again_after_1_2_4_and_at_most_30_seconds() {
        live.start()

        for (wait in listOf(1_000L, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000)) {
            val before = opened.size
            last.failed(null)
            timers.pass(wait - 1)
            assertEquals("not before $wait ms", before, opened.size)
            timers.pass(1)
            assertEquals("after $wait ms", before + 1, opened.size)
        }
    }

    // Requirement: PLT-5
    @Test
    fun trying_again_by_hand_connects_at_once() {
        live.start()
        last.failed(null)

        live.retryNow()

        assertEquals(2, opened.size)
    }

    // Requirement: DLV-13
    @Test
    fun once_connected_the_waits_start_again_from_a_second() {
        live.start()
        last.failed(null)
        timers.pass(1_000)
        last.frame("""{"t":"ready"}""")

        last.closed(1012)
        timers.pass(1_000)

        assertEquals(3, opened.size)
        assertEquals(listOf("lost", "ready", "lost"), told)
    }

    // Requirement: DLV-13
    @Test
    fun a_minute_of_silence_replaces_the_connection_and_heartbeats_keep_it() {
        live.start()
        repeat(4) {
            timers.pass(25_000)
            last.frame("""{"t":"hb"}""")
        }
        assertEquals(1, opened.size)

        timers.pass(75_000)

        assertEquals(2, opened.size)
        assertTrue(opened[0].closed)
    }

    // Requirement: DLV-13
    @Test
    fun another_network_replaces_the_connection_at_once_and_the_old_one_is_not_heard() {
        live.start()
        val old = last

        live.networkChanged()
        old.frame("""{"t":"conversations"}""")
        old.closed(4401)

        assertEquals(2, opened.size)
        assertEquals(listOf("lost"), told)
    }

    // Requirement: DLV-13
    @Test
    fun a_session_that_ended_or_an_app_too_old_tries_nothing_more() {
        for ((end, said) in listOf<Pair<(WireEvents) -> Unit, String>>(
            { wire: WireEvents -> wire.closed(4401) } to "ended",
            { wire: WireEvents -> wire.failed(401) } to "ended",
            { wire: WireEvents -> wire.closed(4426) } to "too old",
        )) {
            told.clear()
            live.start()
            val before = opened.size

            end(last)
            timers.pass(600_000)

            assertEquals(said, listOf(said), told)
            assertEquals(said, before, opened.size)
            live.stop()
        }
    }

    // Requirement: PLT-38
    @Test
    fun an_app_refused_as_too_old_opens_no_socket() {
        refused = true

        live.start()
        timers.pass(600_000)

        assertEquals(listOf("too old"), told)
    }

    // Requirement: DLV-12
    @Test
    fun stopped_it_closes_and_tries_nothing_until_started_again() {
        live.start()

        live.stop()
        timers.pass(600_000)

        assertTrue(opened.single().closed)
        live.start()
        assertEquals(2, opened.size)
    }
}

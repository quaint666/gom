package io.github.quaint666.gom

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** A clock the test turns by hand: one timer at a time, as the app's Handler-based one. */
private class FakeTicker : Ticker {
    private var due: Long? = null
    private var run: (() -> Unit)? = null
    var now = 0L
    var cancelled = 0
    val waiting get() = run != null
    override fun after(ms: Long, run: () -> Unit) { this.due = now + ms; this.run = run }
    override fun cancel() { run = null; due = null; cancelled++ }
    /** Lets [seconds] go by, firing what falls due. */
    fun advance(seconds: Int) {
        repeat(seconds) {
            now += 1000
            val d = due
            val r = run
            if (d != null && r != null && now >= d) { run = null; due = null; r() }
        }
    }
}

class RetryCycleTest {
    private val ticker = FakeTicker()
    private var tries = 0
    private val said = mutableListOf<RetryStatus>()
    private val cycle = RetryCycle(ticker, attempt = { tries++ }, say = { said += it })

    // Requirement: PLT-17
    @Test fun the_first_failure_counts_down_from_1_and_then_tries() {
        cycle.failed()
        assertEquals(listOf<RetryStatus>(RetryStatus.Waiting(1)), said)
        ticker.advance(1)
        assertEquals(1, tries)
        assertEquals(RetryStatus.Trying, said.last())
    }

    // Requirement: PLT-17
    @Test fun each_failed_try_waits_the_next_step_1_5_15_60_60_counting_down_each_second() {
        val waits = mutableListOf<Int>()
        repeat(5) {
            said.clear()
            cycle.failed()   // the first failure, then each try that did not work
            val before = tries
            var seconds = 0
            while (tries == before) { ticker.advance(1); seconds++ }
            waits += seconds
            assertEquals((seconds downTo 1).toList(), said.filterIsInstance<RetryStatus.Waiting>().map { it.seconds })
        }
        assertEquals(listOf(1, 5, 15, 60, 60), waits)
    }

    // Requirement: PLT-17
    @Test fun a_failure_while_already_counting_does_not_start_another_countdown() {
        cycle.failed()
        cycle.failed()
        cycle.failed()
        ticker.advance(1)
        assertEquals(1, tries)
    }

    // Requirement: PLT-17
    @Test fun try_again_goes_at_once_and_starts_the_steps_over() {
        cycle.failed(); ticker.advance(1); cycle.failed(); ticker.advance(5); cycle.failed()   // now waiting 15
        assertEquals(2, tries)
        cycle.retryNow(reset = true)
        assertEquals(3, tries)
        assertEquals(RetryStatus.Trying, said.last())
        said.clear()
        cycle.failed()
        assertEquals(listOf<RetryStatus>(RetryStatus.Waiting(1)), said)   // the first step again
    }

    // Requirement: PLT-17
    @Test fun the_network_coming_back_tries_at_once_but_the_steps_go_on_and_a_try_on_its_way_is_not_doubled() {
        cycle.failed(); ticker.advance(1); cycle.failed()   // waiting 5
        said.clear()
        cycle.retryNow(reset = false)
        assertEquals(2, tries)
        cycle.retryNow(reset = false)   // the network reports again while that try is on its way
        assertEquals(2, tries)
        cycle.failed()
        assertEquals(RetryStatus.Waiting(15), said.last())   // the next step, not the first
    }

    // Requirement: PLT-17
    @Test fun a_page_that_loaded_stops_everything_and_the_next_outage_starts_from_the_first_step() {
        cycle.failed(); ticker.advance(1); cycle.failed()
        cycle.stop()
        assertEquals(RetryStatus.Idle, said.last())
        assertFalse(ticker.waiting)
        said.clear()
        cycle.failed()
        assertEquals(listOf<RetryStatus>(RetryStatus.Waiting(1)), said)
    }

    // Requirement: PLT-17
    @Test fun nothing_counts_in_the_background_and_coming_back_tries_soon_from_the_first_step() {
        cycle.failed(); ticker.advance(1); cycle.failed()   // waiting 5
        cycle.pause()
        assertFalse(ticker.waiting)
        ticker.advance(100)
        assertEquals(1, tries)
        said.clear()
        cycle.resume(showing = true)
        assertEquals(listOf<RetryStatus>(RetryStatus.Waiting(1)), said)
        ticker.advance(1)
        assertEquals(2, tries)
    }

    // Requirement: PLT-17
    @Test fun a_try_that_ends_in_the_background_waits_for_the_app_to_come_back() {
        cycle.failed(); ticker.advance(1)   // trying
        cycle.pause()
        cycle.failed()   // that try failed while away
        assertFalse(ticker.waiting)
        assertEquals(RetryStatus.Idle, said.last())
        cycle.resume(showing = true)
        assertTrue(ticker.waiting)
    }

    // Requirement: PLT-17
    @Test fun coming_back_while_a_try_is_still_on_its_way_does_not_start_another_countdown() {
        cycle.failed(); ticker.advance(1)   // trying
        cycle.pause()
        cycle.resume(showing = true)
        assertFalse(ticker.waiting)
        assertEquals(1, tries)
        cycle.failed()   // that try failed: now the next step
        assertTrue(ticker.waiting)
    }

    // Requirement: PLT-17
    @Test fun coming_back_twice_counts_down_once() {
        cycle.failed(); cycle.pause()
        said.clear()
        cycle.resume(showing = true)
        cycle.resume(showing = true)
        assertEquals(listOf<RetryStatus>(RetryStatus.Waiting(1)), said)
        ticker.advance(1)
        assertEquals(1, tries)
    }

    // Requirement: PLT-17
    @Test fun coming_back_to_a_page_that_is_not_showing_the_screen_does_nothing() {
        cycle.pause()
        cycle.resume(showing = false)
        assertFalse(ticker.waiting)
        assertEquals(0, tries)
    }
}

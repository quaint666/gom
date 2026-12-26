package io.github.quaint666.gom.calls

import io.github.quaint666.gom.calls.Readiness.Need
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ReadinessTest {
    // Requirement: CAL-41
    @Test
    fun each_thing_that_would_stop_a_call_ringing_is_said_once() {
        val said = mutableSetOf<Need>()
        fun next() = Readiness.need(fullScreenOff = true, sleeps = true) { it in said }?.also { said += it }
        assertEquals(Need.FullScreen, next())
        assertEquals(Need.Sleep, next())
        assertNull(next())
        // Nothing stands in the way: nothing is said.
        assertNull(Readiness.need(fullScreenOff = false, sleeps = false) { false })
    }
}

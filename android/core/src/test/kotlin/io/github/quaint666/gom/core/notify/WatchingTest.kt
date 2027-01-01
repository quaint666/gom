package io.github.quaint666.gom.core.notify

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class WatchingTest {
    // Requirement: NOT-9
    @Test
    fun a_window_that_leaves_late_does_not_take_back_what_another_says_now() {
        val said = mutableListOf<String?>()
        val watching = Watching { said += it }
        val main = Any()
        val bubble = Any()
        watching.look(main, "c")
        watching.look(bubble, "d")
        watching.look(main, "c")
        watching.away(bubble)
        assertEquals("c", said.last())
        watching.away(main)
        assertNull(said.last())
    }
}

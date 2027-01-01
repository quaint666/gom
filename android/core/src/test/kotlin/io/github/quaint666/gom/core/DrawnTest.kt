package io.github.quaint666.gom.core

import org.junit.Assert.assertEquals
import org.junit.Test

class DrawnTest {
    // Requirement: E2E-80
    @Test
    fun what_one_window_draws_is_not_let_go_for_what_another_draws() {
        val drawn = Drawn()
        val app = Any()
        val bubble = Any()
        drawn.keep(app, setOf("a"))

        assertEquals(setOf("a", "b"), drawn.keep(bubble, setOf("b")))
        assertEquals(setOf("a", "c"), drawn.keep(bubble, setOf("c")))
        assertEquals(setOf("a"), drawn.release(bubble))
    }
}

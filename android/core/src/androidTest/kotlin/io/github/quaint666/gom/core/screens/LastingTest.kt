package io.github.quaint666.gom.core.screens

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createComposeRule
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

/** When the list says there is no connection. */
class LastingTest {
    @get:Rule val screen = createComposeRule()

    // Requirement: MSG-62
    @Test
    fun a_lost_connection_is_said_only_once_it_has_lasted_a_second() {
        var lost by mutableStateOf(false)
        var said = false
        screen.setContent { said = lasting(lost) }
        screen.mainClock.autoAdvance = false

        screen.runOnIdle { lost = true }
        screen.mainClock.advanceTimeBy(900)
        assertEquals(false, said)
        screen.mainClock.advanceTimeBy(200)
        assertEquals(true, said)

        // Back within the second: never said.
        screen.runOnIdle { lost = false }
        screen.mainClock.advanceTimeBy(100)
        screen.runOnIdle { lost = true }
        screen.mainClock.advanceTimeBy(500)
        screen.runOnIdle { lost = false }
        screen.mainClock.advanceTimeBy(2_000)
        assertEquals(false, said)
    }
}

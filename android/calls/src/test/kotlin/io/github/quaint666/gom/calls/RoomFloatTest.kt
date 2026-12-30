package io.github.quaint666.gom.calls

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RoomFloatTest {
    private val room = RoomView("r", "Kitchen", "g", "Family")

    // Requirement: THR-29
    @Test
    fun only_a_room_with_a_shared_screen_in_front_floats() {
        val watching = room.copy(sharer = "Huy", screen = "of Huy")
        assertTrue(roomFloats(watching, shrunk = false))
        assertFalse(roomFloats(room, shrunk = false))
        assertFalse(roomFloats(watching, shrunk = true))
        assertFalse(roomFloats(watching.copy(problem = RoomProblem.Elsewhere), shrunk = false))
        assertFalse(roomFloats(null, shrunk = false))
    }
}

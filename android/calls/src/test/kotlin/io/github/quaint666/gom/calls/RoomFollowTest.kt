package io.github.quaint666.gom.calls

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test

class RoomFollowTest {
    // Requirement: THR-21
    @Test
    fun the_room_service_is_told_nothing_is_over_before_a_room_was_joined() = runBlocking {
        val view = MutableStateFlow<RoomView?>(null)
        val told = mutableListOf<RoomView?>()
        val following = launch(Dispatchers.Unconfined) { view.followStay { told.add(it) } }

        assertEquals(emptyList<RoomView?>(), told)
        val inside = RoomView("r", "Room", "g", "Group")
        view.value = inside
        view.value = null
        assertEquals(listOf(inside, null), told)
        following.cancel()
    }
}

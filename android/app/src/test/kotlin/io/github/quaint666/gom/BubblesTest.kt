package io.github.quaint666.gom

import org.junit.Assert.assertEquals
import org.junit.Test

class BubblesTest {
    // Requirement: NOT-29
    @Test
    fun a_bubbled_chats_notification_is_hushed_and_any_other_is_taken_down() {
        assertEquals(Close.HUSH, closing(bubbled = true))
        assertEquals(Close.CANCEL, closing(bubbled = false))
    }

    // Requirement: NOT-29
    @Test
    fun lines_already_read_do_not_come_back_under_a_new_message() {
        assertEquals(0, linesKept(read = true, lines = 5))
        assertEquals(5, linesKept(read = false, lines = 5))
    }
}

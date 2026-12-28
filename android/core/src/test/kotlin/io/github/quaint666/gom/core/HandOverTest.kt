package io.github.quaint666.gom.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class HandOverTest {
    private var time = 1_000L
    private val hand = HandOver { time }
    private val good = Answer(200, "{}")

    // Requirement: PLT-57
    @Test
    fun what_was_just_asked_is_handed_over_once() {
        hand.offer("/a") { good }

        assertNull(hand.take("/b"))
        assertEquals(good, hand.take("/a"))
        assertNull(hand.take("/a"))
    }

    // Requirement: PLT-57, E2E-15
    @Test
    fun an_old_answer_a_refused_one_and_one_from_before_a_change_are_not_handed_over() {
        hand.offer("/a") { good }
        time += 30_000
        assertNull(hand.take("/a"))

        hand.offer("/a") { Answer(500, "") }
        assertNull(hand.take("/a"))

        hand.offer("/a") { good }
        hand.drop()
        assertNull(hand.take("/a"))
    }
}

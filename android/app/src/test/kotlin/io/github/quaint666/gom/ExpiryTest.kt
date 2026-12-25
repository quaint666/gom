package io.github.quaint666.gom

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ExpiryTest {
    private val now = 1_000_000L
    private val minute = 60_000L

    // Requirement: NOT-20
    @Test fun a_message_that_does_not_disappear_has_no_deadline_and_one_that_does_has_the_time_left() {
        assertEquals(Expiry.STAYS, Expiry.deadline(null, now))
        assertEquals(now + 15 * minute, Expiry.deadline(15 * 60, now))
        assertEquals(now + 1000, Expiry.deadline(0, now))   // already due: it goes at once, and is never taken for one that stays
    }

    // Requirement: NOT-20
    @Test fun only_the_lines_that_ran_out_go() {
        val until = listOf(now - 1, Expiry.STAYS, now + minute, now)
        assertEquals(listOf(1, 2), Expiry.shown(until, now))
    }

    // Requirement: NOT-20
    @Test fun lines_from_before_deadlines_were_kept_stay() {
        assertEquals(listOf(Expiry.STAYS, Expiry.STAYS, 5L), Expiry.aligned(listOf(5L), 3, Expiry.STAYS))
        assertEquals(listOf(2L, 3L), Expiry.aligned(listOf(1L, 2L, 3L), 2, Expiry.STAYS))
    }

    // Requirement: NOT-20
    @Test fun a_notification_goes_as_a_whole_only_when_every_line_disappears() {
        assertEquals(2 * minute, Expiry.timeout(listOf(now + minute, now + 2 * minute), now))
        // With a line that stays, a time far off all the same: it replaces the alarm of an earlier, shorter one.
        assertEquals(Expiry.FAR_MS, Expiry.timeout(listOf(now + minute, Expiry.STAYS), now))
        assertEquals(Expiry.FAR_MS, Expiry.timeout(listOf(Expiry.STAYS), now))
    }

    // Requirement: NOT-20
    @Test fun the_app_redraws_when_a_line_runs_out_before_the_notification_does() {
        assertEquals(now + minute, Expiry.redrawAt(listOf(now + 2 * minute, now + minute), now))
        assertEquals(now + minute, Expiry.redrawAt(listOf(Expiry.STAYS, now + minute), now))
        assertNull(Expiry.redrawAt(listOf(now + minute), now))
        assertNull(Expiry.redrawAt(listOf(Expiry.STAYS), now))
    }

    // Requirement: NOT-20
    @Test fun a_notification_for_two_messages_stays_as_long_as_the_longer_one() {
        assertEquals(Expiry.STAYS, Expiry.together(Expiry.STAYS, now))
        assertEquals(now + minute, Expiry.together(now, now + minute))
    }

    // Requirement: NOT-20
    @Test fun a_reply_of_your_own_lives_as_long_as_the_server_says_the_message_does() {
        assertEquals(900L, Expiry.lifetime("""{"createdAt":"2026-12-25T10:00:00+00:00","expiresAt":"2026-12-25T10:15:00+00:00"}"""))
        assertNull(Expiry.lifetime("""{"createdAt":"2026-12-25T10:00:00+00:00","expiresAt":null}"""))
        assertNull(Expiry.lifetime(""))
    }
}

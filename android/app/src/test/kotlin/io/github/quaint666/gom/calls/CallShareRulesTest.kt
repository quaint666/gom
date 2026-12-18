package io.github.quaint666.gom.calls

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The choices around sharing a screen (section 2f) that need no phone. */
class CallShareRulesTest {
    private fun view(phase: Phase = Phase.ACTIVE) = CallView("k", "c", Peer("Minh"), mine = true, phase = phase)

    /** From Android 15 the system hides notifications and passwords from the viewer by itself. */
    // Requirement: CAL-23
    @Test
    fun gom_asks_first_before_android_15() {
        assertTrue(warnsBeforeSharing(34))
        assertFalse(warnsBeforeSharing(35))
    }

    // Requirement: CAL-23
    @Test
    fun a_call_with_a_picture_floats_but_never_while_you_share() {
        assertFalse(view().floats)
        val pictured = listOf(view().copy(peerScreen = true), view().copy(peerCamera = true), view().copy(camera = true, video = true))
        for (v in pictured) {
            assertTrue(v.floats)
            assertFalse(v.copy(sharing = true).floats)
        }
    }

    /** A call screen out of sight hears of their share by its notification, once for each share (a banner over the screen would take its taps). */
    // Requirement: CAL-24
    @Test
    fun their_share_alerts_once_and_only_with_the_call_screen_away() {
        val shared = view().copy(peerScreen = true)
        assertTrue(alertsShare(view(), shared, away = true))
        assertFalse(alertsShare(view(), shared, away = false))
        assertFalse(alertsShare(shared, shared.copy(muted = true), away = true))   // the same share, going on
        assertFalse(alertsShare(shared, view(), away = true))                      // it ended
        assertTrue(alertsShare(view(), shared, away = true))                       // and a second one
        assertFalse(alertsShare(view(), shared.copy(phase = Phase.ENDED), away = true))
    }

    /** "Stop sharing" has a notification of its own (Samsung draws a second button on a call's notification white on white). */
    // Requirement: CAL-23
    @Test
    fun a_notification_with_stop_stands_only_while_you_share() {
        assertTrue(showsShareNotice(view().copy(sharing = true)))
        assertTrue(showsShareNotice(view(Phase.CONNECTING).copy(sharing = true)))
        assertFalse(showsShareNotice(view()))
        assertFalse(showsShareNotice(view(Phase.ENDED).copy(sharing = true)))
        assertFalse(showsShareNotice(null))
    }

    // Requirement: CAL-13
    @Test
    fun the_screen_stays_on_for_a_picture_or_a_share_and_not_for_a_voice_call() {
        assertFalse(view().keepsScreenOn)
        val lit = listOf(view().copy(peerScreen = true), view().copy(peerCamera = true), view().copy(camera = true, video = true), view().copy(sharing = true))
        for (v in lit) {
            assertTrue(v.keepsScreenOn)
            assertFalse(v.copy(phase = Phase.ENDED).keepsScreenOn)
        }
    }
}

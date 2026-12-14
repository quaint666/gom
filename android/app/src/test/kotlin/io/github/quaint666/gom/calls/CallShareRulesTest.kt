package io.github.quaint666.gom.calls

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The choices around sharing a screen (section 2f) that need no phone. */
class CallShareRulesTest {
    private fun view(phase: Phase = Phase.ACTIVE) = CallView("k", "c", Peer("Minh"), mine = true, phase = phase)

    /** From Android 15 the system hides notifications and passwords from the viewer by itself. */
    @Test
    fun gom_asks_first_before_android_15() {
        assertTrue(warnsBeforeSharing(34))
        assertFalse(warnsBeforeSharing(35))
    }

    @Test
    fun a_call_with_a_picture_floats_but_never_while_you_share() {
        assertFalse(view().floats)
        val pictured = listOf(view().copy(peerScreen = true), view().copy(peerCamera = true), view().copy(camera = true, video = true))
        for (v in pictured) {
            assertTrue(v.floats)
            assertFalse(v.copy(sharing = true).floats)
        }
    }
}

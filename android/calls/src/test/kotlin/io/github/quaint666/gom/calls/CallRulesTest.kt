package io.github.quaint666.gom.calls

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** What the call service and the call screen decide, without Android. */
class CallRulesTest {
    private fun call(id: String?, mine: Boolean, phase: Phase) = CallView(id, "chat", Peer("Minh"), mine = mine, phase = phase)

    // no requirement: CAL-3 gives the second caller the first call's id; no line says what Android's call system is told
    @Test
    fun their_call_taking_the_place_of_ours_is_told_to_android_as_theirs() {
        val ours = call(null, mine = true, Phase.OUTGOING)
        assertTrue(needsTelecom(ours, call("theirs", mine = false, Phase.INCOMING)))
        assertTrue(needsTelecom(null, ours))
        assertTrue(needsTelecom(call(null, mine = true, Phase.ENDED), ours))
        assertFalse(needsTelecom(ours, ours.copy(id = "ours")))   // the same call, now with its id
    }

    // no requirement: no line says what Back does over the sound's sheet
    @Test
    fun back_closes_what_lies_over_the_call_before_it_minimises() {
        assertEquals(Back.CLOSE_SHEET, backDoes(warning = false, choosing = true))
        assertEquals(Back.CLOSE_WARNING, backDoes(warning = true, choosing = true))
        assertEquals(Back.MINIMISE, backDoes(warning = false, choosing = false))
    }

    // Requirement: CAL-11
    @Test
    fun calling_back_after_a_video_call_asks_for_the_camera_first() {
        val did = mutableListOf<String>()
        var after: (() -> Unit)? = null
        fun back(video: Boolean, hasCamera: Boolean) = callingBack(video, hasCamera, { did += "ask"; after = it }, { did += "dial" })
        back(video = true, hasCamera = false)
        assertEquals(listOf("ask"), did)
        after!!()   // whatever the answer
        assertEquals(listOf("ask", "dial"), did)
        did.clear()
        back(video = true, hasCamera = true)
        back(video = false, hasCamera = false)
        assertEquals(listOf("dial", "dial"), did)
    }

    // Requirement: CAL-16
    @Test fun the_ringing_notification_names_nobody_at_the_level_nothing_or_on_a_locked_phone() {
        assertEquals("Lan", ringingName("Lan", hidden = null, phoneLocked = false, unnamed = "Cuộc gọi"))
        assertEquals("Gom", ringingName("Lan", hidden = "Gom", phoneLocked = false, unnamed = "Cuộc gọi"))
        assertEquals("Cuộc gọi", ringingName("Lan", hidden = null, phoneLocked = true, unnamed = "Cuộc gọi"))
        assertEquals("Gom", ringingName("Lan", hidden = "Gom", phoneLocked = true, unnamed = "Cuộc gọi"))
    }
}

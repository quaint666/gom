package io.github.quaint666.gom.calls

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PictureSpeakerTest {
    private val ear = Route("e", RouteKind.EARPIECE, "")
    private val loud = Route("s", RouteKind.SPEAKER, "")
    private val headset = Route("h", RouteKind.BLUETOOTH, "")
    private fun on(current: Route) = Routes(listOf(ear, loud, headset), current)

    // Requirement: CAL-32
    @Test
    fun a_picture_takes_the_loudspeaker_from_the_earpiece_and_gives_it_back() {
        val s = PictureSpeaker()
        assertEquals(loud, s.picture(true, on(ear)))
        assertNull(s.picture(true, on(loud)))
        assertEquals(ear, s.picture(false, on(loud)))
        assertNull(s.picture(false, on(ear)))
    }

    // Requirement: CAL-32
    @Test
    fun a_loudspeaker_or_headset_chosen_before_stays() {
        val s = PictureSpeaker()
        assertNull(s.picture(true, on(loud)))
        assertNull(s.picture(false, on(loud)))
        assertNull(s.picture(true, on(headset)))
        assertNull(s.picture(false, on(headset)))
    }

    // Requirement: CAL-32
    @Test
    fun a_route_chosen_during_the_picture_stays() {
        val s = PictureSpeaker()
        s.picture(true, on(ear))
        s.chosen()
        assertNull(s.picture(false, on(loud)))
    }
}

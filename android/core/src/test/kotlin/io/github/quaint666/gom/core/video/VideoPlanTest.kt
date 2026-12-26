package io.github.quaint666.gom.core.video

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

private const val LIMIT = 45L * 1024 * 1024

/** The numbers the pages' tests hold the same plan to (`ScriptTests/video.test.ts`). */
class VideoPlanTest {
    // Requirement: MED-9
    @Test
    fun a_short_video_goes_within_720p_at_up_to_2_mbit() {
        assertEquals(VideoPlan(1280, 720, 2_000_000), videoPlan(1920, 1080, 60.0, LIMIT, true))
        assertEquals(VideoPlan(640, 360, 500_000), videoPlan(640, 360, 60.0, LIMIT, true))
        assertEquals(VideoSize(960, 720), fitted(4000, 3000))
        assertEquals(VideoSize(720, 1280), fitted(1080, 1920))
    }

    // Requirement: MED-9
    @Test
    fun a_longer_one_gets_less_then_480p_and_past_that_is_too_long() {
        assertEquals(VideoPlan(1280, 720, 1_159_577), videoPlan(1920, 1080, 240.0, LIMIT, true))
        assertEquals(VideoPlan(480, 854, 593_346), videoPlan(1080, 1920, 400.0, LIMIT, true))
        assertEquals(VideoPlan(854, 480, 566_231), videoPlan(1920, 1080, 600.0, LIMIT, false))
        assertNull(videoPlan(1920, 1080, 600.0, LIMIT, true))
        assertNotNull(videoPlan(1920, 1080, 517.0, LIMIT, true))
        assertEquals(517, longestVideo(LIMIT))
    }
}

package io.github.quaint666.gom.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The part of a photo kept: the same answers as the pages' (`ScriptTests/crop.test.ts`). */
class CropTest {
    private val wide = CropShape(800f, 400f, 280f)

    // Requirement: MED-13
    @Test
    fun a_square_starts_as_the_largest_in_the_middle_and_never_leaves_the_picture() {
        assertEquals(Crop(0.25, 0.0, 1.0), wide.cropOf(CropView()))
        assertEquals(Crop(0.0, 0.0, 1.0), wide.cropOf(wide.hold(CropView(dx = 9999f, dy = 9999f))))
        assertEquals(Crop(0.5, 0.0, 1.0), wide.cropOf(wide.hold(CropView(dx = -9999f))))
    }

    // Requirement: MED-13
    @Test
    fun it_gets_smaller_as_the_picture_is_made_bigger_between_the_shorter_side_and_four_times() {
        assertEquals(Crop(0.375, 0.25, 0.5), wide.cropOf(wide.zoomTo(CropView(), 2f)))
        assertEquals(1f, wide.zoomTo(CropView(), 0.2f).zoom)
        assertEquals(4f, wide.zoomTo(CropView(), 99f).zoom)
    }

    // Requirement: MED-13
    @Test
    fun a_cover_is_the_largest_strip_in_the_middle() {
        val strip = CropShape(800f, 800f, 480f, 8f / 3)
        val crop = strip.cropOf(CropView())
        assertEquals(0.0, crop.x, 0.000_01)
        assertEquals(0.3125, crop.y, 0.000_01)
        assertEquals(1.0, crop.size, 0.000_01)
    }

    // no requirement: a helper whose result the upload depends on
    @Test
    fun a_gif_and_a_webp_with_frames_move() {
        fun webp(flags: Int) = "RIFF\u0000\u0000\u0000\u0000WEBPVP8X\n\u0000\u0000\u0000".toByteArray(Charsets.ISO_8859_1) + flags.toByte()
        assertTrue(isMoving("GIF89a".toByteArray()))
        assertTrue(isMoving(webp(0x02)))
        assertFalse(isMoving(webp(0x10)))
        assertFalse(isMoving(byteArrayOf(-1, -40, -1)))
    }
}

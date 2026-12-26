package io.github.quaint666.gom.core.stickers

import android.graphics.drawable.AnimatedImageDrawable
import android.util.Base64
import io.github.quaint666.gom.core.screens.Phone
import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A picture of one pixel, and one of two frames. */
private const val STILL = "R0lGODlhAQABAIAAAP8AAAAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw=="
private const val MOVING = "R0lGODlhAQABAIAAAP8AAAAA/yH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAAQABAAACAkQBACH5BAAKAAAALAAAAAABAAEAAAICTAEAOw=="

/** The pictures of stickers, on a phone: what only Android can draw. */
class StickerArtTest {
    private val phone = Phone()
    private val server get() = phone.server
    private val folder = File(phone.folder, "stickers")
    private val custom = "c-" + "a".repeat(32)
    private val asked = "GET /api/stickers/" + "a".repeat(32)

    private fun art() = phone.gom().stickers

    @After
    fun stop() = phone.close()

    // Requirement: MED-40
    @Test
    fun goms_own_are_drawn_from_the_app_with_no_request() {
        // Read from what the build drew: a face with blended colours and a flag among them.
        for (code in listOf("1f600", "1f47b", "1f1fb_1f1f3")) {
            val drawn = art().load(code, 120) as Art.Still

            assertEquals(code, 120, drawn.bitmap.width)
            val pixels = IntArray(120 * 120).also { drawn.bitmap.getPixels(it, 0, 120, 0, 0, 120, 120) }
            assertTrue(code, pixels.any { it != 0 })
        }
        assertEquals(0, server.requests)
    }

    // Requirement: MED-40
    @Test
    fun one_of_someones_own_making_once_shown_is_drawn_with_no_connection() {
        File(folder.apply { mkdirs() }, custom).writeBytes(Base64.decode(STILL, Base64.DEFAULT))
        server.stop()

        assertNotNull(art().load(custom, 120))
        assertNull(art().load("c-" + "b".repeat(32), 120))
    }

    // Requirement: MED-26
    @Test
    fun one_of_a_pack_that_was_removed_stops_showing_and_is_not_kept() {
        File(folder.apply { mkdirs() }, custom).writeBytes(Base64.decode(STILL, Base64.DEFAULT))
        server.route(asked, 404)
        val art = art()

        assertEquals(Art.Gone, art.check(custom))
        assertEquals(Art.Gone, art.load(custom, 120))
        assertTrue(!File(folder, custom).exists())
    }

    // Requirement: MED-42
    @Test
    fun a_moving_one_starts_still_with_androids_animations_off() {
        val drawable = decodeSticker(Base64.decode(MOVING, Base64.DEFAULT)) as AnimatedImageDrawable

        play(drawable, animate = false)
        assertEquals(false, drawable.isRunning)
        play(drawable, animate = true)
        assertNotEquals(false, drawable.isRunning)
    }
}

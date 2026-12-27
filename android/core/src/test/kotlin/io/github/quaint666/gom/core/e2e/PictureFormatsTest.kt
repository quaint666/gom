package io.github.quaint666.gom.core.e2e

import io.github.quaint666.gom.core.send.Draw
import io.github.quaint666.gom.core.send.Drawn
import io.github.quaint666.gom.core.send.Prepared
import io.github.quaint666.gom.core.send.preparePicture
import io.github.quaint666.gom.core.shownType
import java.io.File
import java.util.Base64
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** What is taken out of a moving picture, what a picture's first bytes say, and what is done with a picture before it is sealed. */
class PictureFormatsTest {
    private val cases = JSONObject(File("../../tests/vectors/moving-pictures.json").readText()).getJSONArray("cases")

    private fun bytes(base64: String) = Base64.getDecoder().decode(base64)

    /** A PNG's signature and the start of its header, of this size. */
    private fun png(width: Int, height: Int): ByteArray {
        fun number(n: Int) = ByteArray(4) { (n ushr (24 - 8 * it)).toByte() }
        return byteArrayOf(-119) + "PNG\r\n\u001a\n".encodeToByteArray() + number(13) + "IHDR".encodeToByteArray() + number(width) + number(height)
    }

    private val limits: Map<String, Any> = mapOf("imageEdge" to 1600L, "thumbEdge" to 320L, "imageQuality" to 80L,
        "thumbQuality" to 70L, "imageBytes" to 1_000L, "imagePixels" to 100L)
    private val draw = Draw { _, edge, _ -> Drawn("drawn at $edge".encodeToByteArray(), 4, 3) }

    // Requirement: SEC-5
    @Test
    fun a_moving_picture_keeps_the_bytes_the_server_keeps() {
        for (i in 0 until cases.length()) {
            val case = cases.getJSONObject(i)
            val kept = stripMoving(bytes(case.getString("given")))
            assertEquals(case.getString("says"), case.opt("kept").takeUnless { it == JSONObject.NULL },
                kept?.let { Base64.getEncoder().encodeToString(it) })
        }
    }

    // Requirement: E2E-10
    @Test
    fun a_pictures_headers_are_read_as_the_shared_vectors_say() {
        val headers = JSONObject(File("../../tests/vectors/picture-headers.json").readText()).getJSONArray("cases")
        for (i in 0 until headers.length()) {
            val case = headers.getJSONObject(i)
            val given = case.getString("given").chunked(2).map { it.toInt(16).toByte() }.toByteArray()
            val read = case.optJSONObject("read")?.let { PictureInfo(it.getString("type"), it.getInt("width"), it.getInt("height"), it.getInt("frames")) }
            assertEquals(case.getString("says"), read, pictureInfo(given))
        }
    }

    // Requirement: E2E-10
    @Test
    fun a_picture_is_shown_up_to_the_pixel_and_frame_limits_and_no_further() {
        fun fits(width: Int, height: Int, frames: Int = 1) = PictureInfo("image/webp", width, height, frames).within()

        assertTrue(fits(60_000, 1_000))
        assertFalse(fits(60_000, 1_001))
        assertTrue(fits(1, 1, 1_000))
        assertFalse(fits(1, 1, 1_001))
        assertTrue(fits(1_500, 1_000, 100))
        assertFalse(fits(1_500, 1_001, 100))
        // Wider and higher than a 32-bit number of pixels holds.
        assertFalse(fits(Int.MAX_VALUE, Int.MAX_VALUE, 1_000))
        // The server's own limits lower them and never raise them.
        assertFalse(PictureInfo("image/webp", 11, 10, 1).within(pixelLimit = 100))
        assertFalse(PictureInfo("image/webp", 60_000, 1_001, 1).within(pixelLimit = Int.MAX_VALUE))
    }

    // Requirement: E2E-10
    @Test
    fun a_picture_is_drawn_again_and_one_over_the_pixel_limit_is_not_sent() {
        val made = preparePicture(png(4, 3), "cat.png", limits, draw) as Prepared.Picture

        assertEquals("drawn at 1600", made.main.decodeToString())
        assertEquals("drawn at 320", made.small.decodeToString())
        assertEquals("cat.webp", made.name)
        assertEquals("image_dimensions", (preparePicture(png(40, 30), "cat.png", limits, draw) as Prepared.Refused).code)
    }

    // Requirement: E2E-5
    @Test
    fun what_is_opened_is_told_by_its_first_bytes_alone() {
        assertNull(shownType(FileKind.Image, "<svg></svg>".encodeToByteArray()))
        assertNull(shownType(FileKind.Image, png(4, 3)))
        assertEquals("application/octet-stream", shownType(FileKind.File, "<html>".encodeToByteArray()))
        assertEquals("application/octet-stream", shownType(FileKind.Video, "<html>".encodeToByteArray()))
    }
}

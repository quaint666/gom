package io.github.quaint666.gom.core.screens

import io.github.quaint666.gom.core.AttachmentPictures
import io.github.quaint666.gom.core.e2e.FileKind
import io.github.quaint666.gom.core.e2e.FileRef
import io.github.quaint666.gom.core.e2e.SealedPart
import io.github.quaint666.gom.core.e2e.sealBlob
import io.github.quaint666.gom.core.thread.Attached
import io.github.quaint666.gom.core.video.StreamedVideo
import java.io.IOException
import java.util.Base64
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

/** The first bytes of an MP4 and something after them; no player is asked to read it. */
private val FILM = byteArrayOf(0, 0, 0, 24) + "ftypisom".toByteArray() + ByteArray(2000) { it.toByte() }

private fun text(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)

/** What the player is given of a video in an encrypted chat. */
class SealedVideoTest {
    private val phone = Phone()

    @After
    fun stop() = phone.close()

    /** The player's source for [plain], sealed by its sender; the server answers [served] in place of what was sealed. */
    private fun video(plain: ByteArray, served: (ByteArray) -> ByteArray = { it }): StreamedVideo {
        val blob = sealBlob(plain)
        phone.server.route("GET /api/nothing", 404)
        phone.server.routeBytes("GET /api/attachments/m1", served(blob.sealed))
        val pictures = AttachmentPictures(phone.gom().http)
        val part = SealedPart(text(blob.key), text(blob.sha), plain.size)
        pictures.hold(Attached("video", "clip.mp4", "m1", sealed = FileRef("m1", part, FileKind.Video, "clip.mp4")))
        return StreamedVideo(pictures, "m1")
    }

    // Requirement: E2E-77
    @Test
    fun it_is_opened_whole_and_read_from_anywhere() {
        val video = video(FILM)
        val got = ByteArray(8)

        assertEquals(8, video.readAt(4, got, 0, 8))

        assertArrayEquals("ftypisom".toByteArray(), got)
        assertEquals(FILM.size.toLong(), video.size)
    }

    // Requirement: E2E-74
    @Test
    fun one_that_was_changed_on_the_way_is_not_played() {
        val video = video(FILM) { sealed -> sealed.copyOf().also { it[0] = (it[0] + 1).toByte() } }

        assertThrows(IOException::class.java) { video.readAt(0, ByteArray(8), 0, 8) }
    }

    // Requirement: E2E-5
    @Test
    fun one_that_is_no_mp4_is_not_given_to_the_player() {
        val video = video("<html>not a film</html>".toByteArray())

        assertThrows(IOException::class.java) { video.readAt(0, ByteArray(8), 0, 8) }
    }
}

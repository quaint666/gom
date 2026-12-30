package io.github.quaint666.gom.core

import android.graphics.Bitmap
import androidx.test.platform.app.InstrumentationRegistry
import io.github.quaint666.gom.core.stickers.Art
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** People's and groups' pictures, fetched once and then shown from the phone, against a server on the phone. */
class PicturesKeptTest {
    private val server = Server()
    private val folder = File(InstrumentationRegistry.getInstrumentation().targetContext.filesDir, "pictures-${UUID.randomUUID()}")
    private val picture = ByteArrayOutputStream().also { Bitmap.createBitmap(4, 4, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, it) }
        .toByteArray()

    /** The pictures as a new start of the app finds them: nothing held in memory, the phone's files still there. */
    private fun started() = Pictures(server.http(server.cookies(folder)), MediaKept(File(folder, "media")))

    @Before
    fun routed() {
        folder.mkdirs()
        server.route("GET /none", 404)
    }

    @After
    fun stop() {
        server.close()
        folder.deleteRecursively()
    }

    // Requirement: MED-45
    @Test
    fun a_large_picture_and_a_cover_opened_again_are_not_fetched_again() {
        server.routeBytes("GET /api/avatars/a1/large", picture)
        server.routeBytes("GET /api/covers/c1", picture)
        repeat(2) {
            assertArrayEquals(picture, started().large("a1", cover = false, moves = true)!!.bytes)
            assertArrayEquals(picture, started().large("c1", cover = true, moves = true)!!.bytes)
        }
        assertEquals(1, server.sent("GET /api/avatars/a1/large").size)
        assertEquals(1, server.sent("GET /api/covers/c1").size)
    }

    // Requirement: MED-45
    @Test
    fun a_round_picture_that_may_move_and_does_not_is_asked_for_once() {
        server.routeBytes("GET /api/avatars/a1", picture)
        repeat(2) { assertTrue(started().face("a1", moves = true) is Art.Still) }
        assertEquals(1, server.sent("GET /api/avatars/a1").size)
    }

    // Requirement: MED-45
    @Test
    fun a_moving_round_picture_is_asked_for_once() {
        server.route("GET /api/avatars/a2", 302, "", "Location" to "/api/avatars/a2/large")
        server.routeBytes("GET /api/avatars/a2/large", picture)
        repeat(2) { assertTrue(started().face("a2", moves = true) is Art.Moving) }
        assertEquals(1, server.sent("GET /api/avatars/a2").size)
        assertEquals(1, server.sent("GET /api/avatars/a2/large").size)
    }
}

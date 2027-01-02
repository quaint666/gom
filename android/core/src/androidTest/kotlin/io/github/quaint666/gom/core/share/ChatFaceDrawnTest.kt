package io.github.quaint666.gom.core.share

import android.graphics.Bitmap
import android.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private const val SIDE = 108

/** Android shows the middle two thirds of an adaptive icon, cut to a circle. */
class ChatFaceDrawnTest {
    private val face = Face("Lan Anh", "p1", fill = Color.BLUE, ink = Color.WHITE)

    // Requirement: NOT-27
    @Test
    fun a_picture_fills_the_part_of_the_icon_that_is_shown() {
        val picture = Bitmap.createBitmap(40, 20, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.RED) }

        val icon = drawn(face, picture, SIDE)

        for ((x, y) in listOf(54 to 54, 20 to 54, 88 to 54, 54 to 20, 54 to 88)) assertEquals("$x,$y", Color.RED, icon.getPixel(x, y))
    }

    // Requirement: NOT-27
    @Test
    fun without_a_picture_the_initials_are_written_on_the_names_colour() {
        val icon = drawn(face, null, SIDE)

        assertEquals(Color.BLUE, icon.getPixel(2, 2))
        assertTrue((30..78).any { x -> (30..78).any { y -> icon.getPixel(x, y) == Color.WHITE } })
    }
}

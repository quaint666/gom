package io.github.quaint666.gom.core.screens

import android.graphics.Bitmap
import androidx.compose.ui.test.junit4.v2.createComposeRule
import io.github.quaint666.gom.core.Crop
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

/** The screen that places a photo before it is sent. */
class CropPageTest {
    @get:Rule val screen = createComposeRule()
    private val saved = mutableListOf<Crop?>()
    private var cancelled = false

    private fun open(moving: Boolean = false) {
        val photo = Bitmap.createBitmap(800, 400, Bitmap.Config.ARGB_8888)
        screen.setContent {
            GomLook("en", null) { CropPage(photo, 1f, moving, cover = false, save = { saved += it }, cancel = { cancelled = true }) }
        }
        screen.await("Save picture")
    }

    // Requirement: MED-13
    @Test
    fun what_is_saved_is_the_part_under_the_window() {
        open()
        screen.tap("Save picture")
        screen.tap("Zoom in")
        screen.tap("Save picture")

        screen.runOnIdle {
            assertEquals(Crop(0.25, 0.0, 1.0), saved.first())
            assertEquals(0.8, saved.last()!!.size, 0.000_01)
        }
    }

    // Requirement: MED-13
    @Test
    fun a_moving_picture_is_saved_whole_and_cancel_saves_nothing() {
        open(moving = true)
        screen.words("Zoom in").assertDoesNotExist()
        screen.tap("Cancel")
        screen.runOnIdle {
            assertEquals(true, cancelled)
            assertEquals(0, saved.size)
        }
        screen.tap("Save picture")
        screen.runOnIdle { assertEquals(listOf<Crop?>(null), saved) }
    }
}

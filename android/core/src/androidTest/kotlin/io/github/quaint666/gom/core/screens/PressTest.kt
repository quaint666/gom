package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class PressTest {
    @get:Rule
    val screen = createComposeRule()

    // Requirement: UX-28
    @Test
    fun a_press_is_a_soft_tint_not_a_dark_box() {
        screen.setContent {
            GomLook("en", null, Shade("light")) {
                Box(Modifier.testTag("pressed").size(64.dp).clickable {}.background(Color.White))
            }
        }

        screen.onNodeWithTag("pressed").performTouchInput { down(center) }
        screen.mainClock.advanceTimeBy(500)
        val red = screen.onNodeWithTag("pressed").captureToImage().toPixelMap()[10, 10].red

        // Tinted, and far lighter than the 30% black Compose draws by itself (0.7).
        assertTrue("$red", red < 0.999f)
        assertTrue("$red", red > 0.8f)
    }
}

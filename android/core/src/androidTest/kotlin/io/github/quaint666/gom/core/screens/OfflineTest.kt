package io.github.quaint666.gom.core.screens

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createComposeRule
import io.github.quaint666.gom.shared.Lists
import org.junit.Rule
import org.junit.Test

/** What is said where there is no connection. */
class OfflineTest {
    @get:Rule val screen = createComposeRule()

    // Requirement: UX-39
    @Test
    fun while_the_bar_is_up_an_error_box_says_nothing_about_the_connection_and_still_says_anything_else() {
        var up by mutableStateOf(true)
        var network = ""
        screen.setContent {
            GomLook("en", "ngoc") {
                network = LocalWords.current.errors.network
                CompositionLocalProvider(LocalBarShown provides up) {
                    ErrorBox(network)
                    ErrorBox("Something else went wrong")
                }
            }
        }
        screen.waitForIdle()
        screen.words(network).assertDoesNotExist()
        screen.words("Something else went wrong").assertExists()

        up = false

        screen.words(network).assertExists()
    }
}

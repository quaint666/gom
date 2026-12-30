package io.github.quaint666.gom.core.screens

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createComposeRule
import io.github.quaint666.gom.shared.Lists
import androidx.compose.ui.Modifier
import io.github.quaint666.gom.core.Doors
import io.github.quaint666.gom.core.Failure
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

    // Requirement: UX-40
    @Test
    fun a_press_that_failed_without_a_connection_is_told_of_and_the_notice_goes_by_itself() {
        lateinit var sending: Sending
        var told = ""
        var shown by mutableStateOf<String?>(null)
        screen.setContent {
            GomLook("en", "ngoc") {
                told = LocalWords.current.errors.notDone
                CompositionLocalProvider(LocalBarShown provides true, LocalNotice provides { said: String -> shown = said }) {
                    sending = rememberSending()
                    shown?.let { Notice(it, Modifier) { shown = null } }
                }
            }
        }
        screen.waitForIdle()
        screen.mainClock.autoAdvance = false

        screen.runOnIdle { sending.send({ Doors.Answered.Refused(Failure("network")) }) {} }
        screen.waitUntil(10_000) {
            screen.mainClock.advanceTimeByFrame()
            shown != null
        }
        screen.mainClock.advanceTimeBy(100)
        screen.words(told).assertExists()
        screen.mainClock.advanceTimeBy(5_000)

        screen.words(told).assertDoesNotExist()
    }
}

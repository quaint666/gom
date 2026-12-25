package io.github.quaint666.gom.core

import androidx.compose.foundation.text.BasicText
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import io.github.quaint666.gom.shared.EnWords
import io.github.quaint666.gom.shared.ViWords
import io.github.quaint666.gom.shared.Words
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class UpdateScreenTest {
    @get:Rule val screen = createComposeRule()

    private var updates = 0
    private var signedOut = 0

    private fun show(words: Words = EnWords, signOut: () -> SignOut.Result = { SignOut.Result.DONE }) {
        screen.setContent {
            UpdateScreen(words, "ngoc", signOut, onSignedOut = { signedOut++ }, onUpdate = { updates++ })
        }
    }

    private fun shown(words: String) = screen.onNodeWithText(words).assertIsDisplayed()

    // Requirement: PLT-38
    @Test
    fun it_says_why_and_that_unsent_messages_are_kept() {
        show()

        shown("Update Gom")
        shown("This version of Gom is too old. Update it from Google Play to go on. Unsent messages are kept.")
        shown("Update")
        shown("Sign out")
    }

    // Requirement: PLT-38, ACC-14
    @Test
    fun it_speaks_vietnamese() {
        show(ViWords)

        shown("Hãy cập nhật Gom")
        shown("Bản Gom này đã cũ. Cập nhật từ Google Play để dùng tiếp. Tin chưa gửi vẫn được giữ.")
        shown("Cập nhật")
        shown("Đăng xuất")
    }

    // Requirement: PLT-38
    @Test
    fun update_is_the_way_to_the_new_release() {
        show()

        screen.onNodeWithText("Update").performClick()

        screen.runOnIdle { assertEquals(1, updates) }
        assertEquals("https://play.google.com/store/apps/details?id=io.github.quaint666.gom", playStore("io.github.quaint666.gom").dataString)
    }

    // Requirement: PLT-38
    @Test
    fun signing_out_is_asked_once_and_leaves_the_screen_to_the_app() {
        val asked = AtomicInteger()
        val answer = CountDownLatch(1)
        show { asked.incrementAndGet(); answer.await(10, TimeUnit.SECONDS); SignOut.Result.DONE }

        screen.onNodeWithText("Sign out").performClick()
        screen.onNodeWithText("Sign out").assertIsNotEnabled().performClick()
        answer.countDown()

        screen.waitUntil(5_000) { signedOut == 1 }
        assertEquals(1, asked.get())
    }

    // Requirement: PLT-38
    @Test
    fun a_sign_out_that_did_not_reach_gom_says_so_and_stays() {
        show { SignOut.Result.NO_CONNECTION }

        screen.onNodeWithText("Sign out").performClick()

        screen.waitForIdle()
        screen.waitUntil(5_000) { runCatching { shown("No connection. Check your network and try again.") }.isSuccess }
        shown("Update Gom")
        assertEquals(0, signedOut)
    }

    // Requirement: PLT-38
    @Test
    fun the_screen_stands_in_place_of_everything_else() {
        screen.setContent {
            UpdateGate(tooOld = true, update = { BasicText("update") }) { BasicText("chats") }
        }

        shown("update")
        screen.onNodeWithText("chats").assertDoesNotExist()
    }
}

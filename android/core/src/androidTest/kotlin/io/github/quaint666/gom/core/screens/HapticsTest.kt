package io.github.quaint666.gom.core.screens

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.hapticfeedback.HapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.test.swipeRight
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.last
import io.github.quaint666.gom.core.chats.list
import io.github.quaint666.gom.core.chats.said
import io.github.quaint666.gom.core.thread.history
import io.github.quaint666.gom.core.thread.message
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/** What is felt under the finger. */
class HapticsTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server
    private val felt = mutableListOf<HapticFeedbackType>()

    @Before
    fun start() {
        phone.kept.language = "en"
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 503)
        server.route("GET /api/me", 200, ME)
        server.route("GET /api/conversations/c/reads", 200, """{"enabled":true,"reads":[],"delivered":[]}""")
        server.route("POST /api/conversations/c/read", 204)
        server.route("POST /api/conversations/c/delivered", 204)
        server.route("GET /api/conversations/c/messages", 200, history(message(1, "swipe or hold me")))
        server.route("GET /api/conversations", 200, list(chat("c", "Lan") { put("lastSeq", 1).put("lastReadSeq", 1); last(said("the last one")) }))
        server.socket(object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                webSocket.send("""{"t":"ready","v":null}""")
            }
        })
        val gom = phone.gom()
        val recorded = object : HapticFeedback {
            override fun performHapticFeedback(hapticFeedbackType: HapticFeedbackType) {
                felt.add(hapticFeedbackType)
            }
        }
        screen.setContent { CompositionLocalProvider(LocalHapticFeedback provides recorded) { GomScreens(gom, browse = {}, update = {}) } }
        screen.await("the last one")
    }

    @After
    fun stop() = phone.close()

    private fun open() {
        screen.onNode(hasText("Lan") and hasClickAction()).performClick()
        screen.await("swipe or hold me")
    }

    private fun message() = screen.onNodeWithText("swipe or hold me", useUnmergedTree = true)

    // no requirement: proposed and not yet approved, the ticks under the finger
    @Test
    fun a_held_message_ticks_as_its_menu_opens() {
        open()

        message().performTouchInput { longClick(durationMillis = 800) }
        screen.waitForIdle()

        assertEquals(listOf(HapticFeedbackType.LongPress), felt)
    }

    // no requirement: proposed and not yet approved, the ticks under the finger
    @Test
    fun a_held_chat_row_ticks() {
        screen.onNode(hasText("Lan") and hasClickAction()).performTouchInput { longClick(durationMillis = 800) }
        screen.waitForIdle()

        assertEquals(listOf(HapticFeedbackType.LongPress), felt)
    }

    // no requirement: proposed and not yet approved, the ticks under the finger
    @Test
    fun a_swipe_far_enough_to_reply_ticks_once_and_a_short_one_not_at_all() {
        open()

        message().performTouchInput { swipeRight(startX = centerX, endX = centerX + 30.0f * density) }
        screen.waitForIdle()
        assertEquals(emptyList<HapticFeedbackType>(), felt)
        message().performTouchInput { swipeRight(startX = centerX, endX = centerX + 150.0f * density) }
        screen.waitForIdle()

        assertEquals(listOf(HapticFeedbackType.GestureThresholdActivate), felt)
    }

    // no requirement: proposed and not yet approved, the ticks under the finger
    @Test
    fun a_pull_far_enough_to_reload_ticks_once() {
        screen.onNode(hasText("Lan") and hasClickAction()).performTouchInput {
            swipeDown(startY = centerY, endY = centerY + 300.0f * density, durationMillis = 600)
        }
        screen.waitForIdle()

        assertEquals(listOf(HapticFeedbackType.GestureThresholdActivate), felt)
    }
}

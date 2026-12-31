package io.github.quaint666.gom.core.screens

import android.view.KeyEvent
import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.compose.ui.input.key.KeyEvent as ComposeKeyEvent
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyPress
import androidx.compose.ui.test.performTextInput
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.last
import io.github.quaint666.gom.core.chats.list
import io.github.quaint666.gom.core.chats.said
import io.github.quaint666.gom.core.thread.history
import io.github.quaint666.gom.core.thread.message
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test

private const val SEND = "POST /api/conversations/c/messages"
private const val FACTS = """{"release":"4.0.0","limits":{"encryption":false},"reactions":[]}"""
private const val ENCRYPTING = """{"release":"4.0.0","limits":{"encryption":true},"reactions":[]}"""

/** Writing in a conversation, against a server on the phone. */
class SendingTest {
    @get:Rule val screen = createAndroidComposeRule<ComponentActivity>()
    private val phone = Phone()
    private val server get() = phone.server

    @Before
    fun signedIn() {
        phone.kept.language = "en"
        // Read before: without them a message would wait, as it cannot be told whether its chat is encrypted.
        phone.kept.client = FACTS
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 503)
        server.route("GET /api/me", 200, ME)
        server.route("GET /api/conversations", 200, list(chat("c", "Lan") { last(said("the last one")) }))
        server.route("GET /api/conversations/c/messages", 200, history(message(1, "the last one")))
        server.connects()
    }

    @After
    fun stop() = phone.close()

    private fun open() {
        val gom = phone.gom()
        // As the app's own activity has it, so that the keyboard takes room from the screen.
        screen.runOnUiThread { screen.activity.enableEdgeToEdge() }
        screen.setContent { GomScreens(gom, browse = {}, update = {}) }
        screen.await("the last one")
        screen.onNode(hasText("Lan") and hasClickAction()).performClick()
        screen.waitUntil(10_000) { screen.onAllNodes(hasSetTextAction() and hasContentDescription("Type a message")).fetchSemanticsNodes().isNotEmpty() }
    }

    private fun field() = screen.onNode(hasSetTextAction() and hasContentDescription("Type a message"))

    private fun send() = screen.onNode(hasContentDescription("Send") and hasClickAction()).performClick()

    private fun sent() = server.sent(SEND).map { JSONObject(it) }

    private fun answer(body: String) = message(2, body, from = "u1", name = "Minh Tâm").toString()

    // Requirement: MSG-18, MSG-44
    @Test
    fun what_is_typed_is_sent_by_the_button_and_the_field_empties() {
        server.route(SEND, 200, answer("xin chào"))
        open()

        field().performTextInput("  xin chào  ")
        send()

        screen.await("xin chào")
        screen.waitUntil(10_000) { sent().isNotEmpty() }
        assertEquals("xin chào", sent().single().getString("body"))
        assertEquals("", field().holds())
        screen.onNode(hasText("xin chào")).assertIsDisplayed()
    }

    // Requirement: MSG-18
    @Test
    fun enter_on_a_keyboard_sends_and_with_shift_does_not() {
        server.route(SEND, 200, answer("by key"))
        open()
        field().performTextInput("by key")

        fun press(meta: Int) = ComposeKeyEvent(KeyEvent(0, 0, KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ENTER, 0, meta))
        field().performKeyPress(press(KeyEvent.META_SHIFT_ON))
        assertEquals(emptyList<JSONObject>(), sent())
        field().performKeyPress(press(0))

        screen.waitUntil(10_000) { sent().isNotEmpty() }
    }

    // Requirement: MSG-7, MSG-8
    @Test
    fun a_refused_message_says_why_and_offers_to_send_it_again_or_delete_it() {
        server.route(SEND, 403, """{"error":"not_friends"}""")
        open()
        field().performTextInput("refused words")
        send()

        screen.await("Send again")
        screen.tap("Delete")

        screen.waitUntil(10_000) { screen.onAllNodes(hasText("refused words")).fetchSemanticsNodes().isEmpty() }
    }

    // Requirement: MSG-9, DLV-14
    @Test
    fun a_message_that_could_not_go_waits_on_the_phone_and_is_not_shown_as_sent() {
        server.route(SEND, 503)
        open()
        field().performTextInput("waiting words")
        send()

        screen.await("Will try again")
        screen.onNode(hasText("waiting words")).assertIsDisplayed()
        assertEquals(listOf("waiting words"), phone.copies.outbox().map { it.second.getString("body") })
    }

    // Requirement: MSG-67
    @Test
    fun words_typed_and_not_sent_are_there_on_coming_back_to_the_chat() {
        open()
        field().performTextInput("half a sentence")

        screen.onNode(hasContentDescription("Back")).performClick()
        screen.onNode(hasText("Lan") and hasClickAction()).performClick()

        screen.waitUntil(10_000) { screen.onAllNodes(hasSetTextAction() and hasText("half a sentence")).fetchSemanticsNodes().isNotEmpty() }
    }

    // Requirement: ACC-27
    @Test
    fun signing_out_with_a_message_unsent_says_how_many_and_asks_first() {
        server.route(SEND, 503)
        server.route("DELETE /api/session", 204)
        open()
        field().performTextInput("unsent")
        send()
        screen.await("Will try again")
        screen.onNode(hasContentDescription("Back")).performClick()
        // The tabs are away while the keyboard is up (UX-44), and a slow machine takes a moment to put it down.
        screen.await("Settings")
        screen.onNode(hasText("Settings") and hasClickAction()).performClick()

        // Settings draws after the tap on its tab; a slow machine is not there yet.
        screen.await("Sign out")
        screen.tap("Sign out")

        screen.await("1 unsent message will be deleted.")
        assertEquals(emptyList<String>(), server.sent("DELETE /api/session"))
        screen.tap("Cancel")
        screen.onNode(hasText("1 unsent message will be deleted.")).assertDoesNotExist()
    }

    // Requirement: E2E-38
    @Test
    fun with_encryption_on_nothing_can_be_written_into_a_one_to_one_chat() {
        phone.kept.client = ENCRYPTING
        val gom = phone.gom()
        screen.setContent { GomScreens(gom, browse = {}, update = {}) }
        screen.await("the last one")
        screen.onNode(hasText("Lan") and hasClickAction()).performClick()

        screen.await("Enter your recovery key to send from this device.")
        field().assertDoesNotExist()
    }
}

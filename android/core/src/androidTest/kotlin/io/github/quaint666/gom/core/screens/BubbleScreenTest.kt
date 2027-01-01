package io.github.quaint666.gom.core.screens

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.last
import io.github.quaint666.gom.core.chats.list
import io.github.quaint666.gom.core.chats.said
import io.github.quaint666.gom.core.thread.history
import io.github.quaint666.gom.core.thread.message
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test

private const val SEND = "POST /api/conversations/c/messages"
private const val FACTS = """{"release":"4.0.0","limits":{"encryption":false,"messageChars":4000},"reactions":["👍","❤️"]}"""

/** The one chat a bubble shows. */
class BubbleScreenTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server
    private val opened = mutableListOf<String>()
    @Volatile private var gone = false

    @Before
    fun signedIn() {
        phone.kept.language = "en"
        phone.kept.client = FACTS
        phone.copies.belongTo("u1")
        phone.copies.keepMe(ME)
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 200, FACTS)
        server.route("GET /api/me", 200, ME)
        server.route("GET /api/conversations/c/messages", 200, history(message(1, "in the bubble")))
        server.route("POST /api/conversations/c/read", 204)
        server.route("POST /api/conversations/c/delivered", 204)
        server.connects()
    }

    @After
    fun stop() = phone.close()

    private fun list(hidden: Boolean = false, id: String = "c") =
        server.route("GET /api/conversations", 200, list(chat(id, "Lan") {
            put("hidden", hidden)
            last(said("the last one"))
        }))

    private fun start() {
        val gom = phone.gom()
        screen.setContent { BubbleScreen(gom, "c", full = { opened += it }, back = {}, gone = { gone = true }) }
    }

    private fun there(description: String) = screen.onAllNodes(hasContentDescription(description)).fetchSemanticsNodes().isNotEmpty()

    private fun press(description: String) {
        screen.waitUntil(10_000) { there(description) }
        screen.onNode(hasContentDescription(description) and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)
    }

    // Requirement: NOT-27
    @Test
    fun the_bubble_shows_its_chat_and_the_message_field_and_no_list() {
        list()
        start()

        screen.await("in the bubble")
        screen.onNode(hasSetTextAction()).assertExists()
        screen.words("the last one").assertDoesNotExist()
    }

    // Requirement: NOT-27
    @Test
    fun a_message_sent_from_the_bubble_goes_to_that_chat() {
        list()
        server.route(SEND, 200, message(2, "from here", from = "u1").put("conversationId", "c").toString())
        start()
        screen.await("in the bubble")

        screen.onNode(hasSetTextAction()).performTextInput("from here")
        press("Send")

        screen.waitUntil(10_000) { server.sent(SEND).isNotEmpty() }
        assertEquals(1, server.sent(SEND).size)
    }

    // Requirement: NOT-27
    @Test
    fun the_chats_information_opens_the_full_app() {
        list()
        start()

        press("Conversation info")

        screen.runOnIdle { assertEquals(listOf("/c/c"), opened) }
    }

    // Requirement: NOT-28
    @Test
    fun a_chat_hidden_meanwhile_closes_the_bubble() {
        list(hidden = true)
        start()

        screen.waitUntil(10_000) { gone }
    }

    // Requirement: NOT-27
    @Test
    fun a_chat_that_is_not_the_persons_any_more_closes_the_bubble() {
        list(id = "d")
        start()

        screen.waitUntil(10_000) { gone }
    }

    // Requirement: ACC-36
    @Test
    fun signed_out_the_bubble_closes_showing_nothing() {
        phone.cookies.put("__Host-gom", null)
        list()
        start()

        screen.waitUntil(10_000) { gone }
        screen.words("in the bubble").assertDoesNotExist()
    }
}

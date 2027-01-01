package io.github.quaint666.gom.core.screens

import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDisplayed
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.last
import io.github.quaint666.gom.core.chats.list
import io.github.quaint666.gom.core.chats.said
import io.github.quaint666.gom.core.thread.event
import io.github.quaint666.gom.core.thread.history
import io.github.quaint666.gom.core.thread.message
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test

private const val MESSAGES = "GET /api/conversations/c/messages"

/** Reading a conversation, against a server on the phone. */
class ConversationTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server
    private val sockets = LinkedBlockingQueue<WebSocket>()

    @Before
    fun signedIn() {
        phone.kept.language = "en"
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 503)
        server.route("GET /api/me", 200, ME)
        server.route("GET /api/conversations/c/reads", 200, """{"enabled":true,"reads":[],"delivered":[]}""")
        server.route("POST /api/conversations/c/read", 204)
        server.route("POST /api/conversations/c/delivered", 204)
        server.socket(object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                sockets.add(webSocket)
                webSocket.send("""{"t":"ready","v":null}""")
            }
        })
    }

    @After
    fun stop() = phone.close()

    /** The list with one chat of [last] events, [unread] of them new, then that chat opened. */
    private fun open(last: Long, unread: Int = 0, onTop: () -> Boolean = { true }) {
        server.route("GET /api/conversations", 200, list(chat("c", "Lan") {
            put("lastSeq", last).put("lastReadSeq", last - unread).put("unread", unread).put("deliveredSeq", last)
            last(said("the last one"))
        }))
        val gom = phone.gom()
        screen.setContent { CompositionLocalProvider(LocalOnTop provides onTop()) { GomScreens(gom, browse = {}, update = {}) } }
        screen.await("the last one")
        screen.onNode(hasText("Lan") and hasClickAction()).performClick()
    }

    private fun messages(numbers: LongRange) = numbers.map { message(it) }.toTypedArray()

    private fun shown(words: String) = screen.onNode(hasText(words)).isDisplayed()

    private fun top(words: String) = screen.onNode(hasText(words)).fetchSemanticsNode().boundsInRoot.top

    private fun push(number: Long, message: JSONObject, kind: String = "created") {
        checkNotNull(sockets.peek() ?: sockets.poll(10, TimeUnit.SECONDS)) { "no socket" }.send(event(number, message, kind))
    }

    private fun reads(words: String) = SemanticsMatcher("said $words") { node ->
        node.config.getOrElseNullable(SemanticsProperties.ContentDescription) { null }?.any { words in it } == true
    }

    // Requirement: MSG-65
    @Test
    fun what_the_phone_kept_is_shown_while_the_server_does_not_answer() {
        phone.copies.belongTo("u1")
        phone.copies.begin("c", 1)
        phone.copies.page("c", listOf(message(1, "kept from before")), 1, null, false)
        server.route(MESSAGES, 503)

        open(last = 1)

        screen.await("kept from before")
    }

    // Requirement: MSG-65
    @Test
    fun what_the_phone_kept_is_there_in_the_first_frame_of_the_chat() {
        phone.copies.belongTo("u1")
        phone.copies.begin("c", 1)
        phone.copies.page("c", listOf(message(1, "kept from before")), 1, null, false)
        server.route(MESSAGES, 503)
        server.route("GET /api/conversations", 200, list(chat("c", "Lan") { put("lastSeq", 1); last(said("the last one")) }))
        val gom = phone.gom()
        screen.setContent { GomScreens(gom, browse = {}, update = {}) }
        screen.await("the last one")

        screen.mainClock.autoAdvance = false
        screen.onNode(hasText("Lan") and hasClickAction()).performClick()
        screen.mainClock.advanceTimeByFrame()

        screen.onNodeWithTag(THREAD).assertExists()
        screen.onNode(hasText("kept from before")).assertExists()
    }

    // Requirement: MSG-65, DLV-12
    @Test
    fun a_conversation_that_could_not_be_fetched_is_fetched_when_the_connection_returns() {
        server.route(MESSAGES, 503)
        server.route(MESSAGES, 200, history(message(1, "fetched later")))
        open(last = 1)
        screen.waitUntil(10_000) { screen.onAllNodes(hasText("Lan")).fetchSemanticsNodes().isNotEmpty() && sockets.isNotEmpty() }
        screen.waitUntil(10_000) { server.addresses(MESSAGES, "Origin").isNotEmpty() }

        sockets.take().close(1012, "restarting")

        screen.await("fetched later")
    }

    // Requirement: UX-20
    @Test
    fun a_press_on_a_message_closes_the_keyboard_and_a_drag_does_not() {
        server.route(MESSAGES, 200, history(message(1, "first words"), message(2, "second words") {
            put("reply", JSONObject().put("id", "m0").put("sender", JSONObject().put("id", "u2").put("displayName", "Lan")).put("snippet", "quoted words"))
        }))
        open(last = 2)
        screen.await("second words")
        val field = screen.onNode(hasSetTextAction())
        field.performClick()
        field.assertIsFocused()

        screen.onNodeWithTag(THREAD).performTouchInput { swipeDown() }
        field.assertIsFocused()

        screen.onNode(hasText("first words")).performClick()
        field.assertIsNotFocused()

        // Also where the press is taken by what is under it: a quoted message leads to the one quoted.
        field.performClick()
        field.assertIsFocused()
        screen.onNode(hasText("quoted words") and hasClickAction()).performClick()
        field.assertIsNotFocused()
    }

    // Requirement: MSG-55
    @Test
    fun messages_stand_oldest_first_under_a_day_and_each_is_read_as_one_item() {
        server.route(MESSAGES, 200, history(message(1, "first words"), message(2, "second words")))

        open(last = 2)
        screen.await("second words")

        assertTrue(top("01/12/2026") < top("first words"))
        assertTrue(top("first words") < top("second words"))
        screen.onNode(reads("Lan. first words")).assertIsDisplayed()
    }

    // Requirement: MSG-41
    @Test
    fun a_chat_with_unread_messages_opens_with_the_first_of_them_at_the_top() {
        server.route(MESSAGES, 200, history(*messages(1L..50L)))

        open(last = 50, unread = 30)
        screen.await("message 21")

        screen.waitUntil(10_000) { shown("30 new messages") }
        assertTrue(top("30 new messages") - screen.onNodeWithTag(THREAD).fetchSemanticsNode().boundsInRoot.top < 200)
        screen.onNode(hasText("message 50")).assertDoesNotExist()
        // Its newest message is not on screen, so it is not read (MSG-20).
        assertEquals(emptyList<String>(), server.sent("POST /api/conversations/c/read"))
    }

    // Requirement: MSG-42
    @Test
    fun a_new_message_comes_into_view_while_the_newest_is_in_view() {
        server.route(MESSAGES, 200, history(*messages(1L..40L)))
        open(last = 40)
        screen.await("message 40")

        push(41, message(41, "just now"))

        screen.await("just now")
        screen.onNode(hasText("just now")).assertIsDisplayed()
    }

    // Requirement: MSG-43
    @Test
    fun further_up_a_new_message_moves_nothing_and_a_button_counts_it_and_goes_to_it() {
        server.route(MESSAGES, 200, history(*messages(1L..50L)))
        open(last = 50)
        screen.await("message 50")
        screen.onNodeWithTag(THREAD).performScrollToIndex(25)
        val before = top("message 24")

        push(51, message(51, "just now"))
        screen.await("1 new message")

        assertEquals(before, top("message 24"))
        screen.onNode(hasContentDescription("1 new message") and hasClickAction()).performClick()
        screen.waitUntil(10_000) { shown("just now") }
    }

    // Requirement: MSG-5, MSG-45
    @Test
    fun older_messages_are_loaded_above_the_one_being_read_which_stays_where_it_is() {
        server.route(MESSAGES, 200, history(*messages(51L..100L), hasMore = true))
        server.route(MESSAGES, 200, history(*messages(1L..50L)))
        open(last = 100)
        screen.await("message 100")
        screen.onNodeWithTag(THREAD).performScrollToIndex(45)
        val before = top("message 51")

        screen.tapOlder()

        screen.await("message 50")
        assertEquals(before, top("message 51"))
    }

    private fun ComposeContentTestRule.tapOlder() =
        onNode(hasText("Load older messages") and hasClickAction()).performClick()

    // Requirement: DLV-10, MSG-20
    @Test
    fun a_chat_is_read_when_its_newest_message_is_on_screen() {
        server.route(MESSAGES, 200, history(*messages(1L..40L)))
        open(last = 40, unread = 1)

        screen.waitUntil(10_000) { server.sent("POST /api/conversations/c/read").isNotEmpty() }

        assertEquals("""{"seq":40}""", server.sent("POST /api/conversations/c/read").first())
    }

    // Requirement: DLV-10, MSG-20
    @Test
    fun a_message_arriving_behind_another_window_is_not_read() {
        server.route(MESSAGES, 200, history(*messages(1L..3L)))
        var onTop by mutableStateOf(true)
        open(last = 3) { onTop }
        screen.await("message 3")
        onTop = false
        screen.waitForIdle()

        push(4, message(4, "while covered"))
        screen.await("while covered")
        assertTrue(server.sent("POST /api/conversations/c/read").none { """"seq":4""" in it })

        onTop = true
        screen.waitUntil(10_000) { server.sent("POST /api/conversations/c/read").any { """"seq":4""" in it } }
    }

    // Requirement: MSG-10
    @Test
    fun a_message_taken_back_loses_its_words_on_screen_and_on_the_phone() {
        server.route(MESSAGES, 200, history(message(1, "regretted words")))
        open(last = 1)
        screen.await("regretted words")

        push(2, message(1, "") { put("deleted", true) }, "deleted")

        screen.await("This message was taken back")
        screen.onNode(hasText("regretted words")).assertDoesNotExist()
        assertEquals(listOf(""), phone.copies.messages("c").map { it.optString("body") })
    }

    // Requirement: MSG-36
    @Test
    fun your_message_shows_sent_and_then_delivered() {
        server.route(MESSAGES, 200, history(message(1, "mine", from = "u1", name = "Minh Tâm")))
        open(last = 1)
        screen.await("mine")
        screen.waitUntil(10_000) { screen.onAllNodes(reads("Sent")).fetchSemanticsNodes().isNotEmpty() }

        sockets.peek()!!.send("""{"t":"delivered","c":"c","u":"p-c","seq":1}""")

        screen.waitUntil(10_000) { screen.onAllNodes(reads("Delivered")).fetchSemanticsNodes().isNotEmpty() }
    }
}

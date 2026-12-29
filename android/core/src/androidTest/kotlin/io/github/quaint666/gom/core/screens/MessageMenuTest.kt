package io.github.quaint666.gom.core.screens

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeRight
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.last
import io.github.quaint666.gom.core.chats.list
import io.github.quaint666.gom.core.chats.said
import io.github.quaint666.gom.core.thread.history
import io.github.quaint666.gom.core.thread.message
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test

private const val SEND = "POST /api/conversations/c/messages"
private const val OF_THEIRS = "/api/conversations/c/messages/m1"
private const val OF_MINE = "/api/conversations/c/messages/m2"
private const val FACTS = """{"release":"4.0.0","limits":{"quoteChars":100},"reactions":["👍","❤️"]}"""

/** A message's menu, replies and reactions, against a server on the phone. */
class MessageMenuTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server

    @Before
    fun signedIn() {
        phone.kept.language = "en"
        phone.kept.client = FACTS
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 200, FACTS)
        server.route("GET /api/me", 200, ME)
        server.connects()
    }

    @After
    fun stop() = phone.close()

    /** Into the chat: their words and mine, then [more] lines of theirs, all read. */
    private fun open(more: Int = 0) {
        // Set here and once: the server on the phone serves a second answer for a request only after the first.
        val last = 2L + more
        server.route("GET /api/conversations", 200, list(chat("c", "Lan") { put("lastSeq", last).put("lastReadSeq", last).last(said("the last one")) }))
        val lines = (3L..last).map { message(it, "line $it") }.toTypedArray()
        server.route("GET /api/conversations/c/messages", 200,
            history(message(1, "their words"), message(2, "my words", from = "u1", name = "Minh Tâm"), *lines))
        val gom = phone.gom()
        screen.setContent { GomScreens(gom, browse = {}, update = {}) }
        screen.await("the last one")
        screen.onNode(hasText("Lan") and hasClickAction()).performClick()
        if (more == 0) screen.await("their words")
        else screen.waitUntil(10_000) { screen.onAllNodes(described("line $last")).fetchSemanticsNodes().isNotEmpty() }
        screen.waitUntil(10_000) { screen.onAllNodes(hasSetTextAction()).fetchSemanticsNodes().isNotEmpty() }
    }

    /** The message itself, which TalkBack reads as one. */
    private fun of(words: String) = screen.onNode(described(words))

    private fun described(words: String) = SemanticsMatcher("message $words") { node ->
        node.config.getOrElseNullable(SemanticsProperties.ContentDescription) { null }?.any { words in it } == true
    }

    private fun menu(words: String) = of(words).performSemanticsAction(SemanticsActions.OnLongClick)

    private fun field() = screen.onNode(hasSetTextAction())

    private fun send() = screen.onNode(hasContentDescription("Send") and hasClickAction()).performClick()

    private fun requested(request: String) = screen.waitUntil(10_000) { server.sent(request).isNotEmpty() }

    // no requirement: the look; a note floats over the chat, as the pages' does, and moves nothing
    @Test
    fun a_short_note_takes_no_room_from_the_chat() {
        // A screenful: a short chat hangs from the top, where a row of the note's own would move nothing.
        open(more = 28)
        val before = of("line 30").fetchSemanticsNode().boundsInRoot

        menu("line 29")
        screen.tap("Copy")
        screen.await("Message copied.")

        assertEquals(before, of("line 30").fetchSemanticsNode().boundsInRoot)
    }

    // Requirement: MSG-12
    @Test
    fun a_reply_from_the_menu_quotes_the_message_and_names_it_to_the_server() {
        server.route(SEND, 503)
        open()
        menu("their words")

        screen.tap("Reply")
        screen.await("Replying to Lan")
        field().performTextInput("an answer")
        send()

        requested(SEND)
        assertEquals("m1", JSONObject(server.sent(SEND).first()).getString("replyTo"))
        screen.onNode(hasText("Replying to Lan")).assertDoesNotExist()
    }

    // Requirement: MSG-12
    @Test
    fun cancelling_a_reply_keeps_the_words_typed() {
        open()
        menu("their words")
        screen.tap("Reply")
        field().performTextInput("still here")

        screen.onNode(hasContentDescription("Cancel reply")).performClick()

        screen.onNode(hasText("Replying to Lan")).assertDoesNotExist()
        assertEquals("still here", field().holds())
    }

    // Requirement: MSG-31
    @Test
    fun dragging_someone_elses_message_right_starts_a_reply() {
        open()

        // The words themselves: the row is one item to TalkBack, as wide as the screen, and the finger must land on the bubble.
        screen.onNode(hasText("their words"), useUnmergedTree = true).performTouchInput { swipeRight(startX = centerX, endX = centerX + 500f) }

        screen.await("Replying to Lan")
    }

    // Requirement: MSG-13
    @Test
    fun an_emoji_from_the_menu_is_put_on_the_message() {
        server.route("PUT $OF_THEIRS/reaction", 204)
        open()
        menu("their words")

        screen.onNode(hasContentDescription("React with 👍")).performClick()

        requested("PUT $OF_THEIRS/reaction")
        assertEquals("👍", JSONObject(server.sent("PUT $OF_THEIRS/reaction").single()).getString("emoji"))
    }

    // Requirement: MSG-33, MSG-13
    @Test
    fun a_reaction_names_who_chose_it_and_your_own_can_be_taken_back_there() {
        val mine = JSONObject().put("emoji", "👍").put("users", JSONArray().put(JSONObject().put("id", "u1").put("displayName", "Minh Tâm")))
        server.forget("GET /api/conversations/c/messages")
        server.route("GET /api/conversations/c/messages", 200, history(message(1, "their words") { put("reactions", JSONArray().put(mine)) }))
        server.route("DELETE $OF_THEIRS/reaction", 204)
        open()

        screen.onNode(hasContentDescription("👍: You")).performClick()
        screen.tap("You · Tap to remove")

        requested("DELETE $OF_THEIRS/reaction")
    }

    // Requirement: MSG-38, MSG-10
    @Test
    fun your_own_offers_one_remove_which_asks_whether_for_everyone_or_for_you() {
        server.route("DELETE $OF_MINE", 204)
        open()
        menu("my words")
        screen.tap("Remove")
        screen.await("Remove this message?")
        assertEquals(emptyList<String>(), server.sent("DELETE $OF_MINE"))

        screen.tap("Take back for everyone")

        requested("DELETE $OF_MINE")
    }

    // Requirement: MSG-15
    @Test
    fun deleting_for_yourself_asks_first_and_cancel_keeps_it() {
        server.route("PUT $OF_THEIRS/hidden", 204)
        open()
        menu("their words")
        screen.tap("Delete for me")
        screen.await("Delete this message just for you? Others still see it.")
        screen.tap("Cancel")
        assertEquals(emptyList<String>(), server.sent("PUT $OF_THEIRS/hidden"))

        menu("their words")
        screen.tap("Delete for me")
        screen.tap("Delete for me")

        requested("PUT $OF_THEIRS/hidden")
    }

    // Requirement: MSG-11
    @Test
    fun editing_puts_the_words_in_the_field_and_sends_the_change() {
        server.route("PATCH $OF_MINE", 204)
        open()
        field().performTextInput("half typed")
        menu("my words")

        screen.tap("Edit")
        screen.await("Editing message")
        assertEquals("my words", field().holds())
        field().performTextInput(" changed")
        send()

        requested("PATCH $OF_MINE")
        screen.waitUntil(10_000) { field().holds() == "half typed" }
        assertEquals(emptyList<String>(), server.sent(SEND))
    }

    // Requirement: MSG-11, UX-13
    @Test
    fun a_change_the_server_refuses_stays_in_the_field() {
        server.route("PATCH $OF_MINE", 403, """{"error":"not_friends"}""")
        open()
        menu("my words")
        screen.tap("Edit")

        send()

        requested("PATCH $OF_MINE")
        screen.await("Editing message")
        assertEquals("my words", field().holds())
    }

    // Requirement: MSG-60
    @Test
    fun a_person_in_a_chat_of_two_is_not_offered_to_remove_the_others_message() {
        open()

        menu("their words")

        screen.onNode(hasText("Remove for everyone")).assertDoesNotExist()
        screen.onNode(hasText("Edit")).assertDoesNotExist()
    }

    // Requirement: MSG-57
    @Test
    fun copying_says_that_it_was() {
        open()
        menu("their words")

        screen.tap("Copy")

        screen.await("Message copied.")
    }
}

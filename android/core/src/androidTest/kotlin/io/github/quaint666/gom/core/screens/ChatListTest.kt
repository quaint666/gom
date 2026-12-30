package io.github.quaint666.gom.core.screens

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.last
import io.github.quaint666.gom.core.chats.list
import io.github.quaint666.gom.core.chats.said
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/** The chat list against a server on the phone. */
class ChatListTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server

    @Before
    fun signedIn() {
        phone.kept.language = "en"
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 503)
        server.route("GET /api/me", 200, ME)
        server.connects()
    }

    @After
    fun stop() = phone.close()

    private fun answers(vararg chats: org.json.JSONObject) {
        server.forget("GET /api/conversations")
        server.route("GET /api/conversations", 200, list(*chats))
    }

    private fun open() {
        val gom = phone.gom()
        screen.setContent { GomScreens(gom, browse = {}, update = {}) }
    }

    private fun top(words: String) = screen.onNode(hasText(words)).fetchSemanticsNode().boundsInRoot.top

    /** Twenty-six chats, "Chat 01" the newest. */
    private fun many(first: org.json.JSONObject? = null) =
        listOfNotNull(first) + (1..26).map { n -> "%02d".format(n) }.filter { "c$it" != first?.getString("id") }.map { chat("c$it", "Chat $it") }

    /** The list's own action in TalkBack's menu, which does what pulling does. */
    private fun reloadFromTalkBack() {
        val actions = screen.onNode(SemanticsMatcher.keyIsDefined(SemanticsActions.CustomActions)).fetchSemanticsNode()
            .config[SemanticsActions.CustomActions]
        screen.runOnUiThread { actions.single { it.label == "Try again" }.action() }
    }

    private fun kept(vararg chats: org.json.JSONObject) {
        phone.copies.belongTo("u1")
        phone.copies.keepList("u1", list(*chats))
        server.route("GET /api/conversations", 503)
    }

    // Requirement: UX-21
    @Test
    fun the_chats_the_phone_kept_are_there_in_the_first_frame_that_has_the_tabs() {
        kept(chat("a", "Lan") { last(said("see you")) })
        screen.mainClock.autoAdvance = false
        open()

        screen.framesUntil("Contacts")

        screen.onNode(hasText("see you", substring = true)).assertExists()
    }

    // Requirement: UX-22
    @Test
    fun a_sealed_last_line_is_not_said_to_fail_before_it_has_been_tried() {
        kept(chat("a", "Lan") {
            last(said("") {
                put("clientId", "k1").put("sealed", org.json.JSONObject().put("keyNumber", 0).put("device", "d9")
                    .put("ciphertext", "AA==").put("signature", "AA==").put("revision", 0))
            })
        })
        screen.mainClock.autoAdvance = false
        open()

        screen.framesUntil("Lan")

        screen.onNode(hasText("cannot be opened", substring = true)).assertDoesNotExist()
    }

    // Requirement: MSG-6
    @Test
    fun each_conversation_shows_its_last_message_and_unread_count_newest_first() {
        answers(chat("a", "Lan") { put("unread", 3).last(said("see you")) }, chat("b", "Hoa") { last(said("thanks")) })
        open()

        screen.await("see you")

        screen.onNode(hasText("Lan") and hasText("see you") and hasContentDescription("3 unread messages")).assertIsDisplayed()
        assertTrue(top("Lan") < top("Hoa"))
    }

    // Requirement: MSG-26, MSG-30, MSG-53
    @Test
    fun a_mention_a_mute_and_a_very_full_chat_are_marked() {
        answers(chat("a", "Cả nhà", "group") { put("unread", 100).put("mentioned", true).put("muted", true).last(said("@you dinner")) })
        open()

        screen.await("Lan: @you dinner")

        screen.onNode(
            hasText("Cả nhà") and hasContentDescription("You were mentioned", substring = true) and hasContentDescription("Muted"),
        ).assertIsDisplayed()
        screen.onNode(hasContentDescription("99+", substring = true)).assertIsDisplayed()
    }

    // Requirement: MSG-62
    @Test
    fun the_chats_last_seen_are_there_with_no_connection_and_the_app_says_so() {
        phone.copies.belongTo("u1")
        phone.copies.keepMe(ME)
        phone.copies.keepList("u1", list(chat("a", "Lan") { last(said("see you")) }))
        server.stop()

        open()

        screen.await("see you")
        screen.await("Connection lost. Reconnecting…")
    }

    // Requirement: MSG-63
    @Test
    fun the_list_is_where_it_was_on_coming_back_from_a_conversation() {
        answers(*many().toTypedArray())
        open()
        screen.await("Chat 01")
        screen.onNodeWithTag(CHATS).performScrollToIndex(15)
        val before = top("Chat 18")

        screen.onNode(hasText("Chat 18")).performSemanticsAction(SemanticsActions.OnClick)
        screen.onNodeWithContentDescription("Back").assertIsDisplayed()
        // The list itself is gone: the conversation's own messages also scroll, once they are drawn.
        screen.onNodeWithTag(CHATS).assertDoesNotExist()
        screen.onNodeWithContentDescription("Back").performClick()

        screen.await("Chat 18")
        assertEquals(before, top("Chat 18"))
    }

    // Requirement: MSG-63, MSG-64
    @Test
    fun a_chat_that_moves_up_does_not_move_what_is_being_read_further_down() {
        answers(*many().toTypedArray())
        open()
        screen.await("Chat 01")
        screen.onNodeWithTag(CHATS).performScrollToIndex(5)
        val before = top("Chat 08")

        // The first row on screen is the one that got a new message.
        answers(*many(chat("c06", "Chat 06") { last(said("new words")) }).toTypedArray())
        reloadFromTalkBack()
        screen.waitUntil(10_000) { screen.onAllNodes(hasText("Chat 06")).fetchSemanticsNodes().isEmpty() }

        assertEquals(before, top("Chat 08"))
    }

    // Requirement: MSG-64
    @Test
    fun pulling_the_list_down_fetches_it_again() {
        answers(chat("a", "Lan") { last(said("see you")) })
        open()
        screen.await("see you")
        val asked = server.sent("GET /api/conversations").size

        answers(chat("a", "Lan") { last(said("running late")) })
        screen.onNode(hasTestTag(CHATS)).performTouchInput { swipeDown() }

        screen.await("running late")
        assertTrue(server.sent("GET /api/conversations").size > asked)
    }

    // Requirement: CON-5
    @Test
    fun a_swipe_that_starts_sideways_still_scrolls_the_list() {
        answers(*many().toTypedArray())
        open()
        screen.await("Chat 01")

        // As a thumb does: across first, then up.
        screen.onNode(hasText("Chat 05")).performTouchInput {
            down(center)
            moveBy(Offset(30 * density, -4 * density))
            repeat(10) { moveBy(Offset(0f, -16 * density)) }
            up()
        }
        screen.waitForIdle()

        screen.onNode(hasText("Chat 01")).assertIsNotDisplayed()
        // And it opened nothing: the list is still what is on screen.
        screen.onNodeWithTag(CHATS).assertIsDisplayed()
    }

    // Requirement: UX-44
    @Test
    fun the_tabs_leave_while_the_keyboard_is_up() {
        answers(chat("a", "Lan") { last(said("see you")) })
        open()
        screen.await("see you")
        screen.onNodeWithText("Contacts").assertIsDisplayed()

        screen.onNode(hasSetTextAction()).performClick()

        screen.waitUntil(10_000) { screen.onAllNodes(hasText("Contacts")).fetchSemanticsNodes().isEmpty() }
    }
}

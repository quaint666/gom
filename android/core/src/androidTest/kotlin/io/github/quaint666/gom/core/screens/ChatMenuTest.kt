package io.github.quaint666.gom.core.screens

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import io.github.quaint666.gom.core.calls.NoCalls
import io.github.quaint666.gom.core.calls.PhoneCalls
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.last
import io.github.quaint666.gom.core.chats.list
import io.github.quaint666.gom.core.chats.said
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/** A conversation's menu, the search and the unread filter, against a server on the phone. */
class ChatMenuTest {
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

    private fun open(vararg chats: JSONObject) {
        server.route("GET /api/conversations", 200, list(*chats))
        val gom = phone.gom()
        screen.setContent { GomScreens(gom, browse = {}, update = {}) }
        screen.await(chats.first().getString(if (chats.first().isNull("title")) "kind" else "title")
            .let { if (it == "announce") "Notice board" else it })
    }

    private fun row(name: String) = screen.onNode(hasText(name) and hasClickAction() and !hasSetTextAction())

    private fun hold(name: String) = row(name).performTouchInput { longClick(durationMillis = 700) }

    private fun choose(words: String) {
        screen.await(words)
        screen.onNode(hasText(words) and hasClickAction()).performClick()
    }

    private fun sent(request: String): JSONObject {
        screen.waitUntil(10_000) { server.sent(request).isNotEmpty() }
        return JSONObject(server.sent(request).single().ifEmpty { "{}" })
    }

    private val lan get() = chat("a", "Lan") { last(said("see you")) }

    // Requirement: MSG-59, CON-5
    @Test
    fun a_held_finger_opens_the_menu_and_one_that_moves_does_not() {
        open(lan)

        row("Lan").performTouchInput {
            down(center)
            moveBy(Offset(60f * density, 0f))
            advanceEventTime(700)
            up()
        }
        screen.words("Pin conversation").assertDoesNotExist()
        // Nor was it a tap: the list is still there.
        screen.onNodeWithContentDescription("Back").assertDoesNotExist()
        hold("Lan")

        screen.words("Pin conversation").assertIsDisplayed()
        screen.words("Colour and background").assertExists()
        // The shade, as TalkBack presses it: the menu itself spells out no "Close".
        screen.onNodeWithContentDescription("Close").performSemanticsAction(SemanticsActions.OnClick)
        screen.words("Pin conversation").assertDoesNotExist()
    }

    // Requirement: UX-35
    @Test
    fun a_friends_chat_menu_starts_with_call_and_the_group_as_the_pages_does() {
        val friend = chat("a", "Lan") {
            put("peer", JSONObject().put("id", "u7").put("displayName", "Lan").put("gomId", "lan_le"))
            last(said("see you"))
        }
        server.route("GET /api/conversations", 200, list(friend))
        val gom = phone.gom()
        gom.calls = object : PhoneCalls by NoCalls {
            override val available = true
        }
        screen.setContent { GomScreens(gom, browse = {}, update = {}) }
        screen.await("Lan")

        hold("Lan")

        screen.await("Pin conversation")
        val tops = listOf("Call", "Make a group with Lan", "Pin conversation", "Mark as unread", "Colour and background", "Block").map {
            screen.onNode(hasText(it) and hasClickAction()).fetchSemanticsNode().boundsInRoot.top
        }
        assertEquals(tops.sorted(), tops)
    }

    // Requirement: MSG-47
    @Test
    fun pinning_and_marking_unread_are_asked_of_the_server_and_the_list_read_again() {
        server.route("PUT /api/conversations/a/pinned", 204)
        server.route("PUT /api/conversations/a/unread", 204)
        open(lan)

        hold("Lan")
        choose("Pin conversation")
        assertEquals(true, sent("PUT /api/conversations/a/pinned").getBoolean("on"))
        screen.waitUntil(10_000) { server.sent("GET /api/conversations").size >= 2 }
        hold("Lan")
        choose("Mark as unread")

        assertEquals(true, sent("PUT /api/conversations/a/unread").getBoolean("on"))
    }

    // Requirement: MSG-47
    @Test
    fun hiding_offers_to_undo() {
        server.route("PUT /api/conversations/a/hidden", 204)
        open(lan)

        hold("Lan")
        choose("Hide conversation")
        screen.await("Conversation hidden")
        choose("Undo")

        screen.waitUntil(10_000) { server.sent("PUT /api/conversations/a/hidden").size == 2 }
        assertEquals(listOf(true, false), server.sent("PUT /api/conversations/a/hidden").map { JSONObject(it).getBoolean("on") })
    }

    // Requirement: MSG-47
    @Test
    fun deleting_asks_first_and_can_be_called_off() {
        server.route("POST /api/conversations/a/clear", 204)
        open(lan)

        hold("Lan")
        choose("Delete conversation")
        screen.await("Delete every message in this conversation for you? Others still see them.")
        choose("Cancel")
        assertEquals(0, server.sent("POST /api/conversations/a/clear").size)
        hold("Lan")
        choose("Delete conversation")
        choose("Delete for me")

        screen.waitUntil(10_000) { server.sent("POST /api/conversations/a/clear").size == 1 }
    }

    // Requirement: GRP-16
    @Test
    fun the_announcements_are_named_in_your_language_and_cannot_be_pinned_hidden_or_deleted() {
        open(chat("n", null, "announce"))

        hold("Notice board")

        screen.words("Mute notifications").assertIsDisplayed()
        for (words in listOf("Pin conversation", "Hide conversation", "Delete conversation", "Block", "Leave group")) {
            screen.words(words).assertDoesNotExist()
        }
    }

    // Requirement: MSG-28
    @Test
    fun the_search_finds_a_friend_with_no_chat_yet_and_a_tap_starts_one() {
        server.route("GET /api/friends", 200, """{"friends":[{"id":"u7","gomId":"hoa_le","displayName":"Hoa","avatar":null}]}""")
        server.route("POST /api/conversations/direct", 200, """{"id":"a"}""")
        open(lan)

        screen.onNode(hasSetTextAction()).performTextInput("hoa")
        screen.await("@hoa_le")
        screen.words("see you").assertDoesNotExist()
        // The keyboard is up: its click, not a touch at a place.
        row("Hoa").performSemanticsAction(SemanticsActions.OnClick)

        assertEquals("hoa_le", sent("POST /api/conversations/direct").getString("gomId"))
    }

    // no requirement: the filter's choice of rows, part of MSG-50 whose unsent words the app does not have yet
    @Test
    fun the_unread_filter_shows_only_what_is_unread() {
        open(lan, chat("b", "Hoa") { put("unread", 2) })

        choose("Unread")

        row("Hoa").assertIsDisplayed()
        row("Lan").assertDoesNotExist()
    }
}

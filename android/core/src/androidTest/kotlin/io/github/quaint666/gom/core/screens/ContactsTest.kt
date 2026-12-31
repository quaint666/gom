package io.github.quaint666.gom.core.screens

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.last
import io.github.quaint666.gom.core.chats.list
import io.github.quaint666.gom.core.chats.said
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

private const val NONE = """{"friends":[],"incoming":[],"outgoing":[]}"""
private const val HOA = """{"id":"u7","gomId":"hoa_le","displayName":"Hoa","avatar":null,"createdAt":"2026-01-02T03:04:05Z"}"""
private const val FRIEND = """{"friends":[$HOA],"incoming":[],"outgoing":[]}"""
private const val ASKING = """{"friends":[],"incoming":[$HOA],"outgoing":[]}"""

private fun card(friend: String, gomId: String? = "\"hoa_le\"") =
    """{"id":"u7","displayName":"Hoa","gomId":$gomId,"avatar":null,"cover":null,"about":"Likes tea","friend":"$friend","blocked":false,"deleted":false,"commonGroups":[]}"""

/** Contacts, the requests, the cards and the report, against a server on the phone. */
class ContactsTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server
    @Volatile private var socket: WebSocket? = null

    @Before
    fun signedIn() {
        phone.kept.language = "en"
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 503)
        server.route("GET /api/me", 200, ME)
        server.route("GET /api/blocks", 200, "[]")
        server.route("GET /api/conversations", 200, list())
        server.socket(object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                socket = webSocket
                webSocket.send("""{"t":"ready","v":null}""")
            }
        })
    }

    @After
    fun stop() = phone.close()

    private fun open(friends: String) {
        server.route("GET /api/friends", 200, friends)
        val gom = phone.gom()
        screen.setContent { GomScreens(gom, browse = {}, update = {}) }
        screen.await("Contacts")
    }

    /** Its click, not a touch at a place, which the keyboard can move. */
    private fun choose(words: String) {
        screen.await(words)
        // The last of them: what lies on top is drawn last.
        screen.onAllNodes(hasText(words) and hasClickAction() and !hasSetTextAction()).onLast().performSemanticsAction(SemanticsActions.OnClick)
    }

    private fun press(description: String) {
        screen.waitUntil(10_000) { screen.onAllNodes(hasContentDescription(description)).fetchSemanticsNodes().isNotEmpty() }
        screen.onNodeWithContentDescription(description).performSemanticsAction(SemanticsActions.OnClick)
    }

    private fun wait(request: String, times: Int = 1) = screen.waitUntil(10_000) { server.sent(request).size >= times }

    // Requirement: UX-32
    @Test
    fun a_menu_opened_over_the_chat_list_covers_the_tabs_too() {
        open(NONE)
        val tabs = screen.onNode(hasText("Contacts") and hasClickAction()).fetchSemanticsNode().boundsInRoot.top

        press("Add")

        screen.waitForIdle()
        val sheet = screen.onNode(SemanticsMatcher.keyIsDefined(SemanticsProperties.PaneTitle)).fetchSemanticsNode().boundsInRoot
        assertTrue("the sheet ends at ${sheet.bottom}, above the tabs at $tabs", sheet.bottom > tabs)
    }

    // Requirement: UX-29
    @Test
    fun a_menu_put_away_slides_down_before_it_is_gone() {
        open(NONE)
        press("Add")
        screen.waitForIdle()
        val sheet = screen.onNode(SemanticsMatcher.keyIsDefined(SemanticsProperties.PaneTitle))
        val rest = sheet.fetchSemanticsNode().boundsInRoot.top
        screen.mainClock.autoAdvance = false

        press("Close")
        screen.mainClock.advanceTimeBy(100)

        assertTrue("it has not moved down", sheet.fetchSemanticsNode().boundsInRoot.top > rest)
        screen.mainClock.advanceTimeBy(300)
        sheet.assertDoesNotExist()
    }

    // Requirement: CON-8, CON-9
    @Test
    fun contacts_is_the_second_of_three_places_and_says_when_there_are_no_friends() {
        open(NONE)

        choose("Contacts")

        screen.await("No friends yet. Send a request above.")
        screen.onNode(hasText("Contacts") and hasClickAction()).assertIsSelected()
        screen.words("Requests sent 0").assertDoesNotExist()
        screen.words("Blocked 0").assertDoesNotExist()
    }

    // no requirement: the look; groups are headed and spaced as friends are
    @Test
    fun groups_stand_under_their_letters_as_friends_do() {
        server.forget("GET /api/conversations")
        server.route("GET /api/conversations", 200, list(chat("g", "Family", "group") { put("memberCount", 3) }))
        open(NONE)
        choose("Contacts")

        choose("Groups")

        screen.await("Family")
        screen.await("F")
    }

    // Requirement: CON-13
    @Test
    fun the_chat_list_has_the_plus_and_contacts_has_none() {
        open(NONE)
        screen.waitUntil(10_000) { screen.onAllNodes(hasContentDescription("Add")).fetchSemanticsNodes().isNotEmpty() }

        choose("Contacts")

        screen.await("No friends yet. Send a request above.")
        screen.onNodeWithContentDescription("Add").assertDoesNotExist()
    }

    // Requirement: CON-9
    @Test
    fun an_empty_chat_list_offers_to_add_friends() {
        open(NONE)

        choose("Add friends")

        screen.await("Add a friend by Gom ID")
    }

    // Requirement: CON-7, CON-11, FRD-1
    @Test
    fun a_request_by_id_says_what_happened_and_your_link_can_be_copied_or_shared() {
        server.route("POST /api/friends/requests", 200, """{"status":"pending"}""")
        open(NONE)
        press("Add")
        choose("Add friend")
        screen.await("${server.origin}/add/minh_tam")

        press("Send request")
        screen.onNode(hasSetTextAction()).performTextInput("@Hoa_Le")
        press("Send request")

        screen.await("Request sent to @hoa_le.")
        // The empty one sent nothing.
        assertEquals(1, server.sent("POST /api/friends/requests").size)
        // That it is offered, not where it stands: the keyboard of the field just typed in may still be coming up over it.
        screen.onNodeWithContentDescription("Share").performScrollTo().assertExists()
        screen.onNodeWithContentDescription("Copy link").performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
        screen.await("Copied")
    }

    // Requirement: FRD-10, FRD-12
    @Test
    fun a_request_is_counted_shown_as_a_card_and_accepted() {
        server.route("GET /api/people/u7", 200, card("received"))
        server.route("POST /api/friends/requests/hoa_le/accept", 204)
        open(ASKING)
        choose("Contacts")
        screen.waitUntil(10_000) { screen.onAllNodes(hasContentDescription("1 friend request")).fetchSemanticsNodes().isNotEmpty() }
        choose("1 friend request")
        choose("Hoa")
        screen.await("Likes tea")

        // Answered differently only from the accepting on: a socket that connects late asks for the list again before it.
        server.onArrival("POST /api/friends/requests/hoa_le/accept") {
            server.forget("GET /api/friends")
            server.route("GET /api/friends", 200, FRIEND)
        }
        choose("Accept")

        screen.await("You and Hoa are now friends")
        assertEquals(1, server.sent("POST /api/friends/requests/hoa_le/accept").size)
    }

    // Requirement: FRD-10
    @Test
    fun a_request_that_arrives_is_said_with_a_way_to_see_it() {
        open(NONE)
        choose("Contacts")
        screen.await("No friends yet. Send a request above.")
        screen.waitUntil(10_000) { socket != null }

        server.forget("GET /api/friends")
        server.route("GET /api/friends", 200, ASKING)
        socket!!.send("""{"t":"friends"}""")

        screen.await("Hoa wants to be friends")
        choose("View")
        screen.await("Requests received")
    }

    // Requirement: FRD-18
    @Test
    fun a_request_asked_again_within_the_hour_is_counted_and_not_said() {
        open(NONE)
        choose("Contacts")
        screen.await("No friends yet. Send a request above.")
        screen.waitUntil(10_000) { socket != null }

        server.forget("GET /api/friends")
        server.route("GET /api/friends", 200, ASKING.replace("\"gomId\"", "\"quiet\":true,\"gomId\""))
        socket!!.send("""{"t":"friends"}""")

        screen.waitUntil(10_000) { screen.onAllNodes(hasContentDescription("1 friend request")).fetchSemanticsNodes().isNotEmpty() }
        screen.words("Hoa wants to be friends").assertDoesNotExist()
    }

    // Requirement: FRD-9, CON-12
    @Test
    fun unfriending_asks_first_and_the_friends_page_closes() {
        server.route("GET /api/people/u7", 200, card("friends"))
        server.route("DELETE /api/friends/hoa_le", 204)
        open(FRIEND)
        choose("Contacts")
        press("Options for Hoa")
        choose("Unfriend")
        screen.await("Unfriend Hoa?")
        choose("Cancel")
        assertEquals(0, server.sent("DELETE /api/friends/hoa_le").size)

        choose("Hoa")
        screen.await("Likes tea")
        server.onArrival("DELETE /api/friends/hoa_le") {
            server.forget("GET /api/friends")
            server.route("GET /api/friends", 200, NONE)
        }
        choose("Unfriend")
        screen.await("Unfriend Hoa?")
        choose("Unfriend")

        wait("DELETE /api/friends/hoa_le")
        screen.await("No friends yet. Send a request above.")
    }

    // Requirement: UX-38
    @Test
    fun a_friends_page_opened_again_shows_what_it_showed_last_before_the_server_answers() {
        server.route("GET /api/people/u7", 200, card("friends"))
        open(FRIEND)
        choose("Contacts")
        choose("Hoa")
        screen.await("Likes tea")
        press("Back")

        // The server cannot say now: the page has what it had all the same.
        server.forget("GET /api/people/u7")
        server.route("GET /api/people/u7", 500)
        choose("Hoa")

        screen.await("Likes tea")
    }

    // Requirement: UX-34
    @Test
    fun a_friends_card_has_a_title_a_cross_and_its_buttons_beside_each_other_as_the_page_has_them() {
        server.forget("GET /api/conversations")
        server.route("GET /api/conversations", 200, list(chat("a", "Hoa") {
            put("peer", JSONObject().put("id", "u7").put("displayName", "Hoa"))
            last(said("see you"))
        }))
        server.route("GET /api/people/u7", 200, card("friends"))
        open(NONE)
        choose("Hoa")
        screen.waitUntil(10_000) { screen.onAllNodes(hasText("Hoa") and hasClickAction()).fetchSemanticsNodes().isNotEmpty() }
        choose("Hoa")
        screen.await("Likes tea")

        screen.words("Account information").assertExists()
        // The shade and the ✕.
        screen.onAllNodes(hasContentDescription("Close")).assertCountEquals(2)
        screen.words("Close").assertDoesNotExist()
        screen.words("Call").assertDoesNotExist()
        val message = screen.onNode(hasText("Message") and hasClickAction()).fetchSemanticsNode().boundsInRoot
        val unfriend = screen.onNode(hasText("Unfriend") and hasClickAction()).fetchSemanticsNode().boundsInRoot
        assertEquals(message.top, unfriend.top)
        assertTrue(message.right <= unfriend.left)
    }

    // Requirement: UX-35, CON-4
    @Test
    fun a_friends_menu_has_what_the_pages_has_in_its_order() {
        open(FRIEND)
        choose("Contacts")

        press("Options for Hoa")

        screen.await("Unfriend")
        val tops = listOf("Message", "Make a group with Hoa", "Unfriend", "Block").map {
            screen.onNode(hasText(it) and hasClickAction()).fetchSemanticsNode().boundsInRoot.top
        }
        assertEquals(tops.sorted(), tops)
        screen.words("Call").assertDoesNotExist()
    }

    // Requirement: FRD-15
    @Test
    fun someone_blocked_is_named_and_can_be_unblocked() {
        server.forget("GET /api/blocks")
        server.route("GET /api/blocks", 200, """[{"id":"u9","displayName":"Tú"}]""")
        server.route("DELETE /api/blocks/by-id/u9", 204)
        open(NONE)
        choose("Contacts")

        choose("Blocked 1")
        screen.words("Tú").assertIsDisplayed()
        choose("Unblock")

        wait("DELETE /api/blocks/by-id/u9")
    }

    // Requirement: CON-6
    @Test
    fun a_leader_with_others_is_told_to_hand_over_before_leaving() {
        server.forget("GET /api/conversations")
        server.route("GET /api/conversations", 200, list(chat("g", "Family", "group") { put("role", "leader").put("memberCount", 3) }))
        open(NONE)
        choose("Contacts")
        choose("Groups")

        press("Options for Family")
        choose("Leave group")

        screen.words("Leave group").assertDoesNotExist()
        choose("Close")
        assertEquals(0, server.sent("DELETE /api/conversations/g/members/me").size)
    }

    // Requirement: CON-10, FRD-14, RPT-4
    @Test
    fun a_card_from_a_chat_offers_no_unfriending_for_a_stranger_and_reports_without_also_block() {
        server.forget("GET /api/conversations")
        server.route("GET /api/conversations", 200, list(chat("a", "Hoa") {
            put("peer", JSONObject().put("id", "u7").put("displayName", "Hoa"))
            last(said("see you"))
        }))
        server.route("GET /api/people/u7", 200, card("none", gomId = null))
        server.route("POST /api/reports", 204)
        open(NONE)
        choose("Hoa")
        screen.waitUntil(10_000) { screen.onAllNodes(hasText("Hoa") and hasClickAction()).fetchSemanticsNodes().isNotEmpty() }
        choose("Hoa")
        screen.await("Likes tea")

        screen.words("Unfriend").assertDoesNotExist()
        screen.words("Block").performScrollTo().assertIsDisplayed()
        choose("Report")
        screen.await("Sent to the owner of this Gom. The person reported is not told.")
        screen.words("Also block Hoa").assertDoesNotExist()
        choose("Send report")

        screen.await("Sent to the owner.")
        assertEquals("u7", JSONObject(server.sent("POST /api/reports").single()).getString("userId"))
    }

    // Requirement: UX-41
    @Test
    fun on_a_card_reporting_comes_after_everything_the_card_says() {
        server.forget("GET /api/conversations")
        server.route("GET /api/conversations", 200, list(chat("a", "Hoa") {
            put("peer", JSONObject().put("id", "u7").put("displayName", "Hoa"))
            last(said("see you"))
        }))
        server.route("GET /api/people/u7", 200, card("none", gomId = null))
        open(NONE)
        choose("Hoa")
        screen.waitUntil(10_000) { screen.onAllNodes(hasText("Hoa") and hasClickAction()).fetchSemanticsNodes().isNotEmpty() }
        choose("Hoa")
        screen.await("Likes tea")

        // Where they are laid, on the screen or scrolled past it.
        val about = screen.onNodeWithText("Likes tea", useUnmergedTree = true).fetchSemanticsNode()
        val report = screen.onNodeWithText("Report", useUnmergedTree = true).fetchSemanticsNode()

        assertTrue(report.positionInRoot.y >= about.positionInRoot.y + about.size.height)
    }
}

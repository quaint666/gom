package io.github.quaint666.gom.core.screens

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.list
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import androidx.compose.ui.test.onNodeWithText
import org.junit.Assert.assertTrue
import org.junit.Test

private const val MEMBERS = "GET /api/conversations/g/members"

private fun member(id: String, name: String, role: String = "member", me: Boolean = false, friend: Boolean = false) =
    """{"id":"$id","displayName":"$name","avatar":null,"isMe":$me,"role":"$role","isFriend":$friend,""" +
        """"gomId":${if (me || friend) "\"gom_$id\"" else "null"},"request":"none"}"""

private const val FRIENDS = """{"friends":[{"id":"u2","gomId":"gom_u2","displayName":"Lan","avatar":null},""" +
    """{"id":"u9","gomId":"gom_u9","displayName":"Hoa","avatar":null}]}"""

/** Making a group, and a chat's information, against a server on the phone. */
class GroupTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server
    @Volatile private var socket: WebSocket? = null

    @Before
    fun signedIn() {
        phone.kept.language = "en"
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 200, """{"release":"4.0.0","limits":{"nameChars":60,"disappearChoices":[3600,86400]}}""")
        server.route("GET /api/me", 200, ME)
        server.socket(object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                socket = webSocket
                webSocket.send("""{"t":"ready","v":null}""")
            }
        })
        server.route("GET /api/friends", 200, FRIENDS)
    }

    @After
    fun stop() = phone.close()

    private fun start(vararg chats: JSONObject) {
        server.route("GET /api/conversations", 200, list(*chats))
        val gom = phone.gom()
        screen.setContent { GomScreens(gom, browse = {}, update = {}) }
        screen.await(chats.first().getString("title"))
    }

    private fun family(role: String, more: JSONObject.() -> Unit = {}) = chat("g", "Family", "group") {
        put("role", role).put("memberCount", 3)
        more()
    }

    /** The group's information, [role] being yours among a deputy and a plain member. */
    private fun information(role: String) {
        server.route(MEMBERS, 200, "[${member("u1", "Minh", role, me = true)},${member("u2", "Lan", "deputy", friend = true)}," +
            "${member("u3", "Binh")}]")
        server.route("GET /api/conversations/g/requests", 200, """{"requests":[]}""")
        server.route("GET /api/conversations/g/bans", 200, """{"bans":[]}""")
        start(family(role))
        openInformation()
    }

    /** From the list to the group's information: its row, then the header's ⓘ. */
    private fun openInformation() {
        tap("Family")
        screen.await("3 members")
        screen.onNode(hasContentDescription("Conversation info") and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)
        screen.await("Leave group")
    }

    // Requirement: GRP-19
    @Test
    fun a_groups_name_opens_its_card_and_the_card_leads_to_everyone_in_it() {
        server.route(MEMBERS, 200, "[${member("u1", "Minh", "leader", me = true)},${member("u2", "Binh")}]")
        server.route("GET /api/conversations/g/requests", 200, """{"requests":[]}""")
        server.route("GET /api/conversations/g/bans", 200, """{"bans":[]}""")
        start(family("leader"))
        tap("Family")
        screen.await("3 members")

        tap("Family")

        screen.await("Leave group")
        screen.onNode(hasContentDescription("Rename the group") and hasClickAction()).assertExists()
        screen.words("Add people").assertExists()
        // The card, not the information: that has the pictures and files.
        screen.words("Pictures, videos and files").assertDoesNotExist()
        screen.onNode(hasContentDescription("See all members") and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)
        screen.await("Binh")
    }

    // Requirement: UX-36
    @Test
    fun a_members_role_is_a_tag_beside_their_name() {
        information("member")
        members()

        // Its own words, not run into the line with the Gom ID.
        screen.words("Deputy").assertExists()
        screen.words("@gom_u2").assertExists()
    }

    /** From the information to who is in it. */
    private fun members() {
        tap("Members")
        screen.await("Binh")
    }

    private fun node(words: String): SemanticsNodeInteraction = screen.onAllNodes(hasText(words) and hasClickAction() and !hasSetTextAction()).onLast()

    /** The click of the last thing reading [words]: a dialog's stands after what it covers. */
    private fun tap(words: String) {
        screen.await(words)
        node(words).performSemanticsAction(SemanticsActions.OnClick)
    }

    private fun sent(request: String): JSONObject {
        screen.waitUntil(10_000) { server.sent(request).isNotEmpty() }
        return JSONObject(server.sent(request).single().ifEmpty { "{}" })
    }

    private fun back() = screen.onNodeWithContentDescription("Back").performClick()

    // Requirement: GRP-1
    // Requirement: GRP-18
    @Test
    fun a_group_is_begun_from_a_friends_chat_with_them_ticked_and_needs_a_name() {
        server.route("POST /api/conversations/group", 200, """{"id":"g"}""")
        start(chat("a", "Lan") { getJSONObject("peer").put("gomId", "gom_u2") })

        screen.onNode(hasText("Lan") and hasClickAction() and !hasSetTextAction()).performTouchInput { longClick(durationMillis = 700) }
        tap("Make a group with Lan")
        screen.await("Lan @gom_u2")
        tap("Create group")
        screen.await("A group name needs 1 to 60 characters and no control characters.")
        assertEquals(0, server.sent("POST /api/conversations/group").size)
        screen.field("Group name").performTextReplacement("Family")
        tap("Create group")

        val body = sent("POST /api/conversations/group")
        assertEquals("Family", body.getString("title"))
        assertEquals("""["gom_u2"]""", body.getJSONArray("members").toString())
    }

    // Requirement: GRP-2, CON-10
    // Requirement: GRP-19
    @Test
    fun a_member_sees_who_is_in_it_the_id_of_friends_only_and_may_ask_the_others_to_be_friends() {
        server.route("POST /api/conversations/g/members/u3/friend-request", 200, """{"status":"pending"}""")
        server.route("GET /api/people/u3", 200, """{"id":"u3","displayName":"Binh","gomId":null,"friend":"none","blocked":false,""" +
            """"deleted":false,"commonGroups":[{"id":"g","title":"Family","memberCount":3}]}""")
        information("member")
        members()

        screen.words("Deputy").assertExists()
        screen.words("@gom_u2").assertExists()
        screen.words("@gom_u3").assertDoesNotExist()
        screen.onNodeWithContentDescription("Rename the group").assertDoesNotExist()
        screen.words("Manage group").assertDoesNotExist()
        screen.onNodeWithContentDescription("Manage Binh").assertDoesNotExist()
        tap("Binh")
        screen.await("Add friend")
        screen.words("Remove from group").assertDoesNotExist()
        tap("Add friend")

        screen.waitUntil(10_000) { server.sent("POST /api/conversations/g/members/u3/friend-request").size == 1 }
    }

    // Requirement: GRP-4
    // Requirement: GRP-14
    @Test
    fun a_deputy_removes_a_plain_member_after_asking_and_may_keep_them_out() {
        server.route("DELETE /api/conversations/g/members/u3", 204)
        information("deputy")
        members()

        screen.onNodeWithContentDescription("Manage Lan").assertDoesNotExist()
        screen.onNodeWithContentDescription("Manage Binh").performSemanticsAction(SemanticsActions.OnClick)
        screen.words("Make deputy").assertDoesNotExist()
        tap("Remove from group")
        screen.await("Remove Binh from the group?")
        assertEquals(0, server.sent("DELETE /api/conversations/g/members/u3").size)
        tap("Do not let them back in")
        tap("Remove from group")

        screen.waitUntil(10_000) { server.sent("DELETE /api/conversations/g/members/u3").size == 1 }
        assertEquals(true, server.addresses("DELETE /api/conversations/g/members/u3", "Origin").single().first.endsWith("?ban=true"))
    }

    // Requirement: GRP-3
    // Requirement: GRP-8
    @Test
    fun only_friends_not_yet_inside_are_offered_and_an_addition_that_waits_is_said() {
        server.route("POST /api/conversations/g/members", 202, """{"status":"pending"}""")
        information("member")
        members()

        tap("Add people")
        screen.await("Hoa @gom_u9")
        screen.words("Lan @gom_u2").assertDoesNotExist()
        tap("Hoa @gom_u9")
        tap("Add 1 person")

        assertEquals("gom_u9", sent("POST /api/conversations/g/members").getString("gomId"))
        screen.await("Request sent; waiting for the leader or a deputy to approve.")
    }

    // Requirement: GRP-8
    @Test
    fun a_member_takes_back_their_own_request_to_add_someone() {
        server.route("DELETE /api/conversations/g/requests/u9", 204)
        information("member")
        members()
        server.forget("GET /api/conversations/g/requests")
        server.route("GET /api/conversations/g/requests", 200, """{"requests":[{"id":"u9","displayName":"Hoa","by":{"id":"u1","displayName":"Minh"}}]}""")
        socket!!.send("""{"t":"conversations"}""")

        screen.waitUntil(10_000) { screen.onAllNodes(hasContentDescription("Cancel request Hoa")).fetchSemanticsNodes().isNotEmpty() }
        screen.onNode(hasContentDescription("Cancel request Hoa")).performSemanticsAction(SemanticsActions.OnClick)

        screen.waitUntil(10_000) { server.sent("DELETE /api/conversations/g/requests/u9").size == 1 }
    }

    // Requirement: UX-38
    @Test
    fun the_friends_to_add_show_at_once_the_next_time_and_are_then_brought_up_to_date() {
        information("member")
        members()
        tap("Add people")
        screen.await("Hoa @gom_u9")
        tap("Cancel")

        // The server cannot say: what was there last is there all the same.
        server.forget("GET /api/friends")
        server.route("GET /api/friends", 500)
        tap("Add people")
        screen.await("Hoa @gom_u9")
        tap("Cancel")

        server.forget("GET /api/friends")
        server.route("GET /api/friends", 200, """{"friends":[{"id":"u7","gomId":"gom_u7","displayName":"Tuan","avatar":null}]}""")
        tap("Add people")
        screen.await("Tuan @gom_u7")
    }

    // Requirement: GRP-7
    @Test
    fun leaving_asks_again_and_can_be_called_off() {
        server.route("DELETE /api/conversations/g/members/me", 204)
        information("member")

        tap("Leave group")
        screen.await("Leave this group?")
        tap("Stay")
        assertEquals(0, server.sent("DELETE /api/conversations/g/members/me").size)
        tap("Leave group")
        server.onArrival("DELETE /api/conversations/g/members/me") {
            server.forget("GET /api/conversations")
            server.route("GET /api/conversations", 200, list())
        }
        tap("Leave group")

        screen.waitUntil(10_000) { server.sent("DELETE /api/conversations/g/members/me").size == 1 }
        screen.await("Chats")
    }

    // Requirement: GRP-4
    @Test
    fun a_leader_with_others_inside_is_told_to_hand_over_instead_of_leaving() {
        information("leader")

        tap("Leave group")

        screen.await("Hand over leadership to someone else before leaving.")
        screen.words("Stay").assertDoesNotExist()
    }

    // Requirement: GRP-8, UX-41
    @Test
    fun a_deputy_approves_by_name_who_a_member_asked_to_add() {
        server.route("POST /api/conversations/g/requests/u9/approve", 204)
        server.route("GET /api/conversations/g/requests", 200, """{"requests":[{"id":"u9","displayName":"Hoa","by":{"id":"u3","displayName":"Binh"}}]}""")
        server.route(MEMBERS, 200, "[${member("u1", "Minh", "deputy", me = true)},${member("u3", "Binh")}]")
        server.route("GET /api/conversations/g/bans", 200, """{"bans":[]}""")
        start(family("deputy"))
        openInformation()

        screen.await("1 request waiting")
        tap("Manage group")
        screen.await("Binh wants to add")
        // Buttons at the end of the person's line, not words under it (UX-41).
        val name = screen.onNodeWithText("Binh wants to add", useUnmergedTree = true).fetchSemanticsNode()
        val approve = screen.onNode(hasContentDescription("Approve Hoa")).fetchSemanticsNode()
        assertTrue(approve.positionInRoot.x > name.positionInRoot.x)
        assertTrue(approve.positionInRoot.y < name.positionInRoot.y + name.size.height)
        screen.onNode(hasContentDescription("Approve Hoa")).performSemanticsAction(SemanticsActions.OnClick)

        screen.waitUntil(10_000) { server.sent("POST /api/conversations/g/requests/u9/approve").size == 1 }
    }

    // Requirement: GRP-11
    @Test
    fun only_the_leader_ends_the_group_and_is_asked_first() {
        server.route("DELETE /api/conversations/g", 204)
        information("leader")

        tap("Manage group")
        tap("Disband group")
        screen.await("Disband this group?")
        tap("Cancel")
        assertEquals(0, server.sent("DELETE /api/conversations/g").size)
        tap("Disband group")
        tap("Disband group")

        screen.waitUntil(10_000) { server.sent("DELETE /api/conversations/g").size == 1 }
    }

    // Requirement: GRP-9
    @Test
    fun renaming_sends_the_new_name_and_a_refusal_keeps_what_was_typed() {
        server.route("PATCH /api/conversations/g", 403, """{"error":"not_allowed"}""")
        information("deputy")

        screen.onNodeWithContentDescription("Rename the group").performSemanticsAction(SemanticsActions.OnClick)
        screen.field("Group name").performTextReplacement("Cousins")
        tap("Save name")

        assertEquals("Cousins", sent("PATCH /api/conversations/g").getString("title"))
        screen.await("You are not allowed to do this in this group.")
        assertEquals("Cousins", screen.field("Group name").holds())
    }

    // Requirement: GRP-21
    @Test
    fun back_goes_from_an_inner_view_to_the_information_then_to_the_conversation() {
        information("member")
        members()

        screen.await("Add people")
        back()
        screen.await("Leave group")
        back()

        screen.await("3 members")
        screen.words("Leave group").assertDoesNotExist()
    }

    // Requirement: GRP-22
    @Test
    fun a_group_taken_away_closes_its_information_and_shows_chats() {
        information("member")

        server.forget("GET /api/conversations")
        server.route("GET /api/conversations", 200, list(chat("a", "Lan")))
        socket!!.send("""{"t":"conversations"}""")

        screen.waitUntil(10_000) { screen.onAllNodes(hasText("Leave group")).fetchSemanticsNodes().isEmpty() }
        screen.await("Chats")
        screen.words("3 members").assertDoesNotExist()
    }

    // Requirement: MSG-46
    @Test
    fun a_deputy_chooses_how_long_messages_last_and_is_told_what_it_cannot_stop() {
        server.route("PUT /api/conversations/g/disappear", 204)
        information("deputy")

        tap("Disappearing messages")
        screen.await("1 day")
        screen.words("Messages sent after it is turned on are deleted for everyone after this long. It cannot reach notifications already shown on a phone, screenshots or forwarded copies.")
            .assertExists()
        tap("1 day")

        assertEquals(86400, sent("PUT /api/conversations/g/disappear").getInt("seconds"))
    }

    // Requirement: MSG-46
    @Test
    fun a_plain_member_sees_how_long_messages_last_and_cannot_change_it() {
        information("member")

        tap("Disappearing messages")

        screen.await("Now")
        screen.words("1 day").assertDoesNotExist()
    }

    // Requirement: UX-46
    @Test
    fun a_friend_to_be_picked_has_their_name_level_with_the_middle_of_their_row() {
        start(chat("a", "Lan") { getJSONObject("peer").put("gomId", "gom_u2") })
        screen.onNode(hasText("Lan") and hasClickAction() and !hasSetTextAction()).performTouchInput { longClick(durationMillis = 700) }
        tap("Make a group with Lan")
        screen.await("Lan @gom_u2")

        val row = screen.onNode(hasText("Lan @gom_u2") and hasClickAction()).fetchSemanticsNode().boundsInRoot
        val name = screen.onNode(hasText("Lan @gom_u2"), useUnmergedTree = true).fetchSemanticsNode().boundsInRoot

        assertEquals(row.center.y, name.center.y, 3f)
    }
}

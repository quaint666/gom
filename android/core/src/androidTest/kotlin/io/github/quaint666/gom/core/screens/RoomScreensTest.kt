package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.DeviceConfigurationOverride
import androidx.compose.ui.test.ForcedSize
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.calls.PhoneRooms
import io.github.quaint666.gom.core.calls.RoomFaceShown
import io.github.quaint666.gom.core.calls.RoomShown
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.last
import io.github.quaint666.gom.core.chats.list
import io.github.quaint666.gom.core.chats.said
import io.github.quaint666.gom.core.rooms.RoomPerson
import io.github.quaint666.gom.core.thread.history
import io.github.quaint666.gom.core.thread.message
import kotlinx.coroutines.flow.MutableStateFlow
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test

private val huy = RoomPerson("u2", "Huy", null, muted = true)

/** The phone's side of rooms, stood in for: what the screens asked of it, and what it shows them. */
private class FakePhoneRooms : PhoneRooms {
    override val available = true
    override val here = MutableStateFlow<RoomShown?>(null)
    val asked = mutableListOf<String>()
    override fun join(group: String, under: String, room: String, name: String) {
        asked += "join $group $under $room $name"
        here.value = RoomShown(room, name, under, listOf(RoomFaceShown(huy, talking = true, connected = true, blocked = false)))
    }
    override fun leave() { asked += "leave"; here.value = null }
    override fun mute() { asked += "mute"; here.value = here.value?.let { it.copy(muted = !it.muted) } }
    override fun close() { here.value = null }
    override fun share() { asked += "share" }
    override fun stopShare() { asked += "stopShare" }
    @Composable
    override fun Screen(screen: Any, modifier: Modifier) = BasicText("the screen: $screen", modifier)
}

/** A group's audio rooms on the phone's screens, against a server on the phone. */
class RoomScreensTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server
    private val rooms = FakePhoneRooms()

    @Before
    fun signedIn() {
        phone.kept.language = "en"
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 200, """{"release":"4.0.0","limits":{"nameChars":60,"roomPeople":6,"encryption":false}}""")
        server.route("GET /api/me", 200, ME)
        server.socket(object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                webSocket.send("""{"t":"ready","v":null}""")
            }
        })
        server.route("GET /api/conversations/g/reads", 200, """{"enabled":true,"reads":[],"delivered":[]}""")
        server.route("POST /api/conversations/g/read", 204)
        server.route("POST /api/conversations/g/delivered", 204)
        server.route("GET /api/conversations/g/members", 200, "[]")
        server.route("GET /api/conversations/g/threads", 200, """{"threads":[]}""")
    }

    @After
    fun stop() = phone.close()

    /** From the list into the group, which has one room with Huy in it and an empty one; [role] is this person's. */
    private fun open(role: String = "member", talking: Boolean = false, size: DpSize? = null): Gom {
        server.route("GET /api/conversations/g/rooms", 200, """{"rooms":[""" +
            """{"id":"r1","name":"Kitchen","createdBy":"u2","sharing":null,"people":[{"id":"u2","displayName":"Huy","avatar":null,"muted":false}]},""" +
            """{"id":"r2","name":"Homework","createdBy":"u2","sharing":null,"people":[]}]}""")
        val messages = if (!talking) arrayOf(message(1, "who is cooking"))
        else arrayOf(message(1, "who is cooking"), message(2, "") { put("notice", JSONObject().put("type", "talk").put("title", "Kitchen")) })
        server.route("GET /api/conversations/g/messages", 200, history(*messages))
        server.route("GET /api/conversations", 200, list(chat("g", "Family", "group") {
            put("role", role).put("memberCount", 3).put("lastSeq", 1).put("lastReadSeq", 1).put("threads", JSONArray())
            last(said("who is cooking"))
        }))
        val gom = phone.gom()
        gom.rooms = rooms
        screen.setContent {
            if (size == null) GomScreens(gom, browse = {}, update = {})
            else DeviceConfigurationOverride(DeviceConfigurationOverride.ForcedSize(size)) { GomScreens(gom, browse = {}, update = {}) }
        }
        screen.await("Family")
        screen.onNode(hasText("Family") and hasClickAction()).performClick()
        screen.await("who is cooking")
        return gom
    }

    private fun tap(words: String) {
        screen.await(words)
        screen.onAllNodes(hasText(words) and hasClickAction() and !hasSetTextAction()).onLast().performSemanticsAction(SemanticsActions.OnClick)
    }

    private fun offered(label: String) = screen.onAllNodesWithContentDescription(label).fetchSemanticsNodes().size

    // Requirement: THR-21
    @Test
    fun the_header_lists_the_rooms_and_choosing_one_joins_it_under_the_groups_name() {
        open()
        screen.onNodeWithContentDescription("Rooms").performClick()
        screen.await("Empty")
        screen.await("Huy")

        tap("Kitchen")

        screen.waitUntil(10_000) { rooms.asked.isNotEmpty() }
        assertEquals(listOf("join g Family r1 Kitchen"), rooms.asked)
        screen.await("Family · 2 of 6")
    }

    // Requirement: THR-25
    @Test
    fun the_rooms_button_lists_no_threads() {
        open()
        screen.onNodeWithContentDescription("Rooms").performClick()
        screen.await("Homework")

        assertEquals(0, screen.onAllNodes(hasText("Main chat")).fetchSemanticsNodes().size)
        assertEquals(0, screen.onAllNodes(hasText("New thread")).fetchSemanticsNodes().size)
    }

    // Requirement: THR-21
    @Test
    fun a_member_makes_a_room_and_changes_none_of_someone_elses() {
        server.route("POST /api/conversations/g/rooms", 200, """{"id":"r3"}""")
        open()
        screen.onNodeWithContentDescription("Rooms").performClick()
        screen.await("Homework")
        assertEquals(0, offered("Change room Homework"))

        tap("New room")
        screen.onAllNodes(hasSetTextAction()).onLast().performTextReplacement("Garden")
        tap("Create room")

        screen.waitUntil(10_000) { server.sent("POST /api/conversations/g/rooms").isNotEmpty() }
        assertEquals("Garden", JSONObject(server.sent("POST /api/conversations/g/rooms").single()).getString("name"))
    }

    // Requirement: THR-21
    @Test
    fun the_leader_deletes_an_empty_room_and_is_offered_nothing_for_one_with_someone_in_it() {
        server.route("DELETE /api/rooms/r2", 204)
        open(role = "leader")
        screen.onNodeWithContentDescription("Rooms").performClick()
        screen.await("Homework")
        assertEquals(0, offered("Change room Kitchen"))

        screen.onNodeWithContentDescription("Change room Homework").performClick()
        tap("Delete room")

        screen.waitUntil(10_000) { server.sent("DELETE /api/rooms/r2").isNotEmpty() }
    }

    // Requirement: THR-22
    @Test
    fun the_room_shows_who_is_in_it_shrinks_to_a_bar_and_the_bar_opens_it() {
        open()
        screen.onNodeWithContentDescription("Rooms").performClick()
        tap("Kitchen")
        screen.await("Huy")
        screen.await("You")

        screen.onNodeWithContentDescription("Minimise").performClick()
        screen.await("Kitchen · 2 people")
        screen.onNodeWithContentDescription("Mute").performClick()
        assertEquals("mute", rooms.asked.last())

        tap("Kitchen · 2 people")
        screen.await("Leave")
        tap("Leave")
        assertEquals("leave", rooms.asked.last())
    }

    // Requirement: THR-24
    @Test
    fun the_room_offers_to_share_the_screen_and_says_while_it_is_shared() {
        open()
        screen.onNodeWithContentDescription("Rooms").performClick()
        tap("Kitchen")
        screen.await("You")
        screen.words("Share").assertDoesNotExist()
        rooms.here.value = rooms.here.value!!.copy(shareable = true)

        tap("Share")
        assertEquals("share", rooms.asked.last())
        rooms.here.value = rooms.here.value!!.copy(shareable = false, sharing = true)

        screen.await("You are sharing your screen")
        tap("Stop")
        assertEquals("stopShare", rooms.asked.last())
    }

    // Requirement: THR-27
    @Test
    fun a_phone_held_sideways_shows_their_screen_at_full_height_with_the_buttons_beside_it() {
        open(size = DpSize(800.dp, 360.dp))
        screen.onNodeWithContentDescription("Rooms").performClick()
        tap("Kitchen")
        screen.await("You")

        rooms.here.value = rooms.here.value!!.copy(sharer = "Huy", screen = "of Huy")

        screen.await("the screen: of Huy")
        val whole = screen.onRoot().fetchSemanticsNode().boundsInRoot
        // Unmerged: the room takes every press, and would answer for all its words.
        val theirs = screen.onNodeWithText("the screen: of Huy", useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        assertTrue("$theirs in $whole", theirs.height > whole.height * 0.9f)
        for (words in listOf("Rotate", "Leave", "Mute")) {
            val button = screen.onNode(hasText(words) and hasClickAction()).fetchSemanticsNode().boundsInRoot
            assertTrue("$words is not beside the screen", button.left >= theirs.right)
        }
        screen.onNodeWithContentDescription("Minimise").assertExists()
    }

    // Requirement: THR-27
    @Test
    fun a_phone_held_upright_offers_to_turn_their_screen_sideways_only_while_there_is_one() {
        open()
        screen.onNodeWithContentDescription("Rooms").performClick()
        tap("Kitchen")
        screen.await("You")
        screen.words("Turn sideways").assertDoesNotExist()

        rooms.here.value = rooms.here.value!!.copy(sharer = "Huy", screen = "of Huy")

        screen.await("Turn sideways")
    }

    // Requirement: THR-28
    @Test
    fun the_phone_stays_awake_while_a_screen_is_shared_and_not_otherwise() {
        open()
        screen.onNodeWithContentDescription("Rooms").performClick()
        tap("Kitchen")
        screen.await("You")
        fun awake(): Boolean {
            screen.waitForIdle()
            return (screen.onRoot().fetchSemanticsNode().root as ViewRootForTest).view.keepScreenOn
        }
        assertFalse(awake())

        rooms.here.value = rooms.here.value!!.copy(sharer = "Huy", screen = "of Huy")
        assertTrue(awake())

        rooms.here.value = rooms.here.value!!.copy(sharer = null, screen = null)
        assertFalse(awake())
    }

    // Requirement: THR-24
    @Test
    fun a_shared_screen_is_shown_under_the_sharers_name_and_the_bar_offers_watching_it() {
        open()
        screen.onNodeWithContentDescription("Rooms").performClick()
        tap("Kitchen")
        screen.await("You")

        rooms.here.value = rooms.here.value!!.copy(sharer = "Huy", screen = "of Huy")

        screen.await("Huy is sharing their screen")
        screen.await("the screen: of Huy")
        screen.onNodeWithContentDescription("Minimise").performClick()
        screen.await("Watch")
    }

    // Requirement: THR-23
    @Test
    fun the_line_of_a_talk_going_on_offers_joining_it() {
        open(talking = true)

        tap("Join")

        screen.waitUntil(10_000) { rooms.asked.isNotEmpty() }
        assertEquals(listOf("join g Family r1 Kitchen"), rooms.asked)
    }
}

package io.github.quaint666.gom.core.screens

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextReplacement
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.last
import io.github.quaint666.gom.core.chats.list
import io.github.quaint666.gom.core.chats.said
import io.github.quaint666.gom.core.thread.history
import io.github.quaint666.gom.core.thread.message
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test

private fun thread(closed: Boolean, startedBy: String) = """{"id":"t","name":"Dinner","rootMessageId":"m1","startedBy":"$startedBy",""" +
    """"lastSeq":2,"lastReadSeq":2,"replies":2,"unread":0,"followed":true,"closed":$closed,""" +
    """"lastMessage":{"seq":2,"body":"and fish","sender":{"id":"u2","displayName":"Lan"}}}"""

/** A group's threads on the phone's screens, against a server on the phone. */
class ThreadScreensTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server

    @Before
    fun signedIn() {
        phone.kept.language = "en"
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 200, """{"release":"4.0.0","limits":{"nameChars":60,"encryption":false}}""")
        server.route("GET /api/me", 200, ME)
        server.socket(object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                webSocket.send("""{"t":"ready","v":null}""")
            }
        })
        for (chat in listOf("g", "t", "n")) {
            server.route("GET /api/conversations/$chat/reads", 200, """{"enabled":true,"reads":[],"delivered":[]}""")
            server.route("POST /api/conversations/$chat/read", 204)
            server.route("POST /api/conversations/$chat/delivered", 204)
        }
        server.route("GET /api/conversations/g/members", 200, "[]")
        server.route("GET /api/conversations/g/messages", 200, history(message(1, "who is cooking")))
        server.route("GET /api/conversations/t/messages", 200, history(message(1, "I can bring rice"), message(2, "and fish")))
    }

    @After
    fun stop() = phone.close()

    private fun group(role: String = "member") = chat("g", "Family", "group") {
        put("role", role).put("memberCount", 3).put("lastSeq", 1).put("lastReadSeq", 1).put("threads", JSONArray().put("t"))
        put("threadUnread", 0)
        last(said("who is cooking"))
    }

    /** From the list into the group, with its one thread started by [startedBy]. */
    private fun open(closed: Boolean = false, startedBy: String = "u2", role: String = "member") {
        server.route("GET /api/conversations/g/threads", 200, """{"threads":[${thread(closed, startedBy)}]}""")
        server.route("GET /api/conversations", 200, list(group(role)))
        val gom = phone.gom()
        screen.setContent { GomScreens(gom, browse = {}, update = {}) }
        screen.await("Family")
        screen.onNode(hasText("Family") and hasClickAction()).performClick()
        screen.await("Dinner")
    }

    private fun tap(words: String) {
        screen.await(words)
        screen.onAllNodes(hasText(words) and hasClickAction() and !hasSetTextAction()).onLast().performSemanticsAction(SemanticsActions.OnClick)
    }

    private fun offered(label: String) = screen.onAllNodesWithContentDescription(label).fetchSemanticsNodes().size

    // Requirement: THR-16, THR-18
    @Test
    fun the_line_under_a_message_opens_its_thread_which_names_itself_and_back_returns_to_the_group() {
        open()

        tap("Dinner")
        screen.await("I can bring rice")
        screen.await("Family")
        screen.onNodeWithContentDescription("Back").performClick()

        screen.await("who is cooking")
        screen.await("Dinner")
    }

    // Requirement: THR-16
    @Test
    fun the_header_lists_the_groups_threads() {
        open()

        screen.onNodeWithContentDescription("Threads").performClick()
        screen.await("Main chat")
        screen.await("Lan: and fish")
        tap("Dinner")

        screen.await("I can bring rice")
    }

    // Requirement: THR-18
    @Test
    fun a_closed_thread_says_so_and_a_member_who_did_not_start_it_is_not_offered_reopening() {
        open(closed = true)
        tap("Dinner")

        screen.await("This thread is closed.")
        assertEquals(0, offered("Reopen thread"))
    }

    // Requirement: THR-18
    @Test
    fun a_deputy_closes_a_thread() {
        server.route("PUT /api/conversations/t/closed", 204)
        open(role = "deputy")
        tap("Dinner")
        screen.await("I can bring rice")

        screen.onNodeWithContentDescription("Close thread").performClick()

        screen.waitUntil(10_000) { server.sent("PUT /api/conversations/t/closed").isNotEmpty() }
        assertEquals(true, JSONObject(server.sent("PUT /api/conversations/t/closed").single()).getBoolean("on"))
    }

    // Requirement: THR-17
    @Test
    fun a_thread_is_started_from_a_message_with_a_typed_name() {
        server.route("POST /api/conversations/g/threads", 200, """{"id":"n"}""")
        open()

        screen.await("Dinner")
        screen.onNode(hasContentDescription("who is cooking", substring = true)).performSemanticsAction(SemanticsActions.OnLongClick)
        tap("Reply in a thread")
        screen.field("Name").performTextReplacement("Pudding")
        tap("Start thread")

        screen.waitUntil(10_000) { server.sent("POST /api/conversations/g/threads").isNotEmpty() }
        val body = JSONObject(server.sent("POST /api/conversations/g/threads").single())
        assertEquals("Pudding", body.getString("name"))
        assertEquals("m1", body.getString("rootMessageId"))
    }
}

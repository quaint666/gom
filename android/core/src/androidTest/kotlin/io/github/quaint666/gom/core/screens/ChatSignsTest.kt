package io.github.quaint666.gom.core.screens

import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.last
import io.github.quaint666.gom.core.chats.list
import io.github.quaint666.gom.core.chats.said
import io.github.quaint666.gom.core.thread.message
import java.util.concurrent.CopyOnWriteArrayList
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

private const val SEND = "POST /api/conversations/c/messages"
private const val FACTS = """{"release":"4.0.0","limits":{"quoteChars":100,"searchChars":100},"reactions":["👍","❤️"]}"""

/** Search, typing, "seen", mentions and unsent words in the list, against a server on the phone. */
class ChatSignsTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server
    private val sockets = LinkedBlockingQueue<WebSocket>()
    private val told = CopyOnWriteArrayList<String>()

    @Before
    fun signedIn() {
        phone.kept.language = "en"
        phone.kept.client = FACTS
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 200, FACTS)
        server.route("GET /api/me", 200, ME)
        server.route("POST /api/conversations/c/read", 204)
        server.route("POST /api/conversations/c/delivered", 204)
        server.socket(object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                sockets.add(webSocket)
                webSocket.send("""{"t":"ready","v":null}""")
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                told.add(text)
            }
        })
    }

    @After
    fun stop() = phone.close()

    private fun open(kind: String = "direct", shares: Boolean = true, read: Long = 0) {
        server.route("GET /api/conversations", 200, list(chat("c", "Lan", kind) {
            put("lastSeq", 1).put("lastReadSeq", 1).put("memberCount", 2).last(said("the last one"))
        }))
        val reads = if (read > 0) """[{"userId":"p-c","seq":$read}]""" else "[]"
        server.route("GET /api/conversations/c/reads", 200, """{"enabled":$shares,"reads":$reads,"delivered":[]}""")
        val gom = phone.gom()
        screen.setContent { GomScreens(gom, browse = {}, update = {}) }
        // A group's line in the list starts with who wrote it.
        screen.waitUntil(10_000) { screen.onAllNodes(hasText("the last one", substring = true)).fetchSemanticsNodes().isNotEmpty() }
        screen.onNode(hasText("Lan", substring = true) and hasClickAction()).performClick()
        screen.waitUntil(10_000) { screen.onAllNodes(hasSetTextAction()).fetchSemanticsNodes().isNotEmpty() }
    }

    private fun history(vararg messages: JSONObject) =
        server.route("GET /api/conversations/c/messages", 200, io.github.quaint666.gom.core.thread.history(*messages))

    private fun socket() = checkNotNull(sockets.peek() ?: sockets.poll(10, TimeUnit.SECONDS)) { "no socket" }

    private fun field() = screen.onNode(hasSetTextAction())

    private fun tapOn(name: String) = screen.onNode(hasContentDescription(name) and hasClickAction()).performClick()

    // Requirement: MSG-17, MSG-27
    @Test
    fun a_search_of_the_conversation_lists_what_the_server_found() {
        history(message(1, "their words"))
        server.route("GET /api/conversations/c/search", 200, """{"results":[${message(7, "Phở at noon")}]}""")
        open()
        screen.await("their words")

        // As on a phone's page: the search is in the chat's information.
        tapOn("Conversation info")
        screen.tap("Search messages")
        screen.onNode(hasContentDescription("Words to search for")).performTextInput("pho")

        screen.await("Phở at noon")
        assertTrue(server.addresses("GET /api/conversations/c/search", "Origin").single().first.endsWith("?q=pho"))
    }

    // Requirement: MSG-22
    @Test
    fun writing_is_told_to_the_server() {
        history(message(1, "my words", from = "u1", name = "Minh Tâm"))
        open(read = 1)
        // "Seen" shows that this person's own switch is known to be on.
        screen.await("Seen")

        field().performTextInput("hel")

        screen.waitUntil(10_000) { told.any { JSONObject(it).optString("t") == "typing" } }
    }

    // Requirement: MSG-22, MSG-20
    @Test
    fun someone_who_hides_their_reading_tells_nothing_of_their_typing() {
        history(message(1, "their words", from = "u1", name = "Minh Tâm"))
        server.route(SEND, 503)
        open(shares = false)
        screen.await("their words")

        field().performTextInput("hel")
        screen.waitForIdle()
        tapOn("Send")
        screen.waitUntil(10_000) { server.sent(SEND).isNotEmpty() }

        assertEquals(emptyList<String>(), told.filter { JSONObject(it).optString("t") == "typing" })
    }

    // Requirement: MSG-22
    @Test
    fun someone_typing_is_shown() {
        history(message(1, "their words"))
        open()
        screen.await("their words")

        socket().send("""{"t":"typing","c":"c","u":"p-c","n":"Lan"}""")

        screen.await("typing…")
    }

    // Requirement: MSG-37
    @Test
    fun your_newest_message_says_seen_once_it_is_read() {
        history(message(1, "my words", from = "u1", name = "Minh Tâm"))
        open(read = 1)

        screen.await("Seen")
    }

    // Requirement: MSG-23
    @Test
    fun a_member_chosen_after_an_at_is_written_and_sent_as_mentioned() {
        history(message(1, "their words"))
        server.route("GET /api/conversations/c/members", 200,
            """[{"id":"u1","displayName":"Minh Tâm","isMe":true},{"id":"u3","displayName":"Đào"}]""")
        server.route(SEND, 503)
        open(kind = "group")
        screen.await("their words")

        field().performTextInput("@da")
        screen.await("Đào")
        screen.tap("Đào")
        screen.waitForIdle()
        assertEquals("@Đào ", field().holds())
        tapOn("Send")

        screen.waitUntil(10_000) { server.sent(SEND).isNotEmpty() }
        assertEquals("u3", JSONObject(server.sent(SEND).first()).getJSONArray("mentions").getString(0))
    }

    // Requirement: MSG-50
    @Test
    fun words_typed_and_not_sent_stand_in_the_list_in_place_of_the_last_message() {
        history(message(1, "their words"))
        open()
        screen.await("their words")
        field().performTextInput("half written")

        tapOn("Back")

        screen.await("Draft: half written")
    }
}

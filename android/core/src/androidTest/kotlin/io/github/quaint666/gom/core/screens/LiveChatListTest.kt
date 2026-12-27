package io.github.quaint666.gom.core.screens

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.lifecycle.Lifecycle
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.last
import io.github.quaint666.gom.core.chats.list
import io.github.quaint666.gom.core.chats.said
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/** The chat list with the live socket, against a server on the phone. */
class LiveChatListTest {
    @get:Rule val screen = createAndroidComposeRule<ComponentActivity>()
    private val phone = Phone()
    private val server get() = phone.server

    /** The server's end of each socket the app opened, and the codes they were closed with. */
    private val sockets = LinkedBlockingQueue<WebSocket>()
    private val closed = LinkedBlockingQueue<Int>()

    /**
     * What the server has to tell, on whichever socket the app holds: the app replaces its socket when the phone's network changes,
     * which an emulator's does as it settles, and what was sent on the one before is not heard.
     */
    @Volatile
    private var news: String? = null

    private val listener = object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            sockets.add(webSocket)
            webSocket.send("""{"t":"ready","v":null}""")
            news?.let(webSocket::send)
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            closed.add(code)
            webSocket.close(code, null)
        }
    }

    @Before
    fun signedIn() {
        phone.kept.language = "en"
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 503)
        server.route("GET /api/me", 200, ME)
        server.route("GET /api/conversations", 200, list(chat("a", "Lan") { last(said("see you")) }, chat("b", "Hoa")))
        server.socket(listener)
    }

    @After
    fun stop() = phone.close()

    private fun open(): WebSocket {
        val gom = phone.gom()
        screen.setContent { GomScreens(gom, browse = {}, update = {}) }
        screen.await("see you")
        return socket()
    }

    private fun socket() = checkNotNull(sockets.poll(10, TimeUnit.SECONDS)) { "the app opened no socket" }

    private val message = """{"t":"event","c":"b","event":{"seq":2,"kind":"created","message":{"id":"m2","seq":2,
        "body":"on my way","createdAt":"2026-12-01T09:00:00+00:00","sender":{"id":"u3","displayName":"Hoa"}}}}"""

    // Requirement: DLV-12
    @Test
    fun a_message_that_arrives_is_shown_and_counted_and_moves_its_chat_up() {
        val socket = open()
        news = message
        socket.send(message)

        screen.await("on my way")

        fun top(words: String) = screen.onNode(hasText(words)).fetchSemanticsNode().boundsInRoot.top
        assert(top("Hoa") < top("Lan"))
    }

    // Requirement: PLT-5
    @Test
    fun the_no_connection_bar_has_a_retry_that_connects_again() {
        server.forget("GET /ws")
        val gom = phone.gom()
        screen.setContent { GomScreens(gom, browse = {}, update = {}) }
        screen.await("see you")
        screen.await("Try again")
        server.socket(listener)

        // Not `tap`: the bar is not in anything that scrolls.
        screen.onNode(hasText("Try again") and hasClickAction()).performClick()

        socket()
        screen.waitUntil(10_000) { screen.onAllNodes(hasText("Try again")).fetchSemanticsNodes().isEmpty() }
    }

    // Requirement: DLV-12
    @Test
    fun the_socket_is_closed_on_leaving_the_app_and_opened_again_on_coming_back() {
        open()

        screen.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        assertEquals(1000, closed.poll(10, TimeUnit.SECONDS))
        screen.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)

        assertNotNull(socket())
    }

    // Requirement: DLV-13
    @Test
    fun told_its_session_ended_the_app_goes_to_sign_in() {
        val socket = open()
        server.forget("GET /api/me")
        server.route("GET /api/me", 401, """{"error":"unauthorized"}""")

        socket.close(4401, "session ended")

        screen.await("Gom ID")
    }

    // Requirement: DLV-13, PLT-38
    @Test
    fun told_it_is_too_old_the_app_shows_the_update_screen() {
        open().close(4426, "app_update_required")

        screen.await("Update Gom")
    }
}

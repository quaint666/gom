package io.github.quaint666.gom.core.screens

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.performSemanticsAction
import io.github.quaint666.gom.core.calls.PhoneCalls
import io.github.quaint666.gom.core.calls.ShrunkCall
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.last
import io.github.quaint666.gom.core.chats.list
import io.github.quaint666.gom.core.chats.said
import io.github.quaint666.gom.core.thread.history
import io.github.quaint666.gom.core.thread.message
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/** The ways into a call and the bar of a shrunk one, with the phone's calls stood in for. */
class CallsTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server

    private class Calls(override val available: Boolean) : PhoneCalls {
        override val shrunk = MutableStateFlow<ShrunkCall?>(null)
        val made = mutableListOf<String>()
        @Volatile var backs = 0
        override fun call(conversation: String, name: String, avatar: String?, video: Boolean) { made += "$conversation $name $video" }
        override fun back() { backs++ }
        override fun end() = Unit
    }

    @Before
    fun signedIn() {
        phone.kept.language = "en"
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 503)
        server.route("GET /api/me", 200, ME)
        server.route("GET /api/friends", 200, """{"friends":[],"incoming":[],"outgoing":[]}""")
        server.route("GET /api/blocks", 200, "[]")
        server.route("GET /api/conversations/c/reads", 200, """{"enabled":true,"reads":[],"delivered":[]}""")
        server.route("POST /api/conversations/c/read", 204)
        server.route("POST /api/conversations/c/delivered", 204)
        server.route("GET /api/conversations", 200, list(chat("c", "Lan") { last(said("the last one")) }))
        val missed = message(1, "") {
            put("notice", JSONObject().put("type", "call")
                .put("call", JSONObject().put("callerId", "u2").put("outcome", "missed").put("video", true)))
        }
        server.route("GET /api/conversations/c/messages", 200, history(missed))
        server.connects()
    }

    @After
    fun stop() = phone.close()

    private fun press(what: SemanticsMatcher) {
        screen.onNode(what and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)
    }

    private fun open(calls: Calls) {
        val gom = phone.gom()
        gom.calls = calls
        screen.setContent { GomScreens(gom, browse = {}, update = {}) }
        screen.await("the last one")
        press(hasText("Lan"))
        screen.await("Missed video call")
    }

    // Requirement: CAL-1, CAL-39
    @Test
    fun a_friends_chat_calls_from_its_header_and_calls_a_missed_call_back() {
        val calls = Calls(available = true)
        open(calls)

        press(hasContentDescription("Voice call"))
        press(hasText("Call back"))

        assertEquals(listOf("c Lan false", "c Lan true"), calls.made)
    }

    // Requirement: CAL-11
    @Test
    fun a_friends_chat_starts_a_video_call_from_its_header() {
        val calls = Calls(available = true)
        open(calls)

        press(hasContentDescription("Video call"))

        assertEquals(listOf("c Lan true"), calls.made)
    }

    // Requirement: CAL-39
    @Test
    fun a_build_without_calls_offers_none() {
        open(Calls(available = false))

        screen.onNode(hasContentDescription("Voice call")).assertDoesNotExist()
        screen.onNode(hasContentDescription("Video call")).assertDoesNotExist()
        screen.words("Call back").assertDoesNotExist()
    }

    // Requirement: CAL-35, CAL-40
    @Test
    fun a_shrunk_call_has_a_bar_on_every_screen_that_brings_it_back() {
        val calls = Calls(available = true)
        open(calls)
        screen.words("Return to call").assertDoesNotExist()

        calls.shrunk.value = ShrunkCall("Lan", connectedAt = null, muted = true)
        screen.await("Return to call")
        screen.await("Lan · Calling…")
        screen.onNode(hasContentDescription("Mute")).assertExists()
        press(hasText("Return to call", substring = true))
        assertEquals(1, calls.backs)

        press(hasContentDescription("Back"))
        screen.await("Return to call")
        calls.shrunk.value = null
        screen.waitUntil(10_000) { screen.onAllNodes(hasText("Return to call")).fetchSemanticsNodes().isEmpty() }
    }
}

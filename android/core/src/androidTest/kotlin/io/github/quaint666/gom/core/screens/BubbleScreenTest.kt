package io.github.quaint666.gom.core.screens

import org.json.JSONObject
import org.json.JSONArray
import okhttp3.WebSocketListener
import okhttp3.WebSocket
import okhttp3.Response
import java.util.concurrent.TimeUnit
import java.util.concurrent.LinkedBlockingQueue
import io.github.quaint666.gom.core.thread.event
import io.github.quaint666.gom.core.sound.Speaker
import io.github.quaint666.gom.core.Gom
import androidx.compose.ui.test.hasText
import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Box
import org.junit.Assert.assertTrue
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.Lifecycle
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Composable
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.last
import io.github.quaint666.gom.core.chats.list
import io.github.quaint666.gom.core.chats.said
import io.github.quaint666.gom.core.thread.history
import io.github.quaint666.gom.core.thread.message
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test

private const val SEND = "POST /api/conversations/c/messages"
private const val FACTS = """{"release":"4.0.0","limits":{"encryption":false,"messageChars":4000},"reactions":["👍","❤️"]}"""

/** The one chat a bubble shows. */
class BubbleScreenTest {
    @get:Rule val screen = createAndroidComposeRule<ComponentActivity>()
    private val phone = Phone()
    private val server get() = phone.server
    private val opened = mutableListOf<String>()
    @Volatile private var gone = false
    private val sockets = LinkedBlockingQueue<WebSocket>()

    @Before
    fun signedIn() {
        phone.kept.language = "en"
        phone.kept.client = FACTS
        phone.copies.belongTo("u1")
        phone.copies.keepMe(ME)
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 200, FACTS)
        server.route("GET /api/me", 200, ME)
        server.route("GET /api/conversations/c/messages", 200, history(message(1, "in the bubble")))
        server.route("POST /api/conversations/c/read", 204)
        server.route("POST /api/conversations/c/delivered", 204)
        server.socket(object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                sockets.add(webSocket)
                webSocket.send("""{"t":"ready","v":null}""")
            }
        })
    }

    @After
    fun stop() = phone.close()

    private fun list(hidden: Boolean = false, id: String = "c") =
        server.route("GET /api/conversations", 200, list(chat(id, "Lan") {
            put("hidden", hidden)
            last(said("the last one"))
        }))

    /** The window as Android drives it: in front, away and back. */
    private class Window : LifecycleOwner {
        val life = LifecycleRegistry(this)
        override val lifecycle: Lifecycle get() = life
    }

    private val window by lazy { Window() }

    /** Android's Back as it reaches the window under everything drawn: what would go on to Android, which closes the bubble. */
    private var leftToAndroid = 0

    private fun start(restored: StateRestorationTester? = null, chat: String = "c") {
        val gom = phone.gom()
        val content: @Composable () -> Unit = {
            CompositionLocalProvider(LocalLifecycleOwner provides window) {
                BubbleScreen(gom, chat, full = { opened += it }, gone = { gone = true })
            }
        }
        // Added before anything is drawn, so whatever the screen takes of Back comes first.
        screen.runOnUiThread { screen.activity.onBackPressedDispatcher.addCallback { leftToAndroid++ } }
        if (restored != null) restored.setContent(content) else screen.setContent(content)
        screen.runOnUiThread { window.life.currentState = Lifecycle.State.RESUMED }
    }

    private fun there(description: String) = screen.onAllNodes(hasContentDescription(description)).fetchSemanticsNodes().isNotEmpty()

    private fun press(description: String) {
        screen.waitUntil(10_000) { there(description) }
        screen.onNode(hasContentDescription(description) and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)
    }

    // Requirement: NOT-27
    @Test
    fun the_bubble_shows_its_chat_and_the_message_field_and_no_list() {
        list()
        start()

        screen.await("in the bubble")
        screen.onNode(hasSetTextAction()).assertExists()
        screen.words("the last one").assertDoesNotExist()
    }

    // Requirement: NOT-27
    @Test
    fun a_message_sent_from_the_bubble_goes_to_that_chat() {
        list()
        server.route(SEND, 200, message(2, "from here", from = "u1").put("conversationId", "c").toString())
        start()
        screen.await("in the bubble")

        screen.onNode(hasSetTextAction()).performTextInput("from here")
        press("Send")

        screen.waitUntil(10_000) { server.sent(SEND).isNotEmpty() }
        assertEquals(1, server.sent(SEND).size)
    }

    // Requirement: NOT-27
    @Test
    fun the_chats_information_opens_the_full_app() {
        list()
        start()

        press("Conversation info")

        screen.runOnIdle { assertEquals(listOf("/c/c"), opened) }
    }

    // Requirement: NOT-27
    @Test
    fun back_in_a_bubble_is_left_to_android_to_close_it() {
        list()
        start()
        screen.await("in the bubble")

        screen.runOnUiThread { screen.activity.onBackPressedDispatcher.onBackPressed() }

        screen.runOnIdle { assertEquals(1, leftToAndroid) }
    }

    // Requirement: NOT-27
    @Test
    fun the_arrow_at_the_top_closes_the_bubble_as_back_does() {
        list()
        start()
        screen.await("in the bubble")

        press("Back")

        screen.runOnIdle { assertEquals(1, leftToAndroid) }
    }

    // Requirement: NOT-28
    @Test
    fun a_chat_hidden_meanwhile_closes_the_bubble() {
        list(hidden = true)
        start()

        screen.waitUntil(10_000) { gone }
    }

    // Requirement: NOT-27
    @Test
    fun a_chat_that_is_not_the_persons_any_more_closes_the_bubble() {
        list(id = "d")
        start()

        screen.waitUntil(10_000) { gone }
    }

    // Requirement: ACC-36
    @Test
    fun signed_out_the_bubble_closes_showing_nothing() {
        phone.cookies.put("__Host-gom", null)
        list()
        start()

        screen.waitUntil(10_000) { gone }
        screen.words("in the bubble").assertDoesNotExist()
    }

    // Requirement: ACC-31
    @Test
    fun a_sign_in_the_server_no_longer_takes_is_asked_about_before_the_bubble_closes() {
        server.route("GET /api/conversations", 401)
        start()

        screen.waitUntil(10_000) { gone }
        assertTrue(server.sent("GET /api/me").isNotEmpty())
    }

    // Requirement: ACC-36
    @Test
    fun a_bubble_opened_under_another_sign_in_closes_when_it_comes_back() {
        list()
        start()
        screen.await("in the bubble")

        screen.runOnUiThread { window.life.currentState = Lifecycle.State.STARTED }
        phone.cookies.put("__Host-gom", "s2")
        screen.runOnUiThread { window.life.currentState = Lifecycle.State.RESUMED }

        screen.waitUntil(10_000) { gone }
    }

    // Requirement: MSG-67
    @Test
    fun what_is_typed_in_a_bubble_is_there_after_android_rebuilds_it() {
        list()
        val restored = StateRestorationTester(screen)
        start(restored)
        screen.await("in the bubble")
        screen.onNode(hasSetTextAction()).performTextInput("half a thought")

        restored.emulateSavedInstanceStateRestore()

        screen.await("half a thought")
    }

    // Requirement: MSG-41
    @Test
    fun a_threads_bubble_opens_knowing_what_is_new_in_it() {
        server.route("GET /api/conversations", 200, list(chat("g", "Family", "group") {
            put("threads", JSONArray().put("t"))
            last(said("the last one"))
        }))
        server.route("GET /api/conversations/g/threads", 200,
            """{"threads":[{"id":"t","name":"Dinner","startedBy":"u2","lastSeq":3,"lastReadSeq":1,"unread":2,"replies":3}]}""")
        server.route("GET /api/conversations/g/members", 200, "[]")
        server.route("GET /api/conversations/t/messages", 200, history(message(1, "rice"), message(2, "fish"), message(3, "soup")))

        start(chat = "t")

        screen.await("2 new messages")
    }

    // Requirement: SET-4
    @Test
    fun a_bubble_that_comes_back_is_in_the_language_chosen_meanwhile() {
        list()
        start()
        screen.await("in the bubble")

        screen.runOnUiThread { window.life.currentState = Lifecycle.State.STARTED }
        phone.kept.language = "vi"
        screen.runOnUiThread { window.life.currentState = Lifecycle.State.RESUMED }

        screen.waitUntil(10_000) { there("Quay lại") }
    }

    /** Two chats, each in a window of its own, sharing one app as the whole app and a bubble do. */
    private fun twoWindows(first: String, second: String): Gom {
        server.route("GET /api/conversations", 200, list(chat("c", "Lan") { last(said("one")) }, chat("d", "Hoa") { last(said("two")) }))
        server.route("GET /api/conversations/d/messages", 200, history(message(1, "in the other window")))
        server.route("POST /api/conversations/d/read", 204)
        server.route("POST /api/conversations/d/delivered", 204)
        val gom = phone.gom()
        screen.setContent {
            Column {
                for (id in listOf(first, second)) {
                    Box(Modifier.weight(1f)) { BubbleScreen(gom, id, full = {}, gone = {}) }
                }
            }
        }
        return gom
    }

    // Requirement: MSG-67
    @Test
    fun what_is_typed_in_one_window_is_there_in_the_other_of_the_same_chat() {
        twoWindows("c", "c")
        screen.waitUntil(10_000) { screen.onAllNodes(hasSetTextAction()).fetchSemanticsNodes().size == 2 }

        screen.onAllNodes(hasSetTextAction())[0].performTextInput("half a thought")

        screen.waitUntil(10_000) { screen.onAllNodes(hasText("half a thought")).fetchSemanticsNodes().size == 2 }
    }

    // Requirement: MED-36
    @Test
    fun a_voice_message_goes_on_playing_when_another_windows_chat_moves() {
        val voice = JSONObject().put("id", "v1").put("kind", "file").put("name", "v.wav").put("size", 2048).put("audio", true)
        server.forget("GET /api/conversations/c/messages")
        server.route("GET /api/conversations/c/messages", 200,
            history(message(1, "in the bubble") { put("attachments", JSONArray(listOf(voice))) }))
        val gom = twoWindows("c", "d")
        gom.player.speaker = { Silent() }
        screen.await("in the bubble")
        screen.await("in the other window")
        screen.waitForIdle()
        assertTrue(gom.player.toggle("v1") { byteArrayOf(1) })
        assertEquals("v1", gom.player.now()?.id)

        checkNotNull(sockets.poll(10, TimeUnit.SECONDS)).send(
            JSONObject(event(2, message(2, "moved"))).put("c", "d").toString())
        screen.await("moved")
        screen.waitForIdle()

        assertEquals("v1", gom.player.now()?.id)
    }

    private class Silent : Speaker {
        override fun load(sound: ByteArray, ended: () -> Unit, interrupted: () -> Unit) = true
        override fun play(speed: Float) = true
        override fun pause() = Unit
        override fun seek(ms: Int) = Unit
        override val position = 0
        override val length = 1000
        override fun release() = Unit
    }
}

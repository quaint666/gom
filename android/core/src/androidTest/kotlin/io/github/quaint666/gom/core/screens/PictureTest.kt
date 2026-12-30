package io.github.quaint666.gom.core.screens

import androidx.compose.ui.test.doubleClick
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.last
import io.github.quaint666.gom.core.chats.list
import io.github.quaint666.gom.core.chats.said
import io.github.quaint666.gom.core.thread.event
import io.github.quaint666.gom.core.thread.history
import io.github.quaint666.gom.core.thread.message
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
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

private const val SEND = "POST /api/conversations/c/messages"
private const val UP = "POST /api/conversations/c/attachments"

private const val FACTS = """{"release":"4.0.0","limits":{"encryption":false},"reactions":[]}"""

/** Pictures in a conversation, against a server on the phone. The server's pictures never load here: their places do. */
class PictureTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server
    private val sockets = LinkedBlockingQueue<WebSocket>()

    private fun picture(id: String) = JSONObject().put("id", id).put("kind", "image").put("name", "$id.webp").put("width", 800)
        .put("height", 400)

    private fun carrying(vararg ids: String) = message(1, "look") { put("attachments", JSONArray(ids.map(::picture))) }

    @Before
    fun signedIn() {
        phone.kept.language = "en"
        // Read before: without them a message would wait, as it cannot be told whether its chat is encrypted.
        phone.kept.client = FACTS
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 503)
        server.route("GET /api/me", 200, ME)
        server.route("GET /api/conversations", 200, list(chat("c", "Lan") { last(said("the last one")) }))
        server.socket(object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                sockets.add(webSocket)
                webSocket.send("""{"t":"ready","v":null}""")
            }
        })
    }

    @After
    fun stop() = phone.close()

    private fun open(messages: String, restored: StateRestorationTester? = null, before: (Gom) -> Unit = {}) {
        server.route("GET /api/conversations/c/messages", 200, messages)
        val gom = phone.gom()
        before(gom)
        if (restored != null) restored.setContent { GomScreens(gom, browse = {}, update = {}) }
        else screen.setContent { GomScreens(gom, browse = {}, update = {}) }
        screen.await("the last one")
        screen.onNode(hasText("Lan") and hasClickAction()).performClick()
    }

    private fun there(description: String) = screen.onAllNodes(hasContentDescription(description)).fetchSemanticsNodes().isNotEmpty()

    private fun awaitThere(description: String) = screen.waitUntil(10_000) { there(description) }

    private fun press(description: String) = screen.onNode(hasContentDescription(description) and hasClickAction()).performClick()

    // Requirement: MED-15
    @Test
    fun a_picture_has_its_place_before_it_loads() {
        open(history(carrying("p1")))
        awaitThere("View picture 1 of 1")

        val place = screen.onNode(hasContentDescription("View picture 1 of 1")).fetchSemanticsNode().boundsInRoot

        assertEquals(2f, place.width / place.height, 0.05f)
    }

    private fun png() = java.io.ByteArrayOutputStream().also {
        android.graphics.Bitmap.createBitmap(8, 4, android.graphics.Bitmap.Config.ARGB_8888).compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
    }.toByteArray()

    private fun reads(words: String) = screen.onAllNodesWithText(words).fetchSemanticsNodes().isNotEmpty()

    private fun asked(path: String) = server.sent("GET /api/attachments/$path").size

    // Requirement: MED-55
    @Test
    fun a_picture_opened_large_shows_its_small_one_while_the_full_one_is_not_here() {
        // The fifth is behind "+2": nothing of it has been asked for when the viewer comes to it.
        open(history(carrying("p1", "p2", "p3", "p4", "p5", "p6"))) { server.routeBytes("GET /api/attachments/p5/thumb", png()) }
        awaitThere("View picture 4 of 6")
        press("View picture 4 of 6")
        screen.await("4 / 6")

        screen.onNode(hasContentDescription("Picture viewer")).performTouchInput { swipeLeft() }
        screen.await("5 / 6")

        awaitThere("p5.webp")
        check(!reads("Downloading and opening…"))
    }

    // Requirement: MED-55
    @Test
    fun it_says_it_is_downloading_only_after_half_a_second_with_nothing_to_show() {
        open(history(carrying("p1")))
        awaitThere("View picture 1 of 1")
        screen.mainClock.autoAdvance = false

        press("View picture 1 of 1")
        screen.mainClock.advanceTimeBy(200)
        check(!reads("Downloading and opening…"))
        screen.mainClock.advanceTimeBy(600)

        check(reads("Downloading and opening…"))
    }

    // Requirement: MED-56
    @Test
    fun on_a_network_that_is_not_metered_the_open_chats_pictures_are_fetched_before_they_are_opened() {
        open(history(carrying("p1"))) {
            it.attachments.unmetered = { true }
            server.routeBytes("GET /api/attachments/p1", png())
        }
        awaitThere("View picture 1 of 1")
        screen.waitUntil(10_000) { asked("p1") == 1 }

        press("View picture 1 of 1")
        awaitThere("p1.webp")

        assertEquals(1, asked("p1"))
    }

    // Requirement: MED-56
    @Test
    fun on_a_metered_network_the_full_picture_is_fetched_only_when_it_is_opened() {
        open(history(carrying("p1"))) { it.attachments.unmetered = { false } }
        awaitThere("View picture 1 of 1")
        screen.waitUntil(10_000) { asked("p1/thumb") > 0 }
        Thread.sleep(1_000)
        assertEquals(0, asked("p1"))

        press("View picture 1 of 1")

        screen.waitUntil(10_000) { asked("p1") == 1 }
    }

    // no requirement: the look; a picture sent with no words is not squeezed to the width of its time
    @Test
    fun a_picture_with_no_words_is_as_wide_as_its_shape_allows() {
        val tall = picture("p1").put("width", 500).put("height", 1000)
        open(history(message(1, "") { put("attachments", JSONArray(listOf(tall))) }))
        awaitThere("View picture 1 of 1")

        // No taller than 360, and half as wide as tall.
        screen.onNode(hasContentDescription("View picture 1 of 1")).assertWidthIsEqualTo(180.dp).assertHeightIsEqualTo(360.dp)
    }

    // Requirement: MED-19, MED-38
    @Test
    fun a_picture_opens_large_and_a_swipe_steps_to_the_next_also_after_the_screen_is_redrawn() {
        val restored = StateRestorationTester(screen)
        open(history(carrying("p1", "p2")), restored)
        awaitThere("View picture 1 of 2")

        press("View picture 1 of 2")
        screen.await("1 / 2")
        screen.onNode(hasContentDescription("Picture viewer")).performTouchInput { swipeLeft() }
        screen.await("2 / 2")

        restored.emulateSavedInstanceStateRestore()
        screen.await("2 / 2")
        press("Close")
        screen.waitUntil(10_000) { !there("Picture viewer") }
    }

    // Requirement: MED-44
    @Test
    fun a_double_press_zooms_in_and_another_puts_the_picture_back() {
        open(history(carrying("p1")))
        awaitThere("View picture 1 of 1")
        press("View picture 1 of 1")
        screen.await("1 / 1")
        val out = screen.onNode(hasContentDescription("Zoom out"))
        out.assertIsNotEnabled()

        screen.onNode(hasContentDescription("Picture viewer")).performTouchInput { doubleClick() }
        screen.waitForIdle()
        out.assertIsEnabled()

        screen.onNode(hasContentDescription("Picture viewer")).performTouchInput { doubleClick() }
        screen.waitForIdle()
        out.assertIsNotEnabled()
    }

    // Requirement: MED-43
    @Test
    fun of_six_pictures_four_are_shown_and_the_fourth_says_two_more() {
        open(history(carrying("p1", "p2", "p3", "p4", "p5", "p6")))

        awaitThere("View picture 4 of 6")

        check(!there("View picture 5 of 6"))
        screen.onNodeWithText("+2", useUnmergedTree = true).assertExists()
        press("View picture 4 of 6")
        screen.waitUntil(10_000) { screen.onAllNodesWithText("4 / 6").fetchSemanticsNodes().isNotEmpty() }
    }

    // Requirement: MED-23
    @Test
    fun the_viewer_closes_when_its_picture_is_taken_back() {
        open(history(carrying("p1")))
        awaitThere("View picture 1 of 1")
        press("View picture 1 of 1")
        screen.await("1 / 1")

        val socket = checkNotNull(sockets.poll(10, TimeUnit.SECONDS)) { "no socket" }
        socket.send(event(2, message(1, "") { put("deleted", true) }, "deleted"))

        screen.waitUntil(10_000) { !there("Picture viewer") }
    }

    // Requirement: MED-33
    @Test
    fun a_waiting_picture_shows_how_far_it_is_and_can_be_taken_out() {
        server.route(UP, 503)
        open(history(message(1, "the last one"))) { it.tray.add("u1", "c", "cat.jpg", 0, "pixels".byteInputStream()) }
        awaitThere("Uploading cat.jpg")
        screen.onNode(hasContentDescription("Send")).assertIsNotEnabled()

        press("Remove cat.jpg")

        screen.waitUntil(10_000) { !there("Uploading cat.jpg") }
    }

    // Requirement: MED-22
    @Test
    fun once_the_pictures_are_up_they_are_sent_as_one_message() {
        server.route(UP, 201, picture("p9").toString())
        server.route(SEND, 200, message(2, "", from = "u1") { put("attachments", JSONArray(listOf(picture("p9")))) }.toString())
        open(history(message(1, "the last one"))) { it.tray.add("u1", "c", "cat.jpg", 0, "pixels".byteInputStream()) }
        awaitThere("Remove cat.jpg")
        screen.waitUntil(10_000) { server.sent(UP).isNotEmpty() && !there("Uploading cat.jpg") }

        press("Send")

        screen.waitUntil(10_000) { server.sent(SEND).isNotEmpty() }
        assertEquals("p9", JSONObject(server.sent(SEND).single()).getJSONArray("attachments").getString(0))
        screen.waitUntil(10_000) { !there("Remove cat.jpg") }
    }
}

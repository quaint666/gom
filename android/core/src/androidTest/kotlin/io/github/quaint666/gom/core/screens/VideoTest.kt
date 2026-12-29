package io.github.quaint666.gom.core.screens

import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.core.app.ActivityOptionsCompat
import org.junit.Assert.assertEquals
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.performClick
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.last
import io.github.quaint666.gom.core.chats.list
import io.github.quaint666.gom.core.chats.said
import io.github.quaint666.gom.core.thread.history
import io.github.quaint666.gom.core.thread.message
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test

private const val FACTS = """{"release":"4.0.0","limits":{"encryption":false},"reactions":[]}"""
private const val TILE = "Video clip.mp4, 0:42 long"

/** A video in a conversation, against a server on the phone whose bytes are no video. */
class VideoTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server

    @Before
    fun signedIn() {
        phone.kept.language = "en"
        phone.kept.client = FACTS
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 503)
        server.route("GET /api/me", 200, ME)
        server.route("GET /api/conversations", 200, list(chat("c", "Lan") { last(said("the last one")) }))
        server.connects()
        server.route("GET /api/attachments/m1", 200, "not a video", "Content-Type" to "video/mp4")
        val video = JSONObject().put("id", "m1").put("kind", "video").put("name", "clip.mp4").put("width", 1280).put("height", 720)
            .put("durationMs", 42_000)
        server.route("GET /api/conversations/c/messages", 200,
            history(message(1, "the last one") { put("attachments", JSONArray(listOf(video))) }))
    }

    @After
    fun stop() = phone.close()

    private fun open(answers: ActivityResultRegistryOwner? = null) {
        val gom = phone.gom()
        screen.setContent {
            val app = @Composable { GomScreens(gom, browse = {}, update = {}) }
            if (answers == null) app() else CompositionLocalProvider(LocalActivityResultRegistryOwner provides answers) { app() }
        }
        screen.await("the last one")
        screen.onNode(hasText("Lan") and hasClickAction()).performClick()
        screen.waitUntil(10_000) { there(TILE) }
    }

    private fun there(description: String) = screen.onAllNodes(hasContentDescription(description)).fetchSemanticsNodes().isNotEmpty()

    private fun press(description: String) = screen.onNode(hasContentDescription(description) and hasClickAction()).performClick()

    // Requirement: MED-9
    @Test
    fun a_video_that_cannot_be_played_says_so_and_offers_to_save_it() {
        open()

        press(TILE)

        screen.await("Cannot play on this device. Download it to watch.")
        screen.waitUntil(10_000) { there("Save to device") }
    }

    // Requirement: MED-28
    @Test
    fun the_picture_chooser_offers_every_picture_and_video() {
        val asked = mutableListOf<Any?>()
        open(object : ActivityResultRegistryOwner {
            override val activityResultRegistry = object : ActivityResultRegistry() {
                override fun <I, O> onLaunch(requestCode: Int, contract: ActivityResultContract<I, O>, input: I,
                    options: ActivityOptionsCompat?) {
                    asked.add(input)
                }
            }
        })

        press("Attach a file")
        screen.tap("Send pictures or videos")

        screen.waitUntil(10_000) { asked.isNotEmpty() }
        assertEquals(ActivityResultContracts.PickVisualMedia.ImageAndVideo, (asked.single() as PickVisualMediaRequest).mediaType)
    }

    // no requirement: the look; a video keeps the picture's four buttons, so the arrows stay put
    @Test
    fun a_video_shows_the_zoom_buttons_and_neither_can_be_pressed() {
        open()
        press(TILE)
        screen.waitUntil(10_000) { there("Close") }

        screen.onNode(hasContentDescription("Zoom out")).assertIsNotEnabled()
        screen.onNode(hasContentDescription("Zoom in")).assertIsNotEnabled()
    }

    // Requirement: MED-37
    @Test
    fun leaving_the_video_returns_to_its_message() {
        open()
        press(TILE)
        screen.waitUntil(10_000) { there("Close") }

        press("Close")

        screen.waitUntil(10_000) { there(TILE) && !there("Close") }
    }
}

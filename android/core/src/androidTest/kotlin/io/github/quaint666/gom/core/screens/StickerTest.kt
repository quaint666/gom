package io.github.quaint666.gom.core.screens

import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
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
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test

private const val SEND = "POST /api/conversations/c/messages"
private val PACK = "b".repeat(32)
private const val PACKS = "GET /api/sticker-packs"

private const val FACTS = """{"release":"4.0.0","limits":{"encryption":false},"reactions":[]}"""

/** Stickers in a conversation, against a server on the phone. */
class StickerTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server
    private val theirs = "c-" + "a".repeat(32)

    private fun pack(saved: Boolean) = JSONObject().put("id", PACK).put("name", "Cats").put("maker", "Lan").put("saved", saved)
        .put("mine", false).put("standard", false).put("hidden", false)
        .put("stickers", JSONArray(listOf(JSONObject().put("code", theirs))))

    @Before
    fun signedIn() {
        phone.kept.language = "en"
        // Read before: without them a message would wait, as it cannot be told whether its chat is encrypted.
        phone.kept.client = FACTS
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 503)
        server.route("GET /api/me", 200, ME)
        server.route("GET /api/conversations", 200, list(chat("c", "Lan") { last(said("the last one")) }))
        server.connects()
        // Their picture cannot be had here: its place and its button are there all the same.
        server.route("GET /api/stickers/${"a".repeat(32)}", 503)
    }

    @After
    fun stop() = phone.close()

    private fun open(messages: String) {
        server.route("GET /api/conversations/c/messages", 200, messages)
        val gom = phone.gom()
        screen.setContent { GomScreens(gom, browse = {}, update = {}) }
        screen.await("the last one")
        screen.onNode(hasText("Lan") and hasClickAction()).performClick()
        awaitThere("Emoji and stickers")
    }

    private fun there(description: String) = screen.onAllNodes(hasContentDescription(description)).fetchSemanticsNodes().isNotEmpty()

    private fun awaitThere(description: String) = screen.waitUntil(10_000) { there(description) }

    private fun press(description: String) = screen.onNode(hasContentDescription(description) and hasClickAction()).performClick()

    // Requirement: MED-24, MED-11
    @Test
    fun a_sticker_tapped_in_the_panel_is_sent_at_once_as_the_whole_message() {
        server.route(SEND, 200, message(2, "", from = "u1") { put("sticker", "1f600") }.toString())
        open(history(message(1, "the last one")))

        press("Emoji and stickers")
        awaitThere("Send sticker 😀")
        press("Send sticker 😀")

        screen.waitUntil(10_000) { server.sent(SEND).isNotEmpty() }
        val sent = JSONObject(server.sent(SEND).single())
        assertEquals("1f600", sent.getString("sticker"))
        assertEquals("", sent.getString("body"))
        // It heads "Recent" the next time.
        screen.waitUntil(10_000) { there("Recent") }
    }

    // Requirement: MED-24
    @Test
    fun an_emoji_goes_into_the_message_field_and_nothing_is_sent() {
        open(history(message(1, "the last one")))

        press("Emoji and stickers")
        screen.onNode(hasText("Emoji") and hasClickAction()).performClick()
        awaitThere("😀")
        press("😀")

        assertEquals("😀", screen.onNode(hasSetTextAction()).holds())
        assertEquals(0, server.sent(SEND).size)
    }

    // Requirement: MED-16
    @Test
    fun a_sticker_someone_made_opens_its_pack_which_can_be_saved() {
        server.route("GET /api/stickers/${"a".repeat(32)}/pack", 200, pack(saved = false).toString())
        server.route("PUT /api/sticker-packs/$PACK/saved", 204)
        open(history(message(1, "the last one"), message(2, "") { put("sticker", theirs) }))

        awaitThere("Sticker. See the pack")
        press("Sticker. See the pack")
        screen.await("Save this pack")
        screen.tap("Save this pack")

        screen.await("Unsave")
        screen.await("Saved. This pack is in your sticker panel.")
    }

    // Requirement: MED-16
    @Test
    fun the_gear_opens_my_stickers_and_going_back_returns_to_the_conversation() {
        server.route(PACKS, 200, "[]")
        open(history(message(1, "the last one")))

        press("Emoji and stickers")
        awaitThere("Manage stickers")
        press("Manage stickers")
        screen.await("No sticker packs yet")
        press("Back")

        screen.await("the last one")
    }

    // Requirement: MED-16
    @Test
    fun a_saved_pack_taken_out_of_the_panel_can_be_brought_back_before_the_server_is_told() {
        server.route(PACKS, 200, JSONArray(listOf(pack(saved = true))).toString())
        open(history(message(1, "the last one")))

        press("Emoji and stickers")
        awaitThere("Cats")
        press("Cats")
        screen.tap("Unsave")
        screen.tap("Undo")

        awaitThere("Cats")
        assertEquals(0, server.sent("DELETE /api/sticker-packs/$PACK/saved").size)
    }
}

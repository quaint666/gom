package io.github.quaint666.gom.core.screens

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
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
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test

private const val PINS = "GET /api/conversations/c/pins"
private const val PIN = "/api/conversations/c/messages/m1/pin"
private const val MEDIA = "GET /api/conversations/c/media"
private const val FACTS = """{"release":"4.0.0","limits":{"quoteChars":100,"pins":3,"reportNoteChars":500},"reactions":["👍","❤️"]}"""

private fun pins(vararg messages: JSONObject) = JSONObject().put("pins", JSONArray(messages.toList())).toString()

private fun item(seq: Long, id: String, kind: String, name: String, words: String = "") = JSONObject()
    .put("attachment", JSONObject().put("id", id).put("kind", kind).put("name", name).put("size", 2048))
    .put("messageId", "m$seq").put("seq", seq).put("createdAt", "2026-12-01T09:00:00+00:00")
    .put("sender", JSONObject().put("id", "u2").put("displayName", "Lan")).put("body", words)

private fun media(vararg items: JSONObject, hasMore: Boolean = false) =
    JSONObject().put("items", JSONArray(items.toList())).put("hasMore", hasMore).toString()

/** Pins, the lists of pictures and files, the colours of a chat and the report of a group, against a server on the phone. */
class ChatInfoTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server

    @Before
    fun signedIn() {
        phone.kept.language = "en"
        phone.kept.client = FACTS
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 200, FACTS)
        server.route("GET /api/me", 200, ME)
        server.route("GET /api/conversations/c/messages", 200, history(message(1, "their words")))
        server.connects()
    }

    @After
    fun stop() = phone.close()

    private fun direct() = chat("c", "Lan") { put("lastSeq", 1).put("lastReadSeq", 1).last(said("the last one")) }

    private fun open(row: JSONObject = direct()) {
        server.route("GET /api/conversations", 200, list(row))
        val gom = phone.gom()
        screen.setContent { GomScreens(gom, browse = {}, update = {}) }
        // A group's line in the list starts with who wrote it.
        screen.waitUntil(10_000) { screen.onAllNodes(hasText("the last one", substring = true)).fetchSemanticsNodes().isNotEmpty() }
        screen.onNode(hasText(row.getString("title")) and hasClickAction()).performClick()
        // The message's own row: the pin bar reads the same words and can be drawn before it.
        screen.waitUntil(10_000) { screen.onAllNodes(row("their words")).fetchSemanticsNodes().isNotEmpty() }
    }

    private fun information() {
        screen.onNode(hasContentDescription("Conversation info") and hasClickAction()).performClick()
        screen.await("Pictures, videos and files")
    }

    private fun row(words: String) = SemanticsMatcher("message $words") { node ->
        node.config.getOrElseNullable(SemanticsProperties.ContentDescription) { null }?.any { words in it } == true
    }

    private fun menu(words: String) = screen.onNode(row(words)).performSemanticsAction(SemanticsActions.OnLongClick)

    /** A choice drawn without words, by its name. */
    private fun choose(name: String) {
        screen.onNode(hasContentDescription(name) and hasClickAction()).performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
    }

    private fun requested(request: String): String {
        screen.waitUntil(10_000) { server.sent(request).isNotEmpty() }
        return server.sent(request).first()
    }

    // Requirement: UX-21
    @Test
    fun a_groups_members_are_there_in_the_first_frame_of_its_information() {
        val members = "GET /api/conversations/c/members"
        server.route(members, 200, """[{"id":"u2","displayName":"Hoa","avatar":null,"isMe":false,"role":"member","isFriend":false,""" +
            """"gomId":null,"request":"none"}]""")
        open(chat("c", "Family", "group") { put("role", "member").put("memberCount", 2).put("lastSeq", 1).put("lastReadSeq", 1).last(said("the last one")) })
        // "@" offers the members once they have arrived: what the chat has is then there to be had.
        screen.onNode(hasSetTextAction()).performTextInput("@")
        screen.waitUntil(10_000) { screen.onAllNodes(hasText("Hoa", substring = true)).fetchSemanticsNodes().isNotEmpty() }

        screen.onNode(hasContentDescription("Conversation info") and hasClickAction()).performClick()
        screen.await("Members")
        screen.mainClock.autoAdvance = false
        screen.onNode(hasText("Members") and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)
        screen.mainClock.advanceTimeByFrame()

        screen.onNode(hasText("Hoa", substring = true) and !hasSetTextAction()).assertExists()
    }

    // Requirement: UX-42
    @Test
    fun the_pencil_on_a_groups_picture_offers_to_remove_it() {
        server.route("GET /api/conversations/c/members", 200, "[]")
        server.route("DELETE /api/conversations/c/avatar", 204)
        open(chat("c", "Family", "group") {
            put("role", "leader").put("avatar", "a1").put("memberCount", 2).put("lastSeq", 1).put("lastReadSeq", 1).last(said("the last one"))
        })
        screen.onNode(hasContentDescription("Conversation info") and hasClickAction()).performClick()
        screen.await("Members")

        choose("Change picture")
        screen.tap("Remove picture")

        requested("DELETE /api/conversations/c/avatar")
    }

    // Requirement: MSG-58
    @Test
    fun the_information_offers_the_search_of_the_chat() {
        open()
        information()

        screen.tap("Search messages")

        screen.waitUntil(10_000) { screen.onAllNodes(hasContentDescription("Words to search for")).fetchSemanticsNodes().isNotEmpty() }
    }

    // Requirement: MSG-14
    @Test
    fun a_message_is_pinned_from_its_menu_and_then_shows_under_the_header() {
        server.route(PINS, 200, pins())
        server.route("PUT $PIN", 204)
        open()
        screen.words("Pinned messages").assertDoesNotExist()

        server.onArrival("PUT $PIN") {
            server.forget(PINS)
            server.route(PINS, 200, pins(message(1, "their words")))
        }
        menu("their words")
        screen.tap("Pin")

        requested("PUT $PIN")
        screen.await("Pinned messages")
    }

    // Requirement: MSG-14
    @Test
    fun a_pin_past_the_limit_is_refused_with_the_number() {
        server.route(PINS, 200, pins())
        server.route("PUT $PIN", 409, """{"error":"pin_limit"}""")
        open()

        menu("their words")
        screen.tap("Pin")

        screen.await("You can pin at most 3 messages. Unpin one first.")
    }

    // Requirement: MSG-14
    @Test
    fun a_pinned_message_is_offered_to_be_unpinned() {
        server.route(PINS, 200, pins(message(1, "their words")))
        server.route("DELETE $PIN", 204)
        open()
        screen.await("Pinned messages")

        menu("their words")
        screen.tap("Unpin")

        requested("DELETE $PIN")
    }

    // Requirement: MSG-14
    @Test
    fun the_newest_pin_shows_with_a_count_that_opens_them_all() {
        server.route(PINS, 200, pins(message(9, "newest pin"), message(8, "older pin")))
        open()
        screen.await("newest pin")
        screen.words("older pin").assertDoesNotExist()

        // The bar does not scroll, so its click is made directly.
        screen.onNode(hasText("2 messages") and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)

        screen.await("older pin")
    }

    // Requirement: MSG-58
    // Requirement: MED-20
    @Test
    fun the_information_has_the_pins_and_lists_pictures_apart_from_files_as_far_back_as_asked() {
        server.route(PINS, 200, pins(message(9, "a pinned one")))
        server.route(MEDIA, 200, media(item(5, "a1", "image", "beach.jpg"), hasMore = true))
        server.route(MEDIA, 200, media(item(4, "a2", "file", "list.pdf", "the shopping")))
        open()
        information()
        screen.await("a pinned one")

        screen.tap("Pictures, videos and files")
        screen.await("list.pdf")
        screen.words("Pictures and videos").assertExists()
        screen.words("Files").assertExists()
        screen.words("the shopping").assertExists()
        screen.onNode(hasContentDescription("beach.jpg")).assertExists()

        server.forget(MEDIA)
        server.route(MEDIA, 200, media(item(5, "a1", "image", "beach.jpg"), hasMore = true))
        server.route(MEDIA, 200, media(item(3, "a3", "image", "older.jpg")))
        server.route(MEDIA, 200, media(item(4, "a2", "file", "list.pdf")))
        screen.tap("See more")

        screen.waitUntil(10_000) { screen.onAllNodes(hasContentDescription("older.jpg")).fetchSemanticsNodes().isNotEmpty() }
        assertTrue(server.addresses(MEDIA, "Accept").any { "kind=image&before=5" in it.first })
    }

    // Requirement: SET-7
    @Test
    fun a_colour_chosen_for_everyone_is_sent_for_the_chat_and_a_refusal_is_said() {
        server.route("PUT /api/conversations/c/look", 403, """{"error":"not_friends"}""")
        open()
        information()
        screen.tap("Colour and background")
        screen.tap("Everyone")
        choose("Sky")
        screen.tap("Save")

        screen.await("You can only message friends.")
        val body = JSONObject(requested("PUT /api/conversations/c/look"))
        assertEquals("troi", body.getString("palette"))
        assertTrue(body.isNull("pattern"))
    }

    // Requirement: SET-7
    @Test
    fun a_colour_for_yourself_only_is_sent_as_your_own() {
        server.route("PUT /api/conversations/c/my-look", 204)
        open()
        information()
        screen.tap("Colour and background")
        choose("Plum")
        screen.tap("Save")

        assertEquals("man", JSONObject(requested("PUT /api/conversations/c/my-look")).getString("palette"))
        assertEquals(0, server.sent("PUT /api/conversations/c/look").size)
    }

    // Requirement: RPT-1
    // Requirement: RPT-4
    @Test
    fun a_group_is_reported_by_itself_with_no_offer_to_block() {
        server.route("GET /api/conversations/c/members", 200, "[]")
        server.route("POST /api/reports", 204)
        open(chat("c", "Family", "group") { put("role", "member").put("memberCount", 3).put("lastSeq", 1).put("lastReadSeq", 1).last(said("the last one")) })
        information()

        screen.tap("Report")
        screen.await("Report Family")
        screen.words("Also block Family").assertDoesNotExist()
        screen.tap("Send report")

        screen.await("Sent to the owner.")
        assertEquals("""{"conversationId":"c"}""", server.sent("POST /api/reports").single())
    }
}

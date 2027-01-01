package io.github.quaint666.gom.core.screens

import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.CompositionLocalProvider
import android.animation.ValueAnimator
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.provider.MediaStore
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.test.platform.app.InstrumentationRegistry
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.last
import io.github.quaint666.gom.core.chats.list
import io.github.quaint666.gom.core.chats.said
import io.github.quaint666.gom.core.notify.PhoneNotices
import io.github.quaint666.gom.core.thread.history
import io.github.quaint666.gom.core.thread.message
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test

private const val INTO_D = "POST /api/conversations/d/messages"
private const val COPY = "POST /api/conversations/d/attachments/copy"
private const val PUSH = "PUT /api/push/fcm"
private const val FACTS = """{"release":"4.0.0","limits":{"encryption":false,"messageChars":4000},"reactions":["👍","❤️"]}"""
private const val LONG = "a message long enough to make its bubble wide"

/** Passing on, pasted and moving pictures, the sides of reactions and calls, and the offer of notifications. */
class ThreadExtrasTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server

    /** A phone whose notifications work and are allowed. */
    private class Notices : PhoneNotices {
        override val available = true
        override val service = true
        @Volatile var address: String? = null
        /** The chat the screens last said the person is looking at. */
        @Volatile var looking: String? = null
        override fun allowed() = true
        override fun canAsk() = false
        override fun asked() = Unit
        override fun channelOff() = false
        override fun openSettings() = Unit
        override fun id() = address
        override fun register(done: (String?) -> Unit) {
            address = "fid-1"
            done(address)
        }
        override fun unregister() = Unit
        override fun level(level: String) = Unit
        override fun viewing(chat: String?) { looking = chat }
        /** The chats last said to have no bubble. */
        @Volatile var shut: Set<String> = emptySet()
        override fun shut(chats: Set<String>) { shut = chats }
        @Volatile var noBubbles = false
        @Volatile var bubbleSettings = 0
        override fun bubblesOff() = noBubbles
        override fun openBubbleSettings() { bubbleSettings++ }
        override fun connected(list: String) = Unit
        override fun wipe() = Unit
    }

    @Before
    fun signedIn() {
        phone.kept.language = "en"
        phone.kept.client = FACTS
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 200, FACTS)
        server.route("GET /api/me", 200, ME)
        server.route("GET /api/conversations", 200,
            list(chat("c", "Lan") { last(said("the last one")) }, chat("d", "Hoa"), chat("h", "Secret") { put("hidden", true) }))
        server.connects()
    }

    @After
    fun stop() = phone.close()

    private fun start(onTop: () -> Boolean = { true }, before: (Gom) -> Unit = {}) {
        val gom = phone.gom()
        before(gom)
        screen.setContent { CompositionLocalProvider(LocalOnTop provides onTop()) { GomScreens(gom, browse = {}, update = {}) } }
        screen.await("the last one")
    }

    private fun open(vararg messages: JSONObject) {
        server.route("GET /api/conversations/c/messages", 200, history(*messages))
        start()
        screen.onNode(hasText("Lan") and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)
    }

    private fun there(description: String) = screen.onAllNodes(hasContentDescription(description)).fetchSemanticsNodes().isNotEmpty()

    private fun press(description: String) {
        screen.waitUntil(10_000) { there(description) }
        screen.onNode(hasContentDescription(description) and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)
    }

    /** A button that stands in nothing that scrolls. */
    private fun pressText(words: String) {
        screen.await(words)
        screen.onNode(hasText(words) and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)
    }

    private fun forwardFromMenu(words: String) {
        screen.waitUntil(10_000) { screen.onAllNodes(hasContentDescription(words, substring = true)).fetchSemanticsNodes().isNotEmpty() }
        screen.onNode(hasContentDescription(words, substring = true)).performSemanticsAction(SemanticsActions.OnLongClick)
        screen.tap("Forward")
        screen.await("Hoa")
    }

    private fun tick(name: String) {
        screen.onNode(hasText(name) and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)
    }

    // Requirement: PLT-9, NOT-9
    @Test
    fun the_chat_on_screen_is_said_for_its_messages_not_to_be_announced_and_leaving_it_takes_that_back() {
        val notices = Notices()
        server.route("GET /api/conversations/c/messages", 200, history(message(1, "hello")))
        start { it.notices = notices }

        screen.onNode(hasText("Lan") and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)
        screen.waitUntil(10_000) { notices.looking == "c" }

        press("Back")
        screen.waitUntil(10_000) { notices.looking == null }
    }

    // Requirement: NOT-9
    @Test
    fun a_chat_behind_another_window_is_not_the_one_looked_at() {
        val notices = Notices()
        server.route("GET /api/conversations/c/messages", 200, history(message(1, "hello")))
        var onTop by mutableStateOf(true)
        start({ onTop }) { it.notices = notices }
        screen.onNode(hasText("Lan") and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)
        screen.waitUntil(10_000) { notices.looking == "c" }

        onTop = false
        screen.waitUntil(10_000) { notices.looking == null }
        onTop = true
        screen.waitUntil(10_000) { notices.looking == "c" }
    }

    // Requirement: NOT-28
    @Test
    fun a_hidden_chat_is_said_to_have_no_bubble() {
        val notices = Notices()
        start { it.notices = notices }

        screen.waitUntil(10_000) { notices.shut == setOf("h") }
    }

    // Requirement: MSG-16, MSG-49
    @Test
    fun a_message_is_passed_on_with_a_note_and_where_it_went_is_said() {
        server.route(INTO_D, 200, message(1, "x", from = "u1").put("conversationId", "d").toString())
        open(message(1, "pass me on"))
        forwardFromMenu("pass me on")
        tick("Hoa")
        screen.onNode(hasContentDescription("Note to send with it")).performTextInput("and a note")

        pressText("Forward (1)")

        screen.await("Forwarded to Hoa.")
        assertEquals(listOf("pass me on", "and a note"), server.sent(INTO_D).map { JSONObject(it).getString("body") })
    }

    // Requirement: UX-36
    @Test
    fun forwarding_is_asked_over_the_conversation_not_in_its_place() {
        open(message(1, "pass me on"))

        forwardFromMenu("pass me on")

        val sheet = screen.onNode(SemanticsMatcher.expectValue(SemanticsProperties.PaneTitle, "Forward")).fetchSemanticsNode().boundsInRoot
        assertTrue("it starts at ${sheet.top}, the top of the screen", sheet.top > 0f)
    }

    // Requirement: MSG-49
    @Test
    fun a_hidden_chat_is_offered_only_once_searched_and_cancel_sends_nothing() {
        open(message(1, "pass me on"))
        forwardFromMenu("pass me on")
        screen.words("Secret").assertDoesNotExist()
        screen.onNode(hasContentDescription("Search conversations") and hasSetTextAction()).performTextInput("secr")
        screen.await("Secret")
        tick("Secret")

        pressText("Cancel")

        screen.waitUntil(10_000) { screen.onAllNodes(hasText("Forward (1)")).fetchSemanticsNodes().isEmpty() }
        assertEquals(emptyList<String>(), server.sent("POST /api/conversations/h/messages"))
    }

    // Requirement: MSG-49
    @Test
    fun a_refusal_names_why_and_a_picture_that_cannot_be_copied_sends_nothing() {
        server.route(COPY, 403, """{"error":"not_friends"}""")
        open(message(1, "with a picture") {
            put("attachments", JSONArray().put(JSONObject().put("id", "p1").put("kind", "image").put("name", "a.webp")))
        })
        forwardFromMenu("with a picture")
        tick("Hoa")

        pressText("Forward (1)")

        screen.await("You can only message friends.")
        assertEquals(emptyList<String>(), server.sent(INTO_D))
    }

    // Requirement: MSG-32
    @Test
    fun a_reaction_sits_at_the_left_of_your_own_message_and_the_right_of_anothers() {
        fun reacted(id: String) = JSONArray().put(JSONObject().put("emoji", "👍")
            .put("users", JSONArray().put(JSONObject().put("id", id).put("displayName", "Lan"))))
        open(message(1, "theirs: $LONG") { put("reactions", reacted("u2")) },
            message(2, "mine: $LONG", from = "u1", name = "Minh Tâm") { put("reactions", reacted("u2")) })
        screen.waitUntil(10_000) { screen.onAllNodes(hasContentDescription("👍: Lan")).fetchSemanticsNodes().size == 2 }

        val badges = screen.onAllNodes(hasContentDescription("👍: Lan")).fetchSemanticsNodes().map { it.boundsInRoot }
            .sortedBy { it.top }
        fun words(start: String) = screen.onNode(hasText("$start: $LONG"), useUnmergedTree = true).fetchSemanticsNode().boundsInRoot

        assertTrue(badges[0].center.x > words("theirs").center.x)
        assertTrue(badges[1].center.x < words("mine").center.x)
    }

    // Requirement: CAL-7
    @Test
    fun a_call_is_a_card_on_the_side_of_whoever_called() {
        fun call(seq: Long, from: String, outcome: String) = message(seq, "", from = from) {
            put("notice", JSONObject().put("type", "call")
                .put("call", JSONObject().put("callerId", from).put("outcome", outcome).put("seconds", 65)))
        }
        open(call(1, "u2", "missed"), call(2, "u1", "completed"))
        screen.await("Missed call")
        screen.await("Voice call")

        fun left(words: String) = screen.onNode(hasText(words)).fetchSemanticsNode().boundsInRoot.left
        assertTrue(left("Missed call") < left("Voice call"))
        screen.onNode(hasText("Outgoing call · 1:05", substring = true)).assertExists()
    }

    // Requirement: MED-8, MED-42
    @Test
    fun a_moving_picture_plays_with_a_button_that_pauses_it_and_starts_still_where_animations_are_off() {
        open(message(1, "look") {
            put("attachments", JSONArray().put(JSONObject().put("id", "g1").put("kind", "image").put("name", "a.gif")
                .put("width", 200).put("height", 200).put("animated", true)))
        })
        val moves = ValueAnimator.areAnimatorsEnabled()
        val first = if (moves) "Pause the moving picture" else "Play the moving picture"
        val then = if (moves) "Play the moving picture" else "Pause the moving picture"

        press(first)

        screen.waitUntil(10_000) { there(then) }
        // The whole picture is asked for once it is to move.
        press(then)
        screen.waitUntil(10_000) { server.sent("GET /api/attachments/g1").isNotEmpty() }
    }

    // Requirement: MED-22
    @Test
    fun a_pasted_picture_waits_in_the_tray() {
        server.route("POST /api/conversations/c/attachments", 503)
        open(message(1, "the last one"))
        screen.waitUntil(10_000) { screen.onAllNodes(hasSetTextAction()).fetchSemanticsNodes().isNotEmpty() }
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val name = "gom-paste-${UUID.randomUUID()}.png"
        val values = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, name)
            put(MediaStore.Images.Media.MIME_TYPE, "image/png")
        }
        val uri = checkNotNull(context.contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values))
        try {
            checkNotNull(context.contentResolver.openOutputStream(uri)).use { it.write("pixels".toByteArray()) }
            screen.runOnUiThread {
                context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newUri(context.contentResolver, "p", uri))
            }

            screen.onNode(hasSetTextAction()).performSemanticsAction(SemanticsActions.PasteText)

            screen.waitUntil(10_000) { there("Remove $name") }
        } finally {
            context.contentResolver.delete(uri, null, null)
        }
    }

    // Requirement: NOT-1
    @Test
    fun the_chat_list_offers_notifications_and_turn_on_registers_the_phone() {
        server.route("GET /api/push", 200, """{"subscribed":false,"level":"words"}""")
        server.route(PUSH, 204)
        start { it.notices = Notices() }
        screen.await("Turn on notifications to know when a message arrives.")

        pressText("Turn on")

        screen.waitUntil(10_000) { server.sent(PUSH).isNotEmpty() }
        screen.waitUntil(10_000) { screen.onAllNodes(hasText("Turn on")).fetchSemanticsNodes().isEmpty() }
    }

    // Requirement: NOT-1
    @Test
    fun later_hides_the_offer_for_good() {
        server.route("GET /api/push", 200, """{"subscribed":false,"level":"words"}""")
        start { it.notices = Notices() }
        screen.await("Turn on notifications to know when a message arrives.")

        pressText("Later")

        screen.waitUntil(10_000) { screen.onAllNodes(hasText("Turn on")).fetchSemanticsNodes().isEmpty() }
        assertTrue(phone.kept.pushLater)
        assertEquals(emptyList<String>(), server.sent(PUSH))
    }

    private fun notificationSettings(notices: Notices) {
        notices.address = "fid-1"
        server.route("GET /api/push", 200, """{"subscribed":true,"level":"words"}""")
        start { it.notices = notices }
        pressText("Settings")
        screen.await("Notifications")
        screen.onNode(hasText("Notifications") and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)
        screen.await("Notifications show:")
    }

    // Requirement: NOT-30
    @Test
    fun a_phone_with_bubbles_off_is_told_so_with_a_way_to_its_settings() {
        val notices = Notices().apply { noBubbles = true }
        notificationSettings(notices)

        screen.await("Chat bubbles are turned off in the phone’s settings.")
        pressText("Open Android’s settings")

        screen.runOnIdle { assertEquals(1, notices.bubbleSettings) }
    }

    // Requirement: NOT-30
    @Test
    fun a_phone_with_bubbles_on_is_told_nothing_of_them() {
        notificationSettings(Notices())

        screen.words("Chat bubbles are turned off in the phone’s settings.").assertDoesNotExist()
    }
}

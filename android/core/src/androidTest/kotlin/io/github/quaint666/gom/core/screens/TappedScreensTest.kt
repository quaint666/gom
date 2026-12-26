package io.github.quaint666.gom.core.screens

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performSemanticsAction
import io.github.quaint666.gom.core.chats.list
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test

private const val FRIENDS = """{"friends":[{"id":"u8","gomId":"lan_le","displayName":"Lan","avatar":null,"createdAt":"2026-01-02T03:04:05Z"}],""" +
    """"incoming":[{"id":"u7","gomId":"hoa_le","displayName":"Hoa","avatar":null,""" +
    """"createdAt":"2026-01-02T03:04:05Z"}],"outgoing":[]}"""

/** What a tapped notification opens beside a conversation, and what Contacts opens of the group screens. */
class TappedScreensTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server

    @Before
    fun signedIn() {
        phone.kept.language = "en"
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 200, facts())
        server.route("GET /api/me", 200, profile { put("isOwner", true).put("twoStep", true) })
        server.route("GET /api/blocks", 200, "[]")
        server.route("GET /api/conversations", 200, list())
        server.route("GET /api/friends", 200, FRIENDS)
        server.route("GET /api/join-requests", 200, """{"open":true,"requests":[{"gomId":"lan_anh","displayName":"Lan Anh",""" +
            """"note":"It is Lan","requestedAt":"2026-12-01T10:00:00+00:00","refused":false}]}""")
        server.route("GET /api/contact", 200, """{"messages":[{"id":"c1","body":"I cannot sign in","replyTo":null,""" +
            """"createdAt":"2026-12-01T10:00:00+00:00"}]}""")
        server.connects()
    }

    @After
    fun stop() = phone.close()

    private fun open(tapped: String? = null) {
        val gom = phone.gom()
        screen.setContent { GomScreens(gom, browse = {}, update = {}, tapped = tapped) }
    }

    private fun choose(words: String) {
        screen.await(words)
        screen.onAllNodes(hasText(words) and hasClickAction() and !hasSetTextAction()).onLast().performSemanticsAction(SemanticsActions.OnClick)
    }

    // Requirement: NOT-23
    @Test
    fun a_tapped_friend_request_opens_the_requests_and_back_leads_to_chats() {
        open("/friends")

        screen.await("Hoa")
        screen.onNodeWithContentDescription("Back").performSemanticsAction(SemanticsActions.OnClick)
        screen.await("Contacts")
    }

    // Requirement: NOT-23
    @Test
    fun a_tapped_join_request_opens_who_is_asking() {
        open("/settings/requests")

        screen.await("Lan Anh")
    }

    // Requirement: NOT-23
    @Test
    fun a_tapped_contact_message_opens_the_messages() {
        open("/settings/contact")

        screen.await("I cannot sign in")
    }

    // Requirement: GRP-1
    @Test
    fun a_new_group_can_be_begun_from_contacts() {
        open()

        choose("Contacts")
        screen.waitUntil(10_000) { screen.onAllNodes(hasContentDescription("Add")).fetchSemanticsNodes().isNotEmpty() }
        screen.onNodeWithContentDescription("Add").performSemanticsAction(SemanticsActions.OnClick)
        choose("New group")

        screen.await("Group name")
    }
}

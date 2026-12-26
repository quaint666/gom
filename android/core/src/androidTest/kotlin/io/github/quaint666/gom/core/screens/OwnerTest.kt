package io.github.quaint666.gom.core.screens

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test

private const val NOTE = "Hàng xóm ở tầng ba"
private const val LETTER = "Please delete what you hold about me"

/** The owner's two screens, requests to join and contact messages, against a server on the phone. */
class OwnerTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server
    private val app = SettingsHarness(phone)

    @Before
    fun ready() {
        app.prepare()
    }

    @After
    fun stop() = phone.close()

    private fun request(gomId: String, name: String, note: String, refused: Boolean = false) = JSONObject().put("gomId", gomId)
        .put("displayName", name).put("note", note).put("requestedAt", "2026-12-01T10:00:00+00:00").put("refused", refused)

    private fun requests(vararg rows: JSONObject) = JSONObject().put("open", true).put("requests", JSONArray(rows.toList())).toString()

    private fun letter(id: String, body: String, replyTo: String?) =
        JSONObject().put("id", id).put("body", body).put("replyTo", replyTo).put("createdAt", "2026-12-01T10:00:00+00:00")

    private fun open(owner: Boolean = true, twoStep: Boolean = true, start: String? = null) {
        server.route("GET /api/client", 200, facts())
        server.route("GET /api/me", 200, profile { put("isOwner", owner).put("twoStep", twoStep) })
        server.route("GET /api/blocks", 200, "[]")
        server.route("GET /api/join-requests", 200,
            requests(request("lan_anh", "Lan Anh", NOTE), request("someone", "Someone", "Hello", refused = true)))
        server.route("GET /api/conversations", 200,
            """[{"id":"g1","kind":"group","title":"Family","role":"leader"},{"id":"g2","kind":"group","title":"Work","role":"member"}]""")
        server.route("GET /api/contact", 200,
            JSONObject().put("messages", JSONArray(listOf(letter("c1", LETTER, "me@example.com")))).toString())
        screen.setContent { app.Settings(start) }
    }

    private fun sent(request: String): String {
        screen.waitUntil(10_000) { server.sent(request).isNotEmpty() }
        return server.sent(request).single()
    }

    private fun asked(request: String) = server.arrived.count { it.first == request }

    /** Taps the button that reads [words], not the words of a question that also say it. */
    private fun press(words: String) {
        screen.onNode(hasText(words) and hasClickAction()).performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
    }

    // Requirement: OWN-12, SET-14
    @Test
    fun a_row_says_how_many_wait_and_leads_to_who_asked_with_their_note() {
        open()

        screen.await("1 waiting")
        press("Asking to join")

        screen.await(NOTE)
        screen.words("Waiting for approval (1)").assertExists()
        screen.onNode(isToggleable()).assertIsOn()
        screen.words("Hello").assertDoesNotExist()
        press("Refused (1)")
        screen.words("Hello").assertExists()
    }

    // Requirement: OWN-12, INV-9, INV-10
    @Test
    fun approving_can_put_the_person_into_a_group_the_owner_leads() {
        server.route("POST /api/join-requests/lan_anh/approve", 204)
        open(start = "requests")
        screen.await("Family")
        screen.words("Work").assertDoesNotExist()

        press("Family")
        press("Approve")

        assertEquals("g1", JSONObject(sent("POST /api/join-requests/lan_anh/approve")).getString("group"))
    }

    // Requirement: OWN-12, INV-9
    @Test
    fun refusing_asks_first() {
        server.route("POST /api/join-requests/lan_anh/refuse", 204)
        open(start = "requests")
        screen.await(NOTE)

        press("Refuse")
        screen.await("Refuse Lan Anh? They are told, and you can still approve them later.")
        assertEquals(0, asked("POST /api/join-requests/lan_anh/refuse"))
        press("Refuse")

        sent("POST /api/join-requests/lan_anh/refuse")
    }

    // Requirement: OWN-12, INV-9
    @Test
    fun a_refused_request_can_be_deleted() {
        server.route("DELETE /api/join-requests/someone", 204)
        open(start = "requests")
        screen.await(NOTE)

        press("Refused (1)")
        press("Delete")

        sent("DELETE /api/join-requests/someone")
    }

    // Requirement: UX-14
    @Test
    fun the_switch_goes_back_when_the_server_refuses() {
        server.route("PUT /api/sign-up-open", 500)
        open(start = "requests")
        screen.await(NOTE)

        screen.onNode(isToggleable()).performScrollTo().performSemanticsAction(SemanticsActions.OnClick)

        screen.await("Gom has a problem. Please try again in a few minutes.")
        screen.onNode(isToggleable()).assertIsOn()
    }

    // Requirement: OWN-13
    @Test
    fun a_contact_message_shows_how_to_answer_and_is_deleted_only_after_asking() {
        server.route("DELETE /api/contact/c1", 204)
        open()
        screen.await("1 message")
        press("Contact messages")
        screen.await(LETTER)
        screen.onNode(hasText("reach them at: me@example.com", substring = true)).assertExists()

        press("Delete")
        screen.await("Delete this letter?")
        assertEquals(0, asked("DELETE /api/contact/c1"))
        press("Delete letter")

        sent("DELETE /api/contact/c1")
    }

    // Requirement: OWN-14
    @Test
    fun neither_a_note_nor_a_message_is_written_to_the_phone() {
        open()
        screen.await("1 waiting")
        press("Asking to join")
        screen.await(NOTE)
        // The way back is an arrow: its words are for TalkBack only.
        screen.onNode(hasContentDescription("Back to Settings")).performClick()
        press("Contact messages")
        screen.await(LETTER)

        val data = InstrumentationRegistry.getInstrumentation().targetContext.dataDir
        val written = data.walk().filter { it.isFile }.map { it.readBytes().toString(Charsets.UTF_8) }.toList()
        assertTrue(written.none { NOTE in it || LETTER in it })
    }

    // Requirement: OWN-15, SET-14
    @Test
    fun the_owners_other_parts_say_they_open_in_the_browser() {
        open()
        screen.await("1 waiting")

        press("Storage")

        assertEquals(listOf("${server.origin}/settings/storage"), app.opened)
        assertEquals(5, screen.onAllNodes(hasText("Opens in the browser")).fetchSemanticsNodes().size)
    }

    // Requirement: SET-3, SEC-21
    @Test
    fun a_member_sent_to_an_owners_screen_gets_the_menu_and_nothing_is_asked() {
        open(owner = false, start = "requests")

        screen.await("Read receipts: on")

        screen.words("Asking to join").assertDoesNotExist()
        screen.words(NOTE).assertDoesNotExist()
        assertEquals(0, asked("GET /api/join-requests"))
        assertEquals(0, asked("GET /api/contact"))
    }

    // Requirement: OWN-11
    @Test
    fun an_owner_without_two_step_sign_in_is_told_and_nothing_is_asked() {
        open(twoStep = false, start = "contact")

        screen.await("Go to Account")

        assertEquals(0, asked("GET /api/contact"))
    }
}

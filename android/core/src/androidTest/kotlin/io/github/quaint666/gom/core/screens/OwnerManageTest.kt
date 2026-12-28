package io.github.quaint666.gom.core.screens

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import java.time.LocalDate
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test

private const val INVITE = """{"id":"i1","createdAt":"2026-12-01T10:00:00+00:00","expiresAt":"2026-12-08T10:00:00+00:00",
  "uses":1,"maxUses":10,"status":"active","members":[{"gomId":"lan_anh","displayName":"Lan Anh"}],"group":null}"""
private const val MEMBERS = """[{"gomId":"minh_tam","displayName":"Minh Tâm","isOwner":true,"disabled":false},
  {"gomId":"lan_anh","displayName":"Lan Anh","isOwner":false,"disabled":false}]"""
private const val REPORTS = """{"reports":[{"id":"r1","createdAt":"2026-12-01T10:00:00+00:00","kind":"message","note":"rude",
  "group":null,"reporter":{"gomId":"lan_anh","displayName":"Lan Anh"},
  "about":{"gomId":"someone","displayName":"Someone","isOwner":false,"locked":false},"canRemove":true,
  "lines":[{"sender":"Someone","at":"2026-12-01T09:00:00+00:00","body":"the rude words","sticker":false,"pictures":2,"videos":0,
  "files":0,"reported":true}]}]}"""
private const val COUNTS = """"pictures":{"count":3,"bytes":2048},"videos":{"count":0,"bytes":0},"files":{"count":0,"bytes":0}"""
private const val STORAGE = """{"disk":{"total":2147483648,"free":1073741824},"database":1048576,"uploadsFolder":1024,$COUNTS,
  "direct":{"conversations":1,"messages":2,"files":0,"bytes":0},
  "groups":[{"id":"g9","title":"Old","members":0,"messages":4,"files":0,"bytes":0},
  {"id":"g1","title":"Family","members":3,"messages":9,"files":1,"bytes":10}],"people":[]}"""
private const val TRIM = "POST /api/owner/trim/files"

/** The owner's screens for invites, members, reports and storage, against a server on the phone. */
class OwnerManageTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server
    private val app = SettingsHarness(phone)

    @Before
    fun ready() {
        app.prepare()
        server.route("GET /api/client", 200, facts())
        server.route("GET /api/me", 200, profile { put("isOwner", true).put("twoStep", true) })
        server.route("GET /api/blocks", 200, "[]")
        server.route("GET /api/conversations", 200, "[]")
        server.route("GET /api/invites", 200, "[$INVITE]")
        server.route("GET /api/users", 200, MEMBERS)
        server.route("GET /api/owner/sticker-packs", 200, "[]")
        server.route("GET /api/owner/reports", 200, REPORTS)
        server.route("GET /api/owner/storage", 200, STORAGE)
    }

    @After
    fun stop() = phone.close()

    private fun open(start: String? = null) = screen.setContent {
        CompositionLocalProvider(LocalDayPicker provides { picked -> picked(LocalDate.of(2026, 12, 1)) }) { app.Settings(start) }
    }

    private fun press(words: String) {
        screen.onNode(hasText(words) and hasClickAction()).performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
    }

    /** A "⋮" or a box, known by what a screen reader calls it. */
    private fun open(name: String, scroll: Boolean = true) {
        screen.onNodeWithContentDescription(name).apply { if (scroll) performScrollTo() }.performSemanticsAction(SemanticsActions.OnClick)
    }

    private fun named(name: String) {
        screen.waitUntil(10_000) { screen.onAllNodes(hasContentDescription(name)).fetchSemanticsNodes().isNotEmpty() }
    }

    private fun asked(request: String) = server.arrived.count { it.first == request }

    private fun sent(request: String): String {
        screen.waitUntil(10_000) { server.sent(request).isNotEmpty() }
        return server.sent(request).single()
    }

    // Requirement: OWN-15, OWN-8
    @Test
    fun the_owners_parts_say_what_they_hold_and_open_in_the_app() {
        open()
        screen.await("1 link working")
        screen.await("2 members")
        screen.await("1 waiting")

        press("Members")

        screen.await("Lan Anh")
        assertEquals(emptyList<String>(), app.opened)
    }

    // Requirement: OWN-1
    @Test
    fun a_new_invite_shows_its_link_and_who_came_by_an_old_one_is_listed() {
        server.route("POST /api/invites", 200, """{"id":"i2","token":"t","path":"/join/#t","expiresAt":"2026-12-08T10:00:00+00:00"}""")
        open(start = "invites")
        screen.await("Joined: Lan Anh (@lan_anh)")

        press("Make a new invite")

        screen.await("${server.origin}/join/#t")
        assertEquals(7, JSONObject(sent("POST /api/invites")).getInt("days"))
    }

    // Requirement: OWN-1
    @Test
    fun a_link_is_revoked_only_after_asking() {
        server.route("DELETE /api/invites/i1", 204)
        open(start = "invites")
        named("Invite options")

        open("Invite options")
        screen.await("Revoke invite")
        press("Revoke invite")
        screen.await("Revoke this invite?")
        assertEquals(0, asked("DELETE /api/invites/i1"))
        press("Revoke invite")

        sent("DELETE /api/invites/i1")
    }

    // Requirement: OWN-1, OWN-6
    @Test
    fun locking_a_member_asks_first_and_the_owner_has_no_menu() {
        server.route("POST /api/users/lan_anh/disable", 204)
        open(start = "members")
        named("Options for Lan Anh")
        screen.onNodeWithContentDescription("Options for Minh Tâm").assertDoesNotExist()

        open("Options for Lan Anh")
        screen.await("Lock account")
        press("Lock account")
        screen.await("Lock this account?")
        assertEquals(0, asked("POST /api/users/lan_anh/disable"))
        press("Lock account")

        sent("POST /api/users/lan_anh/disable")
    }

    // Requirement: OWN-1
    @Test
    fun a_password_reset_link_is_asked_for_first_and_then_shown() {
        server.route("POST /api/users/lan_anh/reset-link", 200, """{"path":"/reset/#t","expiresAt":"2026-12-08T10:00:00+00:00"}""")
        open(start = "members")
        named("Options for Lan Anh")

        open("Options for Lan Anh")
        screen.await("Make a password reset link")
        press("Make a password reset link")
        screen.await("Make a password reset link?")
        assertEquals(0, asked("POST /api/users/lan_anh/reset-link"))
        press("Make the link")

        screen.await("${server.origin}/reset/#t")
    }

    // Requirement: RPT-6, RPT-8
    @Test
    fun a_report_shows_the_copied_words_and_the_message_is_removed_only_after_asking() {
        server.route("DELETE /api/owner/reports/r1/message", 204)
        open(start = "reports")
        screen.await("the rude words [2 pictures]")

        press("Remove message")
        screen.await("Remove this message for everyone?")
        assertEquals(0, asked("DELETE /api/owner/reports/r1/message"))
        screen.onAllNodes(hasText("Remove message") and hasClickAction())[1].performSemanticsAction(SemanticsActions.OnClick)

        sent("DELETE /api/owner/reports/r1/message")
    }

    // Requirement: OWN-3
    @Test
    fun only_a_group_nobody_is_in_can_be_deleted_and_after_a_second_tap() {
        server.route("DELETE /api/owner/groups/g9", 204)
        open(start = "storage")
        screen.await("Delete group")

        press("Delete group")
        assertEquals(0, asked("DELETE /api/owner/groups/g9"))
        press("Delete for good")

        sent("DELETE /api/owner/groups/g9")
    }

    // Requirement: OWN-4
    @Test
    fun old_files_are_deleted_only_after_a_preview_and_the_word() {
        server.route("$TRIM/preview", 200, """{$COUNTS,"conversations":1,"before":"2026-12-02T00:00:00Z"}""")
        server.route(TRIM, 200, """{$COUNTS,"conversations":1,"before":"2026-12-02T00:00:00Z"}""")
        open(start = "storage")
        screen.await("Clear out pictures and files")
        press("Clear out pictures and files")

        open("Sent up to and including")
        press("Preview")
        screen.await("Delete for good")
        screen.onNode(hasText("Delete for good") and hasClickAction()).assertIsNotEnabled()
        screen.onAllNodes(hasSetTextAction())[1].performScrollTo().performTextInput("Delete")
        press("Delete for good")

        assertEquals("Delete", JSONObject(sent(TRIM)).getString("confirm"))
    }
}

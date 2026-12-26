package io.github.quaint666.gom.core.screens

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.lifecycle.Lifecycle
import io.github.quaint666.gom.core.DoorLink
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/** What `GET /api/client` answers, with the terms' words of [version]. */
private fun facts(version: String = "v1"): String {
    val words = """{"gateTitle":"Before you go on","gateLead":"Please accept the terms.","agree":"I accept the terms",
        "transfer":"My data may leave Vietnam","read":"Read the terms","accept":"Agree and continue","deleteInstead":"How to delete your account"}"""
    return """{"release":"4.0.0","minApp":"0.0.0","limits":{"gomIdMin":3,"gomIdMax":30,"passwordMin":15,"passwordMinTwoStep":10,
        "passwordMax":128,"nameChars":60,"noteChars":200},"terms":{"version":"$version","en":$words,"vi":$words}}"""
}

private fun me(standing: String = "member", termsNeeded: Boolean = false) =
    """{"id":"u1","gomId":"minh_tam","displayName":"Minh Tâm","language":"en","standing":"$standing","termsNeeded":$termsNeeded}"""

class DoorsTest {
    @get:Rule val screen = createAndroidComposeRule<ComponentActivity>()
    private val phone = Phone()
    private val server get() = phone.server
    private var link by mutableStateOf<DoorLink?>(null)

    @Before
    fun serve() {
        phone.kept.language = "en"
        server.route("GET /api/client", 200, facts())
    }

    @After
    fun stop() = phone.close()

    private fun open(opened: DoorLink? = null) {
        link = opened
        val gom = phone.gom()
        screen.setContent { GomScreens(gom, browse = {}, update = {}, link = link, linkDone = { link = null }) }
    }

    private fun answer(request: String, status: Int, body: String = "", vararg headers: Pair<String, String>) {
        server.forget(request)
        server.route(request, status, body, *headers)
    }

    private fun signedIn(standing: String = "member", termsNeeded: Boolean = false) {
        phone.cookies.put("__Host-gom", "s1")
        answer("GET /api/me", 200, me(standing, termsNeeded))
    }

    private fun write(label: String, words: String) = screen.field(label).performScrollTo().performTextInput(words)

    private fun fillAccount() {
        write("Display name", "Minh Tâm")
        write("Gom ID", "minh_tam")
        write("Password", "a long secret password")
    }

    private fun tick() {
        screen.tap("I accept the terms")
        screen.tap("My data may leave Vietnam")
    }

    private fun sent(request: String, index: Int = 0) = JSONObject(server.sent(request)[index])

    private fun invite() = answer("GET /api/join", 200, """{"invitedBy":"Lan"}""")

    // Requirement: INV-13, INV-14, ACC-38
    @Test
    fun an_invite_says_who_invited_and_its_secret_is_in_no_address() {
        invite()

        open(DoorLink.Join("secret-token"))
        screen.await("Lan invites you to Gom.")

        val (address, header) = server.addresses("GET /api/join", "Gom-Link").single()
        assertEquals("secret-token", header)
        assertFalse(address.contains("secret-token"))
    }

    // Requirement: INV-12
    @Test
    fun a_dead_invite_says_so_with_a_way_to_sign_in() {
        answer("GET /api/join", 404, """{"error":"invalid_link"}""")

        open(DoorLink.Join("gone"))
        screen.await("This invite no longer works")
        screen.tap("Sign in")

        screen.await("Gom ID")
    }

    // Requirement: TRM-1
    @Test
    fun without_both_ticks_nothing_is_sent() {
        invite()
        open(DoorLink.Join("t"))
        screen.await("Lan invites you to Gom.")
        fillAccount()
        screen.tap("I accept the terms")

        screen.tap("Create account")

        screen.await("Tick both boxes to continue.")
        assertEquals(0, server.sent("POST /api/join").size)
    }

    // Requirement: TRM-5, INV-11
    @Test
    fun joining_names_the_terms_shown_and_leads_to_the_welcome_screen() {
        invite()
        answer("POST /api/join", 200, """{"id":"u1","group":"g1"}""", session)
        answer("GET /api/me", 200, me())
        answer("GET /api/conversations", 200, """[{"id":"g1","kind":"group","title":"Family"}]""")
        open(DoorLink.Join("t"))
        screen.await("Lan invites you to Gom.")
        fillAccount()
        tick()

        screen.tap("Create account")

        screen.await("Welcome to Gom, Minh Tâm")
        screen.await("You're in Family")
        screen.words("Invite only").assertIsDisplayed()
        assertEquals("v1", sent("POST /api/join").getString("termsVersion"))
        assertEquals("minh_tam", sent("POST /api/join").getString("gomId"))
        screen.tap("Open Family")
        screen.awaitSignedIn()
    }

    // Requirement: TRM-5, UX-13
    @Test
    fun terms_changed_meanwhile_are_read_again_and_accepted_as_the_new_ones() {
        invite()
        answer("POST /api/join", 409, """{"error":"update_required"}""")
        open(DoorLink.Join("t"))
        screen.await("Lan invites you to Gom.")
        fillAccount()
        tick()
        answer("GET /api/client", 200, facts("v2"))

        screen.tap("Create account")
        screen.await("The terms have changed. Please read them again.")

        screen.onNode(isToggleable() and hasText("I accept the terms")).assertIsOff()
        assertEquals("minh_tam", screen.field("Gom ID").holds())
        tick()
        screen.tap("Create account")
        screen.waitUntil(10_000) { server.sent("POST /api/join").size == 2 }
        assertEquals("v2", sent("POST /api/join", 1).getString("termsVersion"))
    }

    // Requirement: UX-13, UX-17
    @Test
    fun a_taken_id_is_said_and_the_form_is_kept() {
        invite()
        answer("POST /api/join", 409, """{"error":"id_taken"}""")
        open(DoorLink.Join("t"))
        screen.await("Lan invites you to Gom.")
        fillAccount()
        tick()

        screen.tap("Create account")

        screen.await("This Gom ID is taken. Please choose another.")
        assertEquals("Minh Tâm", screen.field("Display name").holds())
    }

    // Requirement: ACC-18
    @Test
    fun asking_to_join_is_offered_when_open_and_leads_to_waiting() {
        answer("GET /api/sign-up", 200, """{"open":true}""")
        answer("POST /api/sign-up", 200, """{"id":"u1","standing":"pending"}""", session)
        answer("GET /api/me", 200, me("pending"))
        open()
        screen.await("Ask to join")
        screen.tap("Ask to join")
        screen.await("Ask to join Gom")
        fillAccount()
        write("Who are you?", "Lan's son")
        tick()

        screen.tap("Send request")

        screen.await("Your request to join is sent")
        assertEquals("Lan's son", sent("POST /api/sign-up").getString("note"))
        assertEquals("v1", sent("POST /api/sign-up").getString("termsVersion"))
    }

    // Requirement: ACC-18, INV-11
    @Test
    fun waiting_checks_again_on_a_tap_and_welcomes_once_approved() {
        signedIn("pending")
        answer("GET /api/conversations", 200, "[]")
        open()
        screen.await("Your request to join is sent")

        screen.tap("Check again")
        screen.await("Still waiting for approval.")
        answer("GET /api/me", 200, me())
        screen.tap("Check again")

        screen.await("Welcome to Gom, Minh Tâm")
    }

    // Requirement: ACC-18
    @Test
    fun waiting_checks_again_on_coming_back_and_stands_in_place_of_a_link() {
        signedIn("pending")
        answer("GET /api/conversations", 200, "[]")
        open(DoorLink.Add("lan"))
        screen.await("Your request to join is sent")
        screen.words("Add @lan as a friend").assertDoesNotExist()
        answer("GET /api/me", 200, me())

        screen.activityRule.scenario.moveToState(Lifecycle.State.STARTED)
        screen.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)

        screen.await("Welcome to Gom, Minh Tâm")
    }

    // Requirement: ACC-18
    @Test
    fun a_refused_request_can_be_taken_back_after_asking() {
        signedIn("refused")
        answer("DELETE /api/sign-up", 204)
        open()
        screen.await("Your request to join was not approved.")

        screen.tap("Delete request")
        screen.words("Delete this request to join, and this account?").assertIsDisplayed()
        assertEquals(0, server.sent("DELETE /api/sign-up").size)
        screen.tap("Delete request")

        screen.await("Gom ID")
        assertEquals(1, server.sent("DELETE /api/sign-up").size)
    }

    // Requirement: TRM-2, TRM-5
    @Test
    fun new_terms_stand_before_everything_until_both_are_ticked() {
        signedIn(termsNeeded = true)
        answer("POST /api/me/terms", 204)
        open(DoorLink.Add("lan"))
        screen.await("Before you go on")
        screen.words("Add @lan as a friend").assertDoesNotExist()
        screen.onNode(hasText("Agree and continue") and hasClickAction()).assertIsNotEnabled()
        tick()
        answer("GET /api/me", 200, me())

        screen.tap("Agree and continue")

        screen.await("Add @lan as a friend")
        assertEquals("v1", sent("POST /api/me/terms").getString("version"))
    }

    // Requirement: TRM-2, ACC-39
    @Test
    fun at_the_terms_one_may_sign_out_or_read_how_to_delete_the_account() {
        signedIn(termsNeeded = true)
        answer("DELETE /api/session", 204)
        open()
        screen.await("Before you go on")

        screen.tap("How to delete your account")
        screen.onNodeWithContentDescription("Back").performClick()
        screen.await("Before you go on")
        screen.tap("Sign out")

        screen.await("Gom ID")
    }

    // Requirement: ACC-23, INV-14, ACC-38
    @Test
    fun a_reset_link_names_whose_password_and_saving_takes_them_in() {
        answer("GET /api/reset", 200, """{"gomId":"minh_tam","twoStep":false}""")
        answer("POST /api/reset", 200, """{"id":"u1"}""", session)
        answer("GET /api/me", 200, me())
        open(DoorLink.Reset("reset-secret"))
        screen.await("Choose a new password for @minh_tam. Devices signed in will be signed out.")
        write("New password", "another long password")

        screen.tap("Save password")

        screen.awaitSignedIn()
        assertEquals("another long password", sent("POST /api/reset").getString("password"))
        val (address, header) = server.addresses("POST /api/reset", "Gom-Link").single()
        assertEquals("reset-secret", header)
        assertFalse(address.contains("reset-secret"))
    }

    // Requirement: ACC-23, ACC-40
    @Test
    fun with_two_step_saving_takes_a_code_and_a_used_backup_code_shows_the_new_one() {
        answer("GET /api/reset", 200, """{"gomId":"minh_tam","twoStep":true}""")
        answer("POST /api/reset", 200, """{"id":"u1","backupCode":"ABCDEFGH"}""", session)
        answer("GET /api/me", 200, me())
        open(DoorLink.Reset("t"))
        screen.await("Save password")
        write("New password", "another long password")
        screen.tap("Save password")
        assertEquals(0, server.sent("POST /api/reset").size)
        screen.tap("Use a backup code")
        write("Backup code", "OLD1")

        screen.tap("Save password")

        screen.await("ABCD EFGH")
        assertEquals("OLD1", sent("POST /api/reset").getString("code"))
    }

    // Requirement: ACC-38
    @Test
    fun back_from_a_reset_link_opened_while_signed_in_returns_to_the_chats() {
        signedIn()
        answer("GET /api/conversations", 200, "[]")
        answer("GET /api/reset", 200, """{"gomId":"minh_tam","twoStep":false}""")
        open(DoorLink.Reset("t"))
        screen.await("Save password")

        screen.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }

        screen.await("Settings")
        screen.words("Save password").assertDoesNotExist()
    }

    // Requirement: INV-12
    @Test
    fun a_dead_reset_link_says_so() {
        answer("GET /api/reset", 404, """{"error":"invalid_link"}""")

        open(DoorLink.Reset("gone"))

        screen.await("This link no longer works")
    }

    // Requirement: ACC-17, ACC-38
    @Test
    fun a_friend_link_opened_signed_out_leads_to_sign_in_and_then_to_it() {
        answer("POST /api/session", 200, """{"id":"u1"}""", session)
        answer("GET /api/me", 200, me())
        answer("POST /api/friends/requests", 200, """{"status":"pending"}""")
        open(DoorLink.Add("lan"))
        screen.await("Gom ID")
        write("Gom ID", "minh_tam")
        write("Password", "a long secret password")

        screen.tap("Sign in")
        screen.await("Add @lan as a friend")

        // A link never changes anything by itself.
        assertEquals(0, server.sent("POST /api/friends/requests").size)
        screen.tap("Send friend request")
        screen.await("Request sent to @lan.")
        assertEquals("lan", sent("POST /api/friends/requests").getString("gomId"))
        screen.tap("Return to Gom")
        screen.awaitSignedIn()
    }

    // Requirement: UX-17
    @Test
    fun with_no_answer_about_the_terms_the_invite_says_so_and_asks_again() {
        invite()
        answer("GET /api/client", 503)
        open(DoorLink.Join("t"))
        screen.await("No connection. Check your network and try again.")
        answer("GET /api/client", 200, facts())

        screen.tap("Try again")

        screen.await("Lan invites you to Gom.")
    }
}

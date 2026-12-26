package io.github.quaint666.gom.core.screens

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Before
import org.junit.Rule
import org.junit.Test

private const val KEY = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"
private const val URI = "otpauth://totp/Gom:minh_tam?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"

private const val SESSIONS = """[{"id":"s1","deviceLabel":"This phone","createdAt":"2026-12-01T08:00:00Z","lastSeenAt":"2026-12-02T08:00:00Z","current":true},
    {"id":"s2","deviceLabel":"Old laptop","createdAt":"2026-11-01T08:00:00Z","lastSeenAt":"2026-11-02T08:00:00Z","current":false}]"""

/** Account and security in Settings, against a server on the phone. */
class AccountSettingsTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server
    private val app = SettingsHarness(phone)
    private val restarts by lazy { StateRestorationTester(screen) }

    @Before
    fun ready() = app.prepare()

    @After
    fun stop() = phone.close()

    private fun open(me: String = profile()) {
        server.route("GET /api/client", 200, facts())
        server.route("GET /api/me", 200, me)
        server.route("GET /api/blocks", 200, "[]")
        server.route("GET /api/sessions", 200, SESSIONS)
        restarts.setContent { app.Settings() }
        screen.await("Password · 2 signed-in devices")
        screen.press("Account and security")
        screen.await("Old laptop")
    }

    private fun sent(request: String): JSONObject {
        screen.waitUntil(10_000) { server.sent(request).isNotEmpty() }
        return JSONObject(server.sent(request).single().ifEmpty { "{}" })
    }

    private fun type(label: String, words: String) = screen.field(label).performScrollTo().performTextInput(words)

    private fun typeLast(label: String, words: String) {
        val nodes = screen.onAllNodes(hasText(label) and hasSetTextAction())
        nodes[nodes.fetchSemanticsNodes().size - 1].performScrollTo().performTextInput(words)
    }

    /** The act's button, where its words are also the control that led to it. */
    private fun pressLast(words: String) {
        val nodes = screen.onAllNodes(hasText(words) and hasClickAction())
        nodes[nodes.fetchSemanticsNodes().size - 1].performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
    }

    // Requirement: ACC-21
    @Test
    fun the_password_is_changed_with_the_current_one_and_the_fields_clear() {
        server.route("PUT /api/me/password", 204)
        open()

        type("Current password", "the old long password")
        type("New password", "a new and long password")
        screen.press("Change password")

        val body = sent("PUT /api/me/password")
        assertEquals("the old long password", body.getString("current"))
        assertEquals("a new and long password", body.getString("password"))
        screen.await("Password changed. Your other devices were signed out.")
        assertEquals("", screen.field("Current password").drawn())
    }

    // Requirement: ACC-21, UX-13
    @Test
    fun a_wrong_password_is_said_and_changes_nothing() {
        server.route("PUT /api/me/password", 401, """{"error":"wrong_password"}""")
        open()

        type("Current password", "not it")
        type("New password", "a new and long password")
        screen.press("Change password")

        screen.await("Your current password is wrong.")
        screen.words("Password changed. Your other devices were signed out.").assertDoesNotExist()
    }

    // Requirement: E2E-18
    @Test
    fun a_recovery_key_is_not_sent_as_the_new_password_and_the_page_says_so() {
        open()

        type("Current password", "the old long password")
        type("New password", List(16) { "AB12" }.joinToString("-"))
        screen.press("Change password")

        screen.await("That is the recovery key, not your password. Type your password.")
        assertFalse(server.arrived.any { it.first == "PUT /api/me/password" })
    }

    // Requirement: ACC-8, SET-8
    @Test
    fun another_device_is_signed_out_with_the_password() {
        server.route("DELETE /api/sessions/s2", 204)
        open()

        screen.press("Sign out this device")
        type("Password", "the old long password")
        pressLast("Sign out this device")

        assertEquals("the old long password", sent("DELETE /api/sessions/s2").getString("password"))
    }

    // Requirement: ACC-30
    @Test
    fun every_other_device_is_signed_out_at_once_and_a_new_password_offered() {
        server.route("POST /api/sessions/end-others", 200, """{"ended":1}""")
        open()

        screen.press("Sign out all other devices")
        type("Password", "the old long password")
        screen.press("Sign out all other devices")

        assertEquals("the old long password", sent("POST /api/sessions/end-others").getString("password"))
        screen.await("Signed out of 1 other device. If someone else may know your password, change it now.")
    }

    // Requirement: ACC-42, ACC-11
    @Test
    fun turning_two_step_on_offers_the_authenticator_app_and_the_key_and_keeps_them_over_a_restart() {
        server.route("GET /api/me/two-step/new", 200, """{"key":"$KEY","uri":"$URI","qr":""}""")
        server.route("PUT /api/me/two-step", 200, """{"backupCode":"ABCDEFGHJKMNPQRSTVWXYZ0"}""")
        open()
        screen.press("Turn on two-step sign-in")
        screen.await("Open the authenticator app")

        screen.press("Open the authenticator app")
        restarts.emulateSavedInstanceStateRestore()
        screen.await("Open the authenticator app")

        assertEquals(listOf(URI), app.opened)
        screen.words("JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP").assertExists()
        type("Verification code", "123456")
        type("Password", "the old long password")
        screen.press("Turn on")

        val body = sent("PUT /api/me/two-step")
        assertEquals(KEY, body.getString("key"))
        assertEquals("123456", body.getString("code"))
        screen.await("ABCD EFGH JKMN PQRS TVWX YZ0")
    }

    // Requirement: ACC-11
    @Test
    fun turning_two_step_off_takes_the_password_and_a_code() {
        server.route("POST /api/me/two-step/off", 204)
        open(profile { put("twoStep", true) })

        // Two fields are called so: the password form's code comes first, two-step's after it.
        typeLast("Verification code", "123456")
        type("Password", "the old long password")
        screen.press("Turn off two-step sign-in")

        assertEquals("123456", sent("POST /api/me/two-step/off").getString("code"))
        screen.await("Two-step sign-in is off.")
    }

    // Requirement: ACC-13, UX-10
    @Test
    fun deleting_the_account_asks_first_and_works_only_with_the_gom_id_and_password() {
        server.route("DELETE /api/me", 204)
        open()
        screen.press("Delete account…")
        val act = screen.onNode(hasText("Delete my account for good") and hasClickAction())
        act.assertIsNotEnabled()

        type("Gom ID", "@Minh_Tam")
        type("Password", "the old long password")
        act.assertIsEnabled()
        screen.press("Delete my account for good")

        assertEquals("@Minh_Tam", sent("DELETE /api/me").getString("gomId"))
        screen.waitUntil(10_000) { app.signedOut }
    }

    // Requirement: ACC-13
    @Test
    fun the_owner_is_not_offered_to_delete_the_account() {
        open(profile { put("isOwner", true) })

        screen.words("Delete account…").assertDoesNotExist()
    }
}

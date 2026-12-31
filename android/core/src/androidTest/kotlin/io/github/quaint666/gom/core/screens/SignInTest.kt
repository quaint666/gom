package io.github.quaint666.gom.core.screens

import android.view.View
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.dp
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/** The height of a 1080x2340 phone, less its bars. */
private val SHORT_PHONE = 760.dp
private val KEYBOARD = 320.dp

class SignInTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server

    @Before
    fun serve() {
        phone.kept.language = "en"
        server.route("GET /api/client", 503)
        server.route("GET /api/me", 200, ME)
    }

    @After
    fun stop() = phone.close()

    private fun open() {
        val gom = phone.gom()
        screen.setContent { GomScreens(gom, browse = {}, update = {}) }
    }

    /** How often the phone was told to offer saving what was typed. */
    private var offered = 0

    private fun openCounting() {
        val gom = phone.gom()
        screen.setContent {
            CompositionLocalProvider(LocalSaveOffer provides { offered++ }) { GomScreens(gom, browse = {}, update = {}) }
        }
    }

    private fun type(id: String = "minh_tam", password: String = "a long secret password") {
        screen.field("Gom ID").performTextInput(id)
        screen.field("Password").performTextInput(password)
    }

    private fun answers(status: Int, body: String, vararg headers: Pair<String, String>) = server.route("POST /api/session", status, body, *headers)

    private fun signsIn(backupCode: String? = null) =
        answers(200, """{"id":"u1","backupCode":${backupCode?.let { "\"$it\"" } ?: "null"}}""", session)

    private fun body(index: Int) = JSONObject(server.sent("POST /api/session")[index])

    // Requirement: ACC-1
    @Test
    fun a_person_signs_in_with_a_gom_id_and_a_password_and_signs_out() {
        signsIn()
        server.route("DELETE /api/session", 204)
        open()
        type()

        screen.tap("Sign in")
        screen.awaitSignedIn()

        assertEquals("minh_tam", body(0).getString("gomId"))
        assertEquals("a long secret password", body(0).getString("password"))
        screen.tap("Sign out")
        screen.await("Gom ID")
        assertEquals(1, server.sent("DELETE /api/session").size)
        screen.words("@minh_tam").assertDoesNotExist()
        assertEquals("", screen.field("Gom ID").holds())
    }

    // Requirement: ACC-22
    @Test
    fun an_accepted_password_is_offered_for_saving() {
        signsIn()
        openCounting()
        type()

        screen.tap("Sign in")
        screen.awaitSignedIn()

        assertEquals(1, offered)
    }

    // Requirement: ACC-22
    @Test
    fun a_refused_password_is_not_offered_for_saving() {
        answers(401, """{"error":"invalid_credentials"}""")
        openCounting()
        type()

        screen.tap("Sign in")
        screen.await("Wrong Gom ID or password. Please try again.")

        assertEquals(0, offered)
    }

    // Requirement: ACC-22
    @Test
    fun a_password_that_two_step_asks_a_code_after_is_offered_once_before_the_code() {
        answers(401, """{"error":"code_required"}""")
        openCounting()
        type()

        screen.tap("Sign in")
        screen.await("Two-step sign-in")

        assertEquals(1, offered)
    }

    // Requirement: ACC-7, UX-13, UX-17
    @Test
    fun a_refusal_is_said_in_words_and_keeps_what_was_typed() {
        answers(401, """{"error":"invalid_credentials"}""")
        open()
        type()

        screen.tap("Sign in")
        screen.await("Wrong Gom ID or password. Please try again.")

        assertEquals("minh_tam", screen.field("Gom ID").holds())
        screen.tap("Sign in")
        screen.waitUntil(10_000) { server.sent("POST /api/session").size == 2 }
    }

    // Requirement: ACC-6
    @Test
    fun the_wait_after_wrong_tries_is_said() {
        answers(429, """{"error":"too_many_attempts"}""", "Retry-After" to "3600")
        open()
        type()

        screen.tap("Sign in")

        screen.await("Too many attempts. Please wait 60 minutes and try again.")
    }

    // Requirement: UX-17
    @Test
    fun no_connection_is_said_in_words() {
        open()
        type()
        server.close()

        screen.tap("Sign in")

        screen.await("No connection. Check your network and try again.")
    }

    // Requirement: UX-2, UX-1
    @Test
    fun a_second_tap_does_nothing() {
        signsIn()
        open()
        type()

        // Twice in the same instant, before the screen is drawn again.
        screen.onNode(hasText("Sign in") and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick) { tap -> assertEquals(2, listOf(tap(), tap()).size) }
        screen.awaitSignedIn()

        assertEquals(1, server.sent("POST /api/session").size)
    }

    // Requirement: ACC-11
    @Test
    fun two_step_asks_for_the_code_and_sends_the_password_again_with_it() {
        answers(401, """{"error":"code_required"}""")
        signsIn()
        open()
        type()
        screen.tap("Sign in")
        screen.await("Two-step sign-in")

        val field = screen.field("Verification code")
        field.assertIsFocused().assert(SemanticsMatcher.expectValue(SemanticsProperties.ContentType, ContentType.SmsOtpCode))
        assertEquals("", field.holds())
        field.performTextInput("123456")
        screen.tap("Continue")
        screen.awaitSignedIn()

        assertEquals("123456", body(1).getString("code"))
        assertEquals("a long secret password", body(1).getString("password"))
    }

    // Requirement: ACC-11, ACC-29
    @Test
    fun a_wrong_code_empties_the_field_and_the_backup_code_goes_where_the_code_goes() {
        answers(401, """{"error":"code_required"}""")
        answers(401, """{"error":"invalid_code"}""")
        signsIn()
        open()
        type()
        screen.tap("Sign in")
        screen.await("Two-step sign-in")
        screen.field("Verification code").performTextInput("000000")

        screen.tap("Continue")
        screen.await("That code is wrong or was already used. Enter the one your authenticator app shows now.")

        screen.field("Verification code").assertIsFocused()
        assertEquals("", screen.field("Verification code").holds())
        screen.tap("Use a backup code")
        // The line over the field asks for what the field takes.
        screen.words("Enter your backup code.").assertIsDisplayed()
        screen.words("Enter the 6-digit code your authenticator app shows now.").assertDoesNotExist()
        screen.field("Backup code").performTextInput("ABCD1234")
        screen.tap("Continue")
        screen.awaitSignedIn()
        assertEquals("ABCD1234", body(2).getString("code"))
    }

    // Requirement: ACC-11
    @Test
    fun going_back_from_the_code_forgets_the_password_and_the_code() {
        answers(401, """{"error":"code_required"}""")
        open()
        type()
        screen.tap("Sign in")
        screen.await("Two-step sign-in")

        screen.tap("Back")

        assertEquals("minh_tam", screen.field("Gom ID").holds())
        assertEquals("", screen.field("Password").holds())
    }

    // Requirement: ACC-37
    @Test
    fun the_code_step_and_what_was_typed_survive_the_app_being_redrawn() {
        answers(401, """{"error":"code_required"}""")
        signsIn()
        val restarts = StateRestorationTester(screen)
        val gom = phone.gom()
        restarts.setContent { GomScreens(gom, browse = {}, update = {}) }
        type()
        screen.tap("Sign in")
        screen.await("Two-step sign-in")
        screen.field("Verification code").performTextInput("12")

        restarts.emulateSavedInstanceStateRestore()

        screen.await("Two-step sign-in")
        assertEquals("12", screen.field("Verification code").holds())
        screen.field("Verification code").performTextInput("3456")
        screen.tap("Continue")
        screen.awaitSignedIn()
        assertEquals("a long secret password", body(1).getString("password"))
    }

    // Requirement: ACC-22, UX-19
    @Test
    fun the_password_manager_is_told_which_field_is_which_and_the_password_can_be_shown() {
        open()
        type(password = "secret")

        screen.field("Gom ID").assert(SemanticsMatcher.expectValue(SemanticsProperties.ContentType, ContentType.Username))
        screen.field("Password").assert(SemanticsMatcher.expectValue(SemanticsProperties.ContentType, ContentType.Password))
        assertEquals("••••••", screen.field("Password").drawn())
        screen.onNodeWithContentDescription("Show password").assertIsOff().performClick().assertIsOn()
        assertEquals("secret", screen.field("Password").drawn())
        screen.onNodeWithContentDescription("Show password").performClick()
        assertEquals("••••••", screen.field("Password").drawn())
    }

    // Requirement: ACC-9
    @Test
    fun forgot_says_that_a_reset_link_comes_from_the_owner() {
        open()

        screen.tap("Forgot your password?")

        screen.words("Ask the owner of your Gom to send you a link to reset it.").assertIsDisplayed()
    }

    // Requirement: ACC-24, ACC-14
    @Test
    fun the_other_language_is_offered_and_shows_everything_in_it_at_once() {
        open()
        type()

        screen.tap("Tiếng Việt")

        screen.field("Mật khẩu").assertIsDisplayed()
        assertEquals("minh_tam", screen.field("Gom ID").holds())
        assertEquals("vi", phone.kept.language)
    }

    // Requirement: ACC-39
    @Test
    fun back_from_a_public_page_returns_with_what_was_typed() {
        open()
        type()

        screen.tap("Privacy policy")
        screen.field("Gom ID").assertDoesNotExist()
        screen.onNodeWithContentDescription("Back").performClick()

        assertEquals("minh_tam", screen.field("Gom ID").holds())
    }

    // Requirement: ACC-40, ACC-29
    @Test
    fun a_new_backup_code_stays_until_said_saved_also_over_a_restart() {
        signsIn(backupCode = "ABCDEFGHJKMNPQRSTVWXYZ0")
        val restarts = StateRestorationTester(screen)
        val gom = phone.gom()
        restarts.setContent { GomScreens(gom, browse = {}, update = {}) }
        type()
        screen.tap("Sign in")

        screen.await("ABCD EFGH JKMN PQRS TVWX YZ0")
        restarts.emulateSavedInstanceStateRestore()
        screen.await("ABCD EFGH JKMN PQRS TVWX YZ0")
        screen.tap("Done")

        screen.awaitSignedIn()
        screen.words("ABCD EFGH JKMN PQRS TVWX YZ0").assertDoesNotExist()
    }

    // Requirement: ACC-40
    @Test
    fun a_code_said_saved_while_gom_is_still_being_asked_does_not_come_back() {
        phone.cookies.put("__Host-gom", "s1")
        phone.copies.belongTo("u1")
        phone.copies.keepMe(ME)
        phone.keepCode("u1", "ABCDEFGHJKMNPQRSTVWXYZ0")
        // The first read is for what the phone kept; the second goes with the server's answer, and is slow to arrive.
        val reads = AtomicInteger()
        val answering = CountDownLatch(1)
        phone.codeRead = {
            if (reads.incrementAndGet() == 2) {
                answering.countDown()
                Thread.sleep(2_000)
            }
        }
        open()
        screen.await("ABCD EFGH JKMN PQRS TVWX YZ0")
        assertTrue(answering.await(10, TimeUnit.SECONDS))

        screen.tap("Done")

        screen.awaitSignedIn()
        screen.words("ABCD EFGH JKMN PQRS TVWX YZ0").assertDoesNotExist()
    }

    // Requirement: ACC-36
    @Test
    fun a_session_ended_elsewhere_leads_to_sign_in_with_nothing_of_the_person() {
        phone.cookies.put("__Host-gom", "s1")
        server.forget("GET /api/me")
        server.route("GET /api/me", 401, """{"error":"unauthorized"}""")

        open()

        screen.await("Gom ID")
        screen.words("@minh_tam").assertDoesNotExist()
        screen.words("Minh Tâm").assertDoesNotExist()
    }

    // Requirement: UX-17, PLT-17
    @Test
    fun signed_in_with_no_answer_it_says_so_and_tries_again() {
        phone.cookies.put("__Host-gom", "s1")
        server.forget("GET /api/me")
        server.route("GET /api/me", 502)
        open()
        screen.await("Gom is taking a short rest")
        server.forget("GET /api/me")
        server.route("GET /api/me", 200, ME)

        // It asks again by itself after a second.
        screen.awaitSignedIn()
    }

    // Requirement: PLT-38
    @Test
    fun a_refused_app_shows_the_update_screen_at_sign_in() {
        answers(409, """{"error":"app_update_required"}""")
        open()
        type()

        screen.tap("Sign in")

        screen.await("Update Gom")
        screen.field("Gom ID").assertDoesNotExist()
    }

    /**
     * Tells the screen a keyboard is up, as Android would. The real one is not waited for: an emulator brings it up late or not
     * at all, and its height differs from one to the next.
     */
    private fun raiseKeyboard(view: View) = screen.runOnIdle {
        val height = (KEYBOARD.value * view.resources.displayMetrics.density).toInt()
        val insets = WindowInsetsCompat.Builder(checkNotNull(ViewCompat.getRootWindowInsets(view)))
            .setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, height))
            .setVisible(WindowInsetsCompat.Type.ime(), true).build()
        ViewCompat.dispatchApplyWindowInsets(view, insets)
    }

    // Requirement: UX-48
    @Test
    fun the_button_that_signs_in_stays_in_view_while_the_keyboard_is_up() {
        // A shorter phone than the test's, with a refusal on screen, which takes room too: what hid the button on a real one.
        answers(401, """{"error":"invalid_credentials"}""")
        val gom = phone.gom()
        lateinit var view: View
        screen.setContent {
            view = LocalView.current
            Box(Modifier.height(SHORT_PHONE)) { GomScreens(gom, browse = {}, update = {}) }
        }
        type()
        screen.onNode(hasText("Sign in") and hasClickAction()).performScrollTo().performClick()
        screen.await("Wrong Gom ID or password. Please try again.")

        raiseKeyboard(view)
        screen.waitForIdle()

        // All of it: a sliver left at the edge still counts as displayed.
        val button = screen.onNode(hasText("Sign in") and hasClickAction()).fetchSemanticsNode()
        assertEquals(button.size.height.toFloat(), button.boundsInRoot.height, 1f)
    }
}

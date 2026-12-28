package io.github.quaint666.gom.core.screens

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test

private const val PAGES = """{"locale":"en-GB",
    "privacy":{"title":"Privacy of this Gom","updated":"Last updated {date}","date":"2026-12-26","intro":"Run by someone.",
        "sections":[{"heading":"What is kept","items":["Your account."]},{"heading":"Who sees it","items":["The people in the chat."]}],
        "contact":{"heading":"Contact","lead":"Write to us.","body":"Message","reply":"How to reach you","replyHint":"An email",
            "send":"Send","sent":"Sent. Thank you."}},
    "removal":{"title":"Deleting your account","intro":"You can delete it.","sections":[{"title":"How","points":["In Settings."]}],
        "policy":"Read the privacy policy"}}"""

/** The public pages as the app draws them, from the sign-in screen (PLT-56). */
class PublicPageTest {
    @get:Rule val screen = createAndroidComposeRule<ComponentActivity>()
    private val phone = Phone()
    private val server get() = phone.server

    @Before
    fun serve() {
        phone.kept.language = "en"
        server.route("GET /api/client", 200, """{"release":"4.0.0","limits":{"contactChars":2000,"contactReplyChars":200}}""")
    }

    @After
    fun stop() = phone.close()

    private fun openPolicy() {
        val gom = phone.gom()
        screen.setContent { GomScreens(gom, browse = {}, update = {}, link = null, linkDone = {}) }
        screen.await("Privacy policy")
        screen.tap("Privacy policy")
    }

    // Requirement: PLT-56, ACC-39
    @Test
    fun the_policy_is_drawn_by_the_app_and_its_parts_open_on_a_press() {
        server.route("GET /api/pages/en", 200, PAGES)
        openPolicy()

        screen.await("Privacy of this Gom")
        screen.await("Last updated 26 December 2026")
        screen.await("Your account.")
        screen.onNode(hasText("The people in the chat.")).assertDoesNotExist()
        screen.tap("Who sees it")
        screen.await("The people in the chat.")

        screen.onAllNodes(hasText("Back") and hasClickAction())[0].performScrollTo().performClick()
        screen.await("Gom ID")
    }

    // Requirement: UX-21
    @Test
    fun a_page_read_before_is_there_as_it_opens_even_with_no_answer() {
        server.route("GET /api/pages/en", 200, PAGES)
        openPolicy()
        screen.await("Privacy of this Gom")
        screen.onAllNodes(hasText("Back") and hasClickAction())[0].performScrollTo().performClick()
        screen.await("Gom ID")
        server.forget("GET /api/pages/en")
        server.route("GET /api/pages/en", 500)

        screen.tap("Privacy policy")

        screen.await("Privacy of this Gom")
        screen.onNode(hasText("Try again")).assertDoesNotExist()
    }

    // Requirement: PLT-56
    @Test
    fun the_form_sends_the_message_and_says_so() {
        server.route("GET /api/pages/en", 200, PAGES)
        server.route("POST /api/contact", 204)
        openPolicy()
        screen.await("Write to us.")
        screen.onNode(hasText("Send") and hasClickAction()).assertIsNotEnabled()

        screen.field("Message").performScrollTo().performTextInput("I cannot sign in")
        screen.field("How to reach you").performScrollTo().performTextInput("My Gom ID is lan")
        screen.tap("Send")

        screen.await("Sent. Thank you.")
        val sent = JSONObject(server.sent("POST /api/contact").single())
        assertEquals(listOf("I cannot sign in", "My Gom ID is lan", ""), listOf("body", "replyTo", "website").map(sent::getString))
    }

    // Requirement: PLT-56
    @Test
    fun with_no_answer_the_page_says_so_and_offers_to_try_again() {
        server.route("GET /api/pages/en", 500)
        openPolicy()
        screen.await("Try again")

        server.forget("GET /api/pages/en")
        server.route("GET /api/pages/en", 200, PAGES)
        screen.tap("Try again")

        screen.await("Privacy of this Gom")
    }
}

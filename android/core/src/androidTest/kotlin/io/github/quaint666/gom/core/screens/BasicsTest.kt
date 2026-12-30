package io.github.quaint666.gom.core.screens

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performSemanticsAction
import io.github.quaint666.gom.shared.Colours
import io.github.quaint666.gom.shared.Lists
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test

private const val HOA = """{"id":"u7","gomId":"hoa_le","displayName":"Hoa","avatar":"a1"}"""
private const val CARD = """{"id":"u7","displayName":"Hoa","gomId":"hoa_le","avatar":"a1","cover":null,"friend":"friends",""" +
    """"blocked":false,"deleted":false,"commonGroups":[]}"""

/** The smaller things of the first screens: Gom out of reach, the welcome's ways on, a picture looked at, a red act. */
class BasicsTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server

    @Before
    fun signedIn() {
        phone.kept.language = "en"
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 503)
        server.route("GET /api/conversations", 200, "[]")
    }

    @After
    fun stop() = phone.close()

    private fun open() {
        val gom = phone.gom()
        screen.setContent { GomScreens(gom, browse = {}, update = {}) }
    }

    // Requirement: PLT-17, PLT-5
    @Test
    fun with_no_answer_and_nothing_kept_it_says_so_and_tries_again_by_itself() {
        server.route("GET /api/me", 502)
        open()
        screen.await("Gom is taking a short rest")

        screen.waitUntil(20_000) { server.sent("GET /api/me").size >= 3 }
        server.forget("GET /api/me")
        server.route("GET /api/me", 200, ME)

        // The next wait is a long one: the button asks at once.
        screen.tap("Try again")

        screen.await("Chats")
    }

    // Requirement: INV-11
    @Test
    fun the_welcome_screen_leads_to_your_picture() {
        server.route("GET /api/me", 200, ME.replace("\"member\"", "\"pending\""))
        open()
        screen.await("Your request to join is sent")
        server.forget("GET /api/me")
        server.route("GET /api/me", 200, ME)
        screen.tap("Check again")
        screen.await("Welcome to Gom, Minh Tâm")

        screen.tap("Add a profile picture first")

        screen.waitUntil(10_000) { screen.onAllNodes(hasContentDescription("Choose a picture")).fetchSemanticsNodes().isNotEmpty() }
    }

    private fun friendsPage() {
        server.route("GET /api/me", 200, ME)
        server.route("GET /api/blocks", 200, "[]")
        server.route("GET /api/friends", 200, """{"friends":[$HOA],"incoming":[],"outgoing":[]}""")
        server.route("GET /api/people/u7", 200, CARD)
        open()
        click("Contacts")
        click("Hoa")
    }

    private fun click(words: String) {
        screen.await(words)
        screen.onAllNodes(hasText(words) and hasClickAction()).onLast().performSemanticsAction(SemanticsActions.OnClick)
    }

    // Requirement: MED-19
    @Test
    fun a_press_on_a_profile_picture_opens_the_large_one_in_the_viewer() {
        friendsPage()
        screen.waitUntil(10_000) { screen.onAllNodes(hasContentDescription("View profile picture")).fetchSemanticsNodes().isNotEmpty() }

        screen.onNodeWithContentDescription("View profile picture").performSemanticsAction(SemanticsActions.OnClick)

        screen.onNodeWithContentDescription("Picture viewer").assertExists()
        screen.waitUntil(10_000) { server.sent("GET /api/avatars/a1/large").isNotEmpty() }
        screen.onNodeWithContentDescription("Close").performSemanticsAction(SemanticsActions.OnClick)
        screen.onNodeWithContentDescription("Picture viewer").assertDoesNotExist()
    }

    // Requirement: MED-55
    @Test
    fun a_profile_picture_opened_large_shows_the_round_one_while_the_large_one_is_not_here() {
        val png = java.io.ByteArrayOutputStream().also {
            android.graphics.Bitmap.createBitmap(8, 8, android.graphics.Bitmap.Config.ARGB_8888).compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
        }.toByteArray()
        server.route("GET /api/me", 200, ME)
        server.routeBytes("GET /api/avatars/a1", png)
        friendsPage()
        screen.waitUntil(10_000) { screen.onAllNodes(hasContentDescription("View profile picture")).fetchSemanticsNodes().isNotEmpty() }
        screen.waitUntil(10_000) { server.sent("GET /api/avatars/a1").isNotEmpty() }
        screen.waitForIdle()

        screen.onNodeWithContentDescription("View profile picture").performSemanticsAction(SemanticsActions.OnClick)

        val inViewer = hasContentDescription("Hoa") and hasAnyAncestor(hasContentDescription("Picture viewer"))
        screen.waitUntil(10_000) { screen.onAllNodes(inViewer).fetchSemanticsNodes().isNotEmpty() }
    }

    // Requirement: UX-10
    @Test
    fun the_button_that_does_the_dangerous_act_is_solid_red() {
        friendsPage()
        click("Block")
        screen.await("Block Hoa?")

        val button = screen.onAllNodes(hasText("Block") and hasClickAction()).onLast().captureToImage().toPixelMap()

        // Beside its words, in the light look.
        assertEquals(Color(Colours.danger.colour(false, false, Lists.LIFT_DEFAULT)), button[button.width / 10, button.height / 2])
    }
}

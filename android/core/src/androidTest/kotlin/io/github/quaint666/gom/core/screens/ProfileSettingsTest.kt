package io.github.quaint666.gom.core.screens

import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import android.net.Uri
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.core.app.ActivityOptionsCompat
import androidx.core.net.toUri
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.util.UUID
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/** The profile in Settings, against a server on the phone; Android's picker is a stand-in that picks [picked]. */
class ProfileSettingsTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server
    private val app = SettingsHarness(phone)
    private val picked = File(InstrumentationRegistry.getInstrumentation().targetContext.cacheDir, "picked-${UUID.randomUUID()}.jpg")

    private val picker = object : ActivityResultRegistryOwner {
        override val activityResultRegistry = object : ActivityResultRegistry() {
            override fun <I, O> onLaunch(requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?) {
                val chosen: Uri = picked.toUri()
                dispatchResult(requestCode, chosen)
            }
        }
    }

    @Before
    fun ready() {
        picked.writeText("a picture")
        app.prepare()
    }

    @After
    fun stop() {
        phone.close()
        picked.delete()
    }

    private val restarts by lazy { StateRestorationTester(screen) }

    private fun open(me: String = profile()) {
        server.route("GET /api/client", 200, facts())
        server.route("GET /api/me", 200, me)
        server.route("GET /api/blocks", 200, "[]")
        restarts.setContent { CompositionLocalProvider(LocalActivityResultRegistryOwner provides picker) { app.Settings() } }
        screen.await("Read receipts: on")
        screen.press("@minh_tam")
        screen.await("Gom ID (cannot be changed)")
    }

    private fun sent(request: String): String {
        screen.waitUntil(10_000) { server.sent(request).isNotEmpty() }
        return server.sent(request).single()
    }

    // Requirement: SET-13
    @Test
    fun the_profile_shows_the_name_the_gom_id_and_the_friend_link() {
        open()

        screen.words("${server.origin}/add/minh_tam").assertExists()
        screen.onAllNodes(hasText("@minh_tam")).onFirst().assertExists()
        screen.onNode(hasContentDescription("Copy link") and hasClickAction()).performScrollTo().performSemanticsAction(SemanticsActions.OnClick)

        screen.await("Copied")
    }

    // Requirement: ACC-4
    @Test
    fun the_name_others_see_can_be_changed() {
        server.route("PATCH /api/me", 200, """{"displayName":"Tâm"}""")
        open()
        screen.press("The name everyone sees")

        screen.field("The name everyone sees").performTextClearance()
        screen.field("The name everyone sees").performTextInput("Tâm")
        screen.press("Save name")

        assertEquals("Tâm", JSONObject(sent("PATCH /api/me")).getString("displayName"))
        screen.await("Saved.")
    }

    // Requirement: ACC-19
    @Test
    fun about_can_be_written_and_taken_away() {
        server.route("PUT /api/me/about", 200, """{"about":null}""")
        open(profile { put("about", "Hello") })
        screen.press("About")

        screen.field("About").performTextClearance()
        screen.press("Save \"About\"")

        assertEquals("", JSONObject(sent("PUT /api/me/about")).getString("about"))
        screen.await("Nothing yet")
    }

    // Requirement: UX-43
    @Test
    fun an_editor_put_away_is_still_there_while_it_moves_out() {
        open(profile { put("about", "Hello") })
        screen.press("About")
        screen.waitForIdle()
        screen.mainClock.autoAdvance = false

        screen.press("About", scroll = false)
        screen.mainClock.advanceTimeBy(60)
        screen.field("About").assertExists()
        screen.mainClock.advanceTimeBy(400)

        screen.field("About").assertDoesNotExist()
    }

    // Requirement: UX-13
    @Test
    fun a_refused_name_is_said_and_what_was_typed_stays() {
        server.route("PATCH /api/me", 400, """{"error":"invalid_display_name"}""")
        open()
        screen.press("The name everyone sees")
        screen.field("The name everyone sees").performTextClearance()
        screen.field("The name everyone sees").performTextInput("Tâm")

        screen.press("Save name")

        screen.await("A display name can have at most 40 characters and no control characters.")
        assertEquals("Tâm", screen.field("The name everyone sees").holds())
    }

    // Requirement: SET-15
    @Test
    fun what_was_typed_and_not_saved_stays_over_a_restart() {
        open()
        screen.press("About")
        screen.field("About").performTextInput("half a sentence")

        restarts.emulateSavedInstanceStateRestore()

        screen.await("Gom ID (cannot be changed)")
        assertEquals("half a sentence", screen.field("About").holds())
    }

    // Requirement: SET-13
    @Test
    fun a_picture_picked_is_sent_and_can_be_removed() {
        server.route("PUT /api/me/avatar", 200, """{"avatar":"a1"}""")
        server.route("DELETE /api/me/avatar", 204)
        open()

        screen.onNode(hasContentDescription("Choose a picture") and hasClickAction()).performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
        assertEquals("a picture", sent("PUT /api/me/avatar"))
        screen.await("Picture saved.")
        screen.press("Change picture")
        screen.press("Remove picture", scroll = false)

        sent("DELETE /api/me/avatar")
        screen.waitUntil(10_000) { screen.onAllNodes(hasContentDescription("Choose a picture")).fetchSemanticsNodes().isNotEmpty() }
    }

    // Requirement: SET-13
    @Test
    fun a_cover_can_be_added_and_removed() {
        server.route("PUT /api/me/cover", 200, """{"cover":"c1"}""")
        server.route("DELETE /api/me/cover", 204)
        open()

        screen.press("Add cover photo")
        assertEquals("a picture", sent("PUT /api/me/cover"))
        screen.waitUntil(10_000) { screen.onAllNodes(hasContentDescription("Change cover photo")).fetchSemanticsNodes().isNotEmpty() }
        screen.press("Change cover photo")
        screen.press("Remove cover photo", scroll = false)

        sent("DELETE /api/me/cover")
        screen.waitUntil(10_000) { screen.onAllNodes(hasContentDescription("Add cover photo")).fetchSemanticsNodes().isNotEmpty() }
    }

    // Requirement: UX-42
    @Test
    fun the_pencil_on_a_picture_offers_to_choose_view_and_remove_it_and_nothing_is_loose_under_it() {
        open(profile { put("avatar", "a1") })
        screen.words("Remove picture").assertDoesNotExist()

        screen.press("Change picture")

        for (offered in listOf("Change picture", "View profile picture", "Remove picture")) {
            screen.waitUntil(10_000) { screen.onAllNodes(hasText(offered) and hasClickAction()).fetchSemanticsNodes().isNotEmpty() }
        }
    }
}

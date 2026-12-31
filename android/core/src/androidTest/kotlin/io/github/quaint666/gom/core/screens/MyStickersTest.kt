package io.github.quaint666.gom.core.screens

import android.net.Uri
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.Density
import androidx.core.app.ActivityOptionsCompat
import androidx.core.net.toUri
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test

private const val LIST = "GET /api/sticker-packs"
private const val CLIENT = """{"release":"4.0.0","limits":{"stickerPackChars":40,"stickerPacksPerPerson":10,"stickersPerPack":100,"stickerBytes":1048576}}"""

/** "My stickers" in Settings, against a server on the phone. */
class MyStickersTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server
    private val app = SettingsHarness(phone)
    private val picked = File(InstrumentationRegistry.getInstrumentation().targetContext.cacheDir, "picked-${UUID.randomUUID()}.png")
    private val sticker = "c-" + "a".repeat(32)

    private val picker = object : ActivityResultRegistryOwner {
        override val activityResultRegistry = object : ActivityResultRegistry() {
            override fun <I, O> onLaunch(requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?) {
                val chosen: List<Uri> = listOf(picked.toUri())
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

    private fun pack(id: String, name: String, mine: Boolean = true, saved: Boolean = false, hidden: Boolean = false) = JSONObject()
        .put("id", id).put("name", name).put("maker", "Lan").put("mine", mine).put("saved", saved).put("standard", hidden).put("hidden", hidden)
        .put("stickers", JSONArray(listOf(JSONObject().put("code", sticker))))

    private fun open(vararg packs: JSONObject) {
        server.route("GET /api/client", 200, CLIENT)
        server.route("GET /api/me", 200, profile())
        server.route(LIST, 200, JSONArray(packs.toList()).toString())
        screen.setContent { CompositionLocalProvider(LocalActivityResultRegistryOwner provides picker) { app.Settings("mystickers") } }
    }

    private fun sent(request: String): String {
        screen.waitUntil(10_000) { server.sent(request).isNotEmpty() }
        return server.sent(request).single()
    }

    // Requirement: MED-16
    @Test
    fun the_packs_made_saved_and_hidden_are_listed_and_the_last_two_can_be_let_go_or_shown_again() {
        server.route("DELETE /api/sticker-packs/p2/saved", 204)
        server.route("DELETE /api/sticker-packs/p3/hidden", 204)
        open(pack("p1", "Cats"), pack("p2", "Meals", mine = false, saved = true), pack("p3", "Home", mine = false, hidden = true))

        screen.await("Cats")
        screen.await("You can make 9 more.")
        // The list as it is after: a second tap is not heard until it has been read.
        server.onArrival("DELETE /api/sticker-packs/p2/saved") {
            server.forget(LIST)
            server.route(LIST, 200, JSONArray(listOf(pack("p1", "Cats"), pack("p3", "Home", mine = false, hidden = true))).toString())
        }
        screen.press("Unsave")
        sent("DELETE /api/sticker-packs/p2/saved")
        screen.waitUntil(10_000) { screen.onAllNodes(hasText("Meals")).fetchSemanticsNodes().isEmpty() }
        screen.press("Show again")

        sent("DELETE /api/sticker-packs/p3/hidden")
    }

    // Requirement: MED-16
    @Test
    fun a_new_pack_needs_its_name_first_and_then_takes_a_picture() {
        server.route("POST /api/sticker-packs", 200, """{"id":"p9","name":"Dogs","stickers":[]}""")
        server.route("POST /api/sticker-packs/p9/stickers", 200, JSONObject().put("code", sticker).toString())
        open()
        screen.await("No sticker packs yet")
        screen.press("Make a new pack")

        screen.press("Add pictures")
        screen.await("Give the pack a name first.")
        assertEquals(0, server.sent("POST /api/sticker-packs").size)
        screen.field("Pack name").performTextInput("Dogs")
        screen.press("Add pictures")

        screen.await("Stickers · 1/100")
        assertEquals("Dogs", JSONObject(sent("POST /api/sticker-packs")).getString("name"))
        assertEquals("a picture", sent("POST /api/sticker-packs/p9/stickers"))
    }

    // Requirement: MED-16
    @Test
    fun a_picture_turned_away_is_said_why() {
        server.route("POST /api/sticker-packs/p1/stickers", 400, """{"error":"pack_full"}""")
        open(pack("p1", "Cats"))
        screen.await("Cats")
        screen.press("Cats")

        screen.press("Add pictures")

        screen.await("This pack already has 100 stickers.")
    }

    // Requirement: MED-52
    @Test
    fun a_picture_too_large_for_a_sticker_is_said_with_the_sticker_limit_and_is_not_sent() {
        picked.writeBytes(ByteArray(1048576 + 1))
        open(pack("p1", "Cats"))
        screen.await("Cats")
        screen.press("Cats")

        screen.press("Add pictures")

        screen.await("This picture is too large for a sticker (up to 1 MB).")
        assertEquals(0, server.sent("POST /api/sticker-packs/p1/stickers").size)
    }

    // Requirement: MED-16
    @Test
    fun a_sticker_is_taken_out_and_a_new_name_is_kept_on_done() {
        server.route("DELETE /api/stickers/${"a".repeat(32)}", 204)
        server.route("PUT /api/sticker-packs/p1", 204)
        open(pack("p1", "Cats"))
        screen.await("Cats")
        screen.press("Cats")

        screen.press("Remove this sticker")
        screen.await("Stickers · 0/100")
        screen.field("Pack name").performTextClearance()
        screen.field("Pack name").performTextInput("Kittens")
        screen.press("Done")

        assertEquals("Kittens", JSONObject(sent("PUT /api/sticker-packs/p1")).getString("name"))
    }

    // Requirement: MED-16
    @Test
    fun a_pack_is_deleted_only_after_asking() {
        server.route("DELETE /api/sticker-packs/p1", 204)
        open(pack("p1", "Cats"))
        screen.await("Cats")
        screen.press("Cats")

        screen.press("Delete this pack")
        screen.await("Delete the pack “Cats”?")
        screen.press("Cancel", scroll = false)
        assertEquals(0, server.sent("DELETE /api/sticker-packs/p1").size)
        screen.press("Delete this pack")
        screen.press("Delete pack", scroll = false)

        sent("DELETE /api/sticker-packs/p1")
    }

    // On a phone 384 dp wide at 2.8125 pixels to the dp, a tile's width is not a whole number of pixels.
    // Requirement: UX-45
    @Test
    fun four_stickers_stand_in_a_row_on_a_phone_whose_tiles_do_not_come_to_whole_pixels() {
        val codes = listOf("a", "b", "c", "d").map { JSONObject().put("code", "c-" + it.repeat(32)) }
        server.route("GET /api/client", 200, CLIENT)
        server.route("GET /api/me", 200, profile())
        server.route(LIST, 200, JSONArray(listOf(pack("p1", "Cats").put("stickers", JSONArray(codes)))).toString())
        screen.setContent {
            CompositionLocalProvider(LocalActivityResultRegistryOwner provides picker, LocalDensity provides Density(2.8125f, 1.1f)) {
                app.Settings("mystickers")
            }
        }
        screen.await("Cats")
        screen.press("Cats")
        screen.await("Stickers · 4/100")

        val tops = screen.onAllNodesWithContentDescription("Remove this sticker").fetchSemanticsNodes().map { it.boundsInRoot.top }

        assertEquals(4, tops.size)
        assertEquals(1, tops.distinct().size)
    }
}

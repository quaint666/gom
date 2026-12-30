package io.github.quaint666.gom.core.screens

import android.content.res.Configuration
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performSemanticsAction
import io.github.quaint666.gom.core.Kept
import io.github.quaint666.gom.core.settings.SettingsApi
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/** The list of Settings, Appearance and language, and Privacy, against a server on the phone. */
class SettingsTest {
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

    private fun open(me: String = profile(), about: String = facts(), blocked: String = "[]") {
        server.route("GET /api/client", 200, about)
        server.route("GET /api/me", 200, me)
        server.route("GET /api/blocks", 200, blocked)
        screen.setContent { app.Settings() }
        screen.await("Read receipts: on")
    }

    private fun sent(request: String): JSONObject {
        screen.waitUntil(10_000) { server.sent(request).isNotEmpty() }
        return JSONObject(server.sent(request).single().ifEmpty { "{}" })
    }

    private fun gone(words: String) = screen.waitUntil(10_000) { screen.onAllNodes(hasText(words)).fetchSemanticsNodes().isEmpty() }

    // Requirement: SET-14
    @Test
    fun each_row_says_how_its_part_is_set_and_opens_it_with_a_way_back() {
        open()

        screen.words("System · Jade · English").assertExists()
        screen.press("Privacy")
        screen.await("Blocked people")
        screen.words("Appearance and language").assertDoesNotExist()
        screen.press("Back to Settings", scroll = false)

        screen.await("Appearance and language")
    }

    // Requirement: UX-21
    @Test
    fun the_rows_say_what_was_last_heard_before_the_server_answers() {
        phone.copies.belongTo("u1")
        phone.copies.keepAnswer("/api/me", profile { put("readReceipts", false) })
        server.route("GET /api/client", 503)
        server.route("GET /api/me", 503)

        screen.setContent { app.Settings() }

        screen.words("Read receipts: off").assertExists()
    }

    // Requirement: UX-21
    @Test
    fun the_owners_rows_say_what_was_last_counted_before_the_server_answers() {
        phone.copies.belongTo("u1")
        phone.copies.keepAnswer("/api/me", profile { put("isOwner", true).put("twoStep", true) })
        phone.copies.keepAnswer("owner-waiting", "2 open")
        server.route("GET /api/client", 503)
        server.route("GET /api/me", 503)

        screen.setContent { app.Settings() }

        screen.words("2 waiting").assertExists()
    }

    private fun keep(name: String, bytes: Int) = app.gom.media.put(name, "", ByteArray(bytes).inputStream())

    private fun openFiles() {
        open()
        screen.press("Files on this phone")
        screen.await("Temporary files. Clearing loses nothing.")
    }

    // Requirement: MED-47, MED-51
    @Test
    fun cleaning_up_clears_the_previews_and_leaves_the_files() {
        keep("p~avatars~face", 2 * 1024 * 1024)
        keep("a~one~thumb", 1024 * 1024)
        keep("a~one~whole", 6 * 1024 * 1024)
        openFiles()

        screen.press("Clean up")

        screen.waitUntil(10_000) { app.gom.media.previews() == 0L }
        assertEquals(setOf("one"), app.gom.media.attachments().keys)
    }

    // Requirement: MED-48, MED-51
    @Test
    fun only_the_large_files_are_listed_and_the_chosen_one_is_removed_after_asking() {
        keep("a~big~whole", 7 * 1024 * 1024)
        keep("a~other~whole", 6 * 1024 * 1024)
        keep("a~small~whole", 1024 * 1024)
        openFiles()
        screen.press("See and choose")
        screen.await("7 MB")
        screen.words("1 MB").assertDoesNotExist()

        screen.press("7 MB")
        screen.await("1 selected · 7 MB")
        screen.press("Remove")
        screen.await("Remove 1 files from this phone? Messages stay, and files download again when you open them.")
        assertEquals(3, app.gom.media.attachments().size)
        screen.onAllNodes(hasText("Remove") and hasClickAction()).onLast().performSemanticsAction(SemanticsActions.OnClick)

        screen.waitUntil(10_000) { app.gom.media.attachments().keys == setOf("other", "small") }
    }

    // Requirement: MED-48
    @Test
    fun a_large_file_says_what_it_is_and_from_which_conversation() {
        app.gom.chats.belongTo("u1")
        app.gom.chats.keepList("u1", """[{"id":"c1","kind":"group","title":"Family"}]""")
        fun message(seq: Int, file: String) = JSONObject("""{"id":"m$seq","seq":$seq,"sender":{"id":"u2","displayName":"Lan"},""" +
            """"createdAt":"2020-03-04T05:06:07Z","attachments":[$file]}""")
        app.gom.chats.page("c1", listOf(message(1, """{"id":"one","kind":"file","name":"budget.pdf"}"""),
            message(2, """{"id":"two","kind":"video","name":"clip.mp4"}"""),
            message(3, """{"id":"three","kind":"file","name":"Lan 2020-03-04 05.06.07.wav"}""")), 3, null, false)
        for ((id, megabytes) in listOf("one" to 8, "two" to 7, "three" to 6)) keep("a~$id~whole", megabytes * 1024 * 1024)
        openFiles()

        screen.press("See and choose")

        screen.await("budget.pdf")
        screen.await("Video")
        screen.await("Voice message")
        screen.words("clip.mp4").assertDoesNotExist()
        assertEquals(3, screen.onAllNodes(hasText("Family · ", substring = true)).fetchSemanticsNodes().size)
    }

    // Requirement: MED-48, MED-51
    @Test
    fun all_the_large_files_are_chosen_at_once_and_cleared_again() {
        keep("a~big~whole", 7 * 1024 * 1024)
        keep("a~other~whole", 6 * 1024 * 1024)
        keep("a~small~whole", 1024 * 1024)
        openFiles()
        screen.press("See and choose")

        screen.press("Select all")
        screen.await("2 selected · 13 MB")
        screen.press("Clear")
        screen.await("0 selected · 0 MB")

        screen.press("Select all")
        screen.press("Remove")
        screen.await("Remove 2 files from this phone? Messages stay, and files download again when you open them.")
        screen.onAllNodes(hasText("Remove") and hasClickAction()).onLast().performSemanticsAction(SemanticsActions.OnClick)

        screen.waitUntil(10_000) { app.gom.media.attachments().keys == setOf("small") }
    }

    // Requirement: MED-49, MED-51
    @Test
    fun a_conversations_files_are_counted_together_and_removed_without_its_messages() {
        app.gom.chats.belongTo("u1")
        app.gom.chats.keepList("u1", """[{"id":"c1","kind":"group","title":"Family"}]""")
        val message = JSONObject("""{"id":"m1","seq":1,"attachments":[{"id":"one"}]}""")
        app.gom.chats.page("c1", listOf(message), 1, null, false)
        keep("a~one~whole", 2 * 1024 * 1024)
        keep("a~elsewhere~whole", 1024 * 1024)
        openFiles()

        screen.press("Family")
        screen.await("Remove 1 files from this phone? Messages stay, and files download again when you open them.")
        screen.onAllNodes(hasText("Remove") and hasClickAction()).onLast().performSemanticsAction(SemanticsActions.OnClick)

        screen.waitUntil(10_000) { app.gom.media.attachments().keys == setOf("elsewhere") }
        assertEquals(1, app.gom.chats.messages("c1").size)
    }

    // Requirement: MED-46, MED-50
    @Test
    fun the_page_says_what_else_gom_takes_and_how_much_may_be_kept() {
        openFiles()
        screen.await("The app itself. It can’t be removed.")

        screen.press("5 GB")

        screen.waitUntil(10_000) { app.gom.kept.mediaMost == 5L * 1024 * 1024 * 1024 }
    }

    // Requirement: SET-3, SET-14
    @Test
    fun a_member_is_shown_no_owners_part() {
        open()

        screen.words("Gom owner").assertDoesNotExist()
        screen.words("Members").assertDoesNotExist()
    }

    // Requirement: SET-3, SET-14
    @Test
    fun the_owners_parts_are_listed_to_the_owner() {
        open(profile { put("isOwner", true) })

        screen.words("Gom owner").assertExists()
        screen.words("Members").assertExists()
    }

    // Requirement: PLT-2, SET-11
    @Test
    fun both_release_numbers_and_the_source_are_shown() {
        open()

        screen.words("v3.7.0 · app 4.0.0").assertExists()
        screen.words("Latest: v3.7.0").assertExists()
        screen.press("Source code and bug reports")

        assertEquals(listOf("https://example.com/source"), app.opened)
    }

    // Requirement: SET-11
    @Test
    fun a_source_that_is_not_configured_is_left_out() {
        open(about = facts(source = null))

        screen.words("v3.7.0 · app 4.0.0").assertExists()
        screen.words("Source code and bug reports").assertDoesNotExist()
    }

    // Requirement: PLT-31
    @Test
    fun the_setup_guide_opens_over_settings_and_back_returns() {
        open()

        screen.press("Setup guide")
        screen.words("Appearance and language").assertDoesNotExist()
        screen.onNodeWithContentDescription("Back").assertExists()
        screen.press("Back", scroll = false)

        screen.await("Appearance and language")
    }

    // Requirement: SET-4
    @Test
    fun a_colour_pair_and_a_background_are_saved_with_the_account_and_named() {
        server.route("PUT /api/me/palette", 204)
        server.route("PUT /api/me/pattern", 204)
        open()
        screen.press("Appearance and language")
        screen.press("Jade", scroll = false)
        screen.await("Jade · Plain")

        screen.press("Sky")
        assertEquals("troi", sent("PUT /api/me/palette").getString("palette"))
        screen.await("Sky · Plain")
        screen.press("Background")
        screen.press("Lotus")

        assertEquals("lotus", sent("PUT /api/me/pattern").getString("pattern"))
        screen.await("Sky · Lotus")
        assertEquals("troi", Kept(phone.folder).palette)
    }

    // Requirement: SET-4
    @Test
    fun what_is_kept_for_the_next_start_has_the_colour_chosen_last_not_the_one_before() {
        server.route("PUT /api/me/palette", 204)
        app.gom.chats.belongTo("u1")
        open()
        screen.press("Appearance and language")
        screen.press("Jade", scroll = false)
        screen.await("Jade · Plain")

        screen.press("Sky")
        screen.await("Sky · Plain")

        // What the next start paints from before the server has answered.
        screen.waitUntil(10_000) { SettingsApi(app.gom.http, app.gom.chats).keptProfile()?.palette == "troi" }
    }

    // Requirement: UX-14, SET-4
    @Test
    fun a_colour_the_server_refuses_goes_back() {
        server.route("PUT /api/me/palette", 500)
        open()
        screen.press("Appearance and language")

        screen.press("Jade", scroll = false)

        screen.press("Plum")

        screen.await("Gom has a problem. Please try again in a few minutes.")
        screen.words("Jade · Plain").assertExists()
        assertEquals("ngoc", app.appearance.palette)
    }

    // Requirement: SET-5
    @Test
    fun light_or_dark_and_pure_black_are_kept_on_this_phone_and_not_sent() {
        open()
        screen.press("Appearance and language")

        screen.press("Dark")
        screen.press("Pure black")

        screen.waitUntil(10_000) { Kept(phone.folder).black }
        assertEquals("dark", Kept(phone.folder).scheme)
        assertFalse(server.arrived.any { it.first.startsWith("PUT") || it.first.startsWith("PATCH") })
    }

    // Requirement: ACC-14
    @Test
    fun a_language_chosen_shows_everything_in_it_once_the_server_has_it() {
        server.route("PUT /api/me/language", 204)
        open()
        screen.press("Appearance and language")

        screen.press("Tiếng Việt")

        assertEquals("vi", sent("PUT /api/me/language").getString("language"))
        screen.await("Sáng hoặc tối")
    }

    // Requirement: SET-8
    @Test
    fun the_read_receipts_switch_is_saved() {
        server.route("PATCH /api/me/receipts", 204)
        open()
        screen.press("Privacy")

        screen.press("Let others know when I have seen their messages")

        assertFalse(sent("PATCH /api/me/receipts").getBoolean("enabled"))
        screen.onNode(isToggleable()).assertIsOff()
    }

    // Requirement: UX-14
    @Test
    fun a_switch_the_server_refuses_goes_back() {
        server.route("PATCH /api/me/receipts", 500)
        open()
        screen.press("Privacy")

        screen.press("Let others know when I have seen their messages")

        screen.await("Gom has a problem. Please try again in a few minutes.")
        screen.onNode(isToggleable()).assertIsOn()
    }

    // Requirement: SET-8
    @Test
    fun a_blocked_person_can_be_unblocked() {
        server.route("DELETE /api/blocks/by-id/b1", 204)
        open(blocked = """[{"id":"b1","displayName":"Hùng"}]""")
        screen.press("Privacy")

        screen.press("Unblock")

        screen.await("You have not blocked anyone.")
        gone("Hùng")
    }

    // Requirement: SET-16
    @Test
    fun the_systems_light_or_dark_is_followed_as_it_changes() {
        var night by mutableStateOf(false)
        var dark: Boolean? = null
        screen.setContent {
            val configuration = Configuration(LocalConfiguration.current).apply {
                uiMode = if (night) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO
            }
            CompositionLocalProvider(LocalConfiguration provides configuration) {
                GomLook("en", "ngoc") { dark = LocalLook.current.dark }
            }
        }
        screen.runOnIdle { assertEquals(false, dark) }

        night = true

        screen.runOnIdle { assertTrue(dark == true) }
    }

    // Requirement: SET-4
    @Test
    fun the_chosen_background_is_marked() {
        open(profile { put("pattern", "rice") })
        screen.press("Appearance and language")
        screen.press("Jade", scroll = false)
        screen.press("Background")

        screen.onNode(isSelectable() and hasContentDescription("Rice bowl")).assertIsSelected()
    }
}

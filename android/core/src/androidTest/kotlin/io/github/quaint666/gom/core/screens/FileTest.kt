package io.github.quaint666.gom.core.screens

import android.content.pm.PackageManager
import android.provider.MediaStore
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.performClick
import androidx.core.app.ActivityOptionsCompat
import androidx.test.platform.app.InstrumentationRegistry
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.last
import io.github.quaint666.gom.core.chats.list
import io.github.quaint666.gom.core.chats.said
import io.github.quaint666.gom.core.sound.Mic
import io.github.quaint666.gom.core.thread.history
import io.github.quaint666.gom.core.thread.message
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test

private const val SEND = "POST /api/conversations/c/messages"
private const val UP = "POST /api/conversations/c/attachments"

private const val FACTS = """{"release":"4.0.0","limits":{"encryption":false},"reactions":[]}"""

/** Files and voice messages in a conversation, against a server on the phone and a microphone fed by the test. */
class FileTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server

    private class Fake : Mic {
        @Volatile var on = false
        var granted = true

        override fun allowed() = granted

        override fun start(heard: (ByteArray, Int) -> Unit, lost: () -> Unit): Boolean {
            on = true
            heard(ByteArray(64_000), 64_000)
            return true
        }

        override fun stop() {
            on = false
        }
    }

    private val mic = Fake()

    private fun file(id: String, name: String) = JSONObject().put("id", id).put("kind", "file").put("name", name).put("size", 2048)

    private fun carrying(file: JSONObject) = message(1, "look") { put("attachments", JSONArray(listOf(file))) }

    @Before
    fun signedIn() {
        phone.kept.language = "en"
        // Read before: without them a message would wait, as it cannot be told whether its chat is encrypted.
        phone.kept.client = FACTS
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 503)
        server.route("GET /api/me", 200, ME)
        server.route("GET /api/conversations", 200, list(chat("c", "Lan") { last(said("the last one")) }))
        server.connects()
    }

    @After
    fun stop() = phone.close()

    private fun open(messages: String, answers: ActivityResultRegistryOwner? = null) {
        server.route("GET /api/conversations/c/messages", 200, messages)
        val gom = phone.gom()
        gom.voice.mic = mic
        screen.setContent {
            val app = @Composable { GomScreens(gom, browse = {}, update = {}) }
            if (answers == null) app() else CompositionLocalProvider(LocalActivityResultRegistryOwner provides answers) { app() }
        }
        screen.await("the last one")
        screen.onNode(hasText("Lan") and hasClickAction()).performClick()
    }

    private fun there(description: String) = screen.onAllNodes(hasContentDescription(description)).fetchSemanticsNodes().isNotEmpty()

    private fun awaitThere(description: String) = screen.waitUntil(10_000) { there(description) }

    private fun press(description: String) = screen.onNode(hasContentDescription(description) and hasClickAction()).performClick()

    // Requirement: MED-7
    @Test
    fun an_app_file_is_warned_about_and_asked_about_before_it_is_saved() {
        open(history(carrying(file("f1", "thiep.apk"))))
        awaitThere("Save to device")
        screen.await("This file installs an app. Open it only if you are sure the sender is who they say, and you have called to check.")

        press("Save to device")
        screen.await("Download anyway")
        // A touch, not the button's action: the question has to be on top of the thread to hear it.
        screen.onNode(hasText("Cancel") and hasClickAction()).performClick()
        screen.waitUntil(10_000) { screen.onAllNodes(hasText("Download anyway")).fetchSemanticsNodes().isEmpty() }

        assertTrue(server.sent("GET /api/attachments/f1").isEmpty())
    }

    /** Where the phone's Downloads hold a file of this name. */
    private fun downloaded(name: String): List<String> {
        val files = InstrumentationRegistry.getInstrumentation().targetContext.contentResolver
        return files.query(MediaStore.Downloads.EXTERNAL_CONTENT_URI, arrayOf(MediaStore.MediaColumns.RELATIVE_PATH),
            "${MediaStore.MediaColumns.DISPLAY_NAME} = ?", arrayOf(name), null)?.use { rows ->
            generateSequence { if (rows.moveToNext()) rows.getString(0) else null }.toList()
        }.orEmpty()
    }

    // Requirement: MED-3, MED-32
    @Test
    fun a_file_is_a_card_that_saves_into_downloads_only_when_asked() {
        val name = "note-${UUID.randomUUID()}.txt"
        server.route("GET /api/attachments/f2", 200, "words", "Content-Type" to "text/plain")
        open(history(carrying(file("f2", name))))
        screen.await(name)
        screen.await("2 KB")
        assertTrue(downloaded(name).isEmpty())

        press("Save to device")

        screen.await("Saved.")
        assertEquals(listOf("Download/Gom/"), downloaded(name))
    }

    // Requirement: MED-31
    @Test
    fun the_app_asks_for_no_permission_to_read_photos_or_files() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val asked = context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_PERMISSIONS)
            .requestedPermissions.orEmpty()

        assertEquals(emptyList<String>(), asked.filter { "READ_MEDIA" in it || "EXTERNAL_STORAGE" in it })
    }

    // Requirement: MED-34
    @Test
    fun a_refused_microphone_is_said_with_a_way_to_the_settings() {
        mic.granted = false
        val refusing = object : ActivityResultRegistryOwner {
            override val activityResultRegistry = object : ActivityResultRegistry() {
                override fun <I, O> onLaunch(requestCode: Int, contract: ActivityResultContract<I, O>, input: I,
                    options: ActivityOptionsCompat?) {
                    dispatchResult(requestCode, false)
                }
            }
        }
        open(history(message(1, "the last one")), refusing)
        awaitThere("Record a voice message")

        press("Record a voice message")

        screen.await("Gom may not use the microphone. Allow it in the browser’s or the phone’s settings.")
        screen.await("Settings")
        assertTrue(!mic.on)
    }

    // Requirement: MSG-48
    @Test
    fun a_voice_message_is_recorded_and_sent_once() {
        server.route(UP, 201, file("v1", "v.wav").put("audio", true).toString())
        server.route(SEND, 200, message(2, "", from = "u1") {
            put("attachments", JSONArray(listOf(file("v1", "v.wav").put("audio", true))))
        }.toString())
        open(history(message(1, "the last one")))
        awaitThere("Record a voice message")

        press("Record a voice message")
        awaitThere("Send the voice message")
        press("Send the voice message")

        screen.waitUntil(10_000) { server.sent(SEND).isNotEmpty() }
        assertEquals("v1", JSONObject(server.sent(SEND).single()).getJSONArray("attachments").getString(0))
        awaitThere("Play v.wav")
    }

    // Requirement: MSG-48
    @Test
    fun a_voice_message_thrown_away_is_not_sent() {
        open(history(message(1, "the last one")))
        awaitThere("Record a voice message")

        press("Record a voice message")
        awaitThere("Discard the recording")
        press("Discard the recording")

        awaitThere("Record a voice message")
        assertTrue(server.sent(UP).isEmpty())
    }

    // Requirement: MED-54
    @Test
    fun a_voice_message_is_a_line_with_its_length_and_no_name_size_or_speed() {
        // 42 seconds as this app records: a 44-byte header, then 16,000 samples a second of two bytes each.
        val voice = file("v1", "Voice 2026-12-30 09.11.22.wav").put("audio", true).put("size", 44 + 42 * 32_000)
        open(history(carrying(voice)))
        awaitThere("Play Voice 2026-12-30 09.11.22.wav")

        screen.words("0:42").assertExists()
        screen.words("Voice 2026-12-30 09.11.22.wav").assertDoesNotExist()
        screen.words("1×").assertDoesNotExist()
        check(!there("Save"))
    }
}

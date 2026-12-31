package io.github.quaint666.gom.core.screens

import android.app.Activity
import android.content.ClipboardManager
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTextInput
import com.google.zxing.BinaryBitmap
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.Me
import io.github.quaint666.gom.core.e2e.Identity
import io.github.quaint666.gom.core.e2e.PhoneDeviceCrypto
import io.github.quaint666.gom.core.e2e.PhoneKeys
import io.github.quaint666.gom.core.e2e.sealBackup
import io.github.quaint666.gom.core.testSeal
import java.io.File
import java.util.Base64
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test

private const val LINK_ID = "11111111-1111-1111-1111-111111111111"

/** The recovery-key and QR screens against a server on the phone, with the MLS library itself. */
class KeyScreensTest {
    @get:Rule val screen = createAndroidComposeRule<ComponentActivity>()
    private val phone = Phone()
    private val server get() = phone.server
    private val accountSecret = ByteArray(32) { 1 }
    private lateinit var keys: PhoneKeys
    private lateinit var gom: Gom

    @Before
    fun ready() {
        phone.kept.language = "en"
        phone.cookies.put("__Host-gom", "s1")
        val made = phone.gom()
        keys = PhoneKeys(File(phone.folder, "e2e"), testSeal())
        gom = Gom(made.origin, made.http, made.kept, made.account, made.chats, keys)
        server.route("GET /api/client", 200,
            JSONObject().put("release", "3.7.0").put("limits", JSONObject().put("encryption", true)).toString())
    }

    @After
    fun stop() = phone.close()

    private fun encode(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)

    private fun serverHolds(accountKey: ByteArray?, device: String = "known") = server.route("GET /api/keys", 200,
        JSONObject().put("accountKey", accountKey?.let(::encode) ?: JSONObject.NULL).put("backup", JSONObject.NULL)
            .put("device", device).toString())

    private fun hidden() = screen.activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0

    @Composable
    private fun Look(content: @Composable () -> Unit) {
        val appearance = remember { Appearance(gom.kept) }
        CompositionLocalProvider(LocalAppearance provides appearance) {
            GomLook(appearance.language, appearance.palette, appearance.shade, content)
        }
    }

    /** The key as drawn: its groups, spaces and lines between them. */
    private fun shownKey() = screen.onNodeWithTag("recovery-key").fetchSemanticsNode().config[SemanticsProperties.Text].single().text

    private fun gate() = screen.setContent {
        Look { KeyGate(gom, Me("u1", "minh_tam", "Minh Tâm"), signOut = { null }, signedOut = {}) { BasicText("The chats") } }
    }

    private fun gone(words: String) = screen.waitUntil(10_000) { screen.onAllNodes(hasText(words)).fetchSemanticsNodes().isEmpty() }

    // Requirement: E2E-13, E2E-115
    @Test
    fun a_member_without_keys_saves_a_recovery_key_before_the_chats() {
        serverHolds(null)
        server.route("PUT /api/keys", 204)
        gate()
        screen.await("Save your recovery key")
        screen.words("The chats").assertDoesNotExist()
        assertTrue(hidden())
        val key = shownKey()

        screen.tap("I have saved the key")
        screen.field("Last 4 characters").performTextInput(key.takeLast(4).lowercase())
        assertTrue(server.sent("PUT /api/keys").isEmpty())
        screen.tap("Done")

        // The phone keeps the keys once the server has taken them, so the request arrives before they are there.
        screen.waitUntil(10_000) { server.sent("PUT /api/keys").isNotEmpty() && keys.identity() != null }
        assertEquals(encode(PhoneDeviceCrypto.publicKey(checkNotNull(keys.identity()).accountSecret)),
            JSONObject(server.sent("PUT /api/keys").single()).getString("accountKey"))
    }

    // Requirement: E2E-114, E2E-116
    @Test
    fun a_new_key_stays_when_the_screen_is_made_anew_is_copied_as_a_secret_and_is_not_written_down() {
        serverHolds(null)
        var shown by mutableStateOf(true)
        screen.setContent {
            Look { if (shown) KeyGate(gom, Me("u1", "minh_tam", "Minh Tâm"), signOut = { null }, signedOut = {}) {} }
        }
        screen.await("Save your recovery key")
        val key = shownKey()
        screen.tap("Copy")
        screen.await("Copied.")
        val clip = screen.activity.getSystemService(ClipboardManager::class.java)
        assertTrue(checkNotNull(clip.primaryClipDescription).extras.getBoolean("android.content.extra.IS_SENSITIVE"))

        screen.runOnIdle { shown = false }
        screen.runOnIdle { shown = true }

        screen.await("Save your recovery key")
        assertEquals(key, shownKey())
        val written = phone.folder.walk().filter { it.isFile }.map { it.readText(Charsets.ISO_8859_1) }
        assertTrue(written.none { key.substringBefore(' ') in it && key.substringAfterLast(' ') in it })
    }

    /** A password manager that answers as it is told and remembers what it was given. */
    private class Manager(var saves: Saved = Saved.Yes, var gives: TakenKey = TakenKey.None) : PasswordManager {
        val saved = mutableListOf<Pair<String, String>>()
        override suspend fun save(activity: Activity, name: String, key: String): Saved {
            saved += name to key
            return saves
        }
        override suspend fun take(activity: Activity) = gives
    }

    private fun gate(manager: Manager) = screen.setContent {
        Look {
            CompositionLocalProvider(LocalPasswords provides manager) {
                KeyGate(gom, Me("u1", "minh_tam", "Minh Tâm"), signOut = { null }, signedOut = {}) { BasicText("The chats") }
            }
        }
    }

    // Requirement: E2E-3
    @Test
    fun a_new_key_is_saved_in_the_password_manager_under_the_gom_id_and_its_date() {
        serverHolds(null)
        val manager = Manager()
        gate(manager)
        screen.await("Save your recovery key")
        val key = shownKey()

        screen.tap("Save to password manager")

        screen.await("The key is saved in your password manager.")
        val (name, saved) = manager.saved.single()
        assertTrue(name.startsWith("minh_tam (recovery key "))
        assertTrue(name.any { it.isDigit() })
        assertEquals(key.filter { it.isLetterOrDigit() }, saved.filter { it.isLetterOrDigit() })
    }

    // Requirement: E2E-3
    @Test
    fun a_key_not_saved_is_said_and_can_still_be_copied() {
        serverHolds(null)
        val manager = Manager(saves = Saved.No)
        gate(manager)
        screen.await("Save your recovery key")

        screen.tap("Save to password manager")
        screen.await("Not saved to the password manager.")
        manager.saves = Saved.NoManager
        screen.tap("Save to password manager")
        screen.await("This phone has no password manager Gom can use.")
        screen.tap("Copy")

        screen.await("Copied.")
    }

    // Requirement: E2E-16
    @Test
    fun a_person_without_the_recovery_key_types_their_password_and_is_shown_a_new_key() {
        serverHolds(PhoneDeviceCrypto.publicKey(accountSecret))
        gate()
        screen.await("Enter your recovery key")
        screen.tap("I no longer have it")
        screen.await("Make a new key?")

        screen.field("Your password").performTextInput("correct horse battery")
        screen.tap("Make a new key")

        screen.await("Save your recovery key")
        assertTrue(server.sent("PUT /api/keys").isEmpty())
    }

    // Requirement: E2E-14
    @Test
    fun an_account_password_taken_from_the_password_manager_is_said_to_be_wrong_and_is_not_sent() {
        serverHolds(PhoneDeviceCrypto.publicKey(accountSecret))
        gate(Manager(gives = TakenKey.Key("correct horse battery")))
        screen.await("Enter your recovery key")

        screen.tap("Get the key from your password manager")

        screen.await("That is not the key. Check each group of 4 characters.")
        assertTrue(server.arrived.none { "correct horse battery" in it.second })
    }

    // Requirement: E2E-23
    @Test
    fun the_question_put_off_leaves_a_bar_that_leads_back() {
        serverHolds(PhoneDeviceCrypto.publicKey(accountSecret))
        gate()
        screen.await("Enter your recovery key")
        assertTrue(hidden())

        screen.tap("Later")

        screen.await("The chats")
        assertTrue(!hidden())
        screen.press("This device does not have your encryption keys.", scroll = false)
        screen.await("Enter your recovery key")
    }

    // Requirement: E2E-28, E2E-118
    @Test
    fun a_phone_without_keys_shows_a_code_black_on_white() {
        serverHolds(PhoneDeviceCrypto.publicKey(accountSecret))
        server.route("POST /api/keys/link", 200, """{"id":"$LINK_ID","seconds":120}""")
        server.route("GET /api/keys/link/$LINK_ID", 200, """{"sealed":null}""")
        gate()
        screen.await("Enter your recovery key")

        screen.tap("Get the keys from another device")

        screen.await("Waiting for the other device…")
        val picture = screen.onNodeWithContentDescription("Device linking code").captureToImage().asAndroidBitmap()
        val pixels = IntArray(picture.width * picture.height)
        picture.getPixels(pixels, 0, picture.width, 0, 0, picture.width, picture.height)
        val read = QRCodeReader().decode(BinaryBitmap(HybridBinarizer(RGBLuminanceSource(picture.width, picture.height, pixels))))
        assertTrue(read.text.startsWith("GOM LINK 1 $LINK_ID "))
        assertEquals(0xFFFFFFFF.toInt(), pixels[0])
    }

    private fun holdKeys() {
        keys.belongTo("u1")
        val device = ByteArray(32) { 3 }
        val public = PhoneDeviceCrypto.publicKey(device)
        keys.saveIdentity(Identity("u1", "d1", device, public, PhoneDeviceCrypto.certify(accountSecret, "u1", "d1", public),
            accountSecret, ByteArray(32) { 2 }))
    }

    private fun settings(scanner: @Composable (found: (String) -> Unit, failed: () -> Unit) -> Unit) {
        holdKeys()
        val backup = sealBackup(ByteArray(40) { 4 }, "u1", ByteArray(32) { 2 }, accountSecret)
        server.route("GET /api/keys", 200, JSONObject().put("accountKey", encode(PhoneDeviceCrypto.publicKey(accountSecret)))
            .put("backup", JSONObject().put("wrappedKey", encode(backup.wrappedKey)).put("data", encode(backup.data)).put("version", 1)
                .put("updatedAt", "2026-12-20T03:00:00+00:00")).put("device", "known").toString())
        screen.setContent {
            Look { CompositionLocalProvider(LocalScanner provides scanner) { EncryptionPart(gom, Me("u1", "minh_tam", "Minh Tâm")) {} } }
        }
        screen.await("Scan the code")
    }

    // Requirement: E2E-17
    @Test
    fun settings_says_when_recovery_was_set_up_and_makes_a_new_key_after_the_password() {
        server.route("PUT /api/keys/backup", 204)
        settings { _, _ -> }
        screen.words("Set up on 20 Dec 2026.").assertExists()

        screen.field("Your password").performTextInput("a long enough password")
        screen.tap("Make a new key")
        screen.await("Save your recovery key")
        assertTrue(server.sent("PUT /api/keys/backup").isEmpty())
        val key = shownKey()
        screen.tap("I have saved the key")
        screen.field("Last 4 characters").performTextInput(key.takeLast(4))
        screen.tap("Done")

        screen.await("The recovery key is changed.")
        assertEquals("a long enough password", JSONObject(server.sent("PUT /api/keys/backup").single()).getString("password"))
    }

    // Requirement: E2E-9, E2E-21
    @Test
    fun keys_are_sent_only_after_the_other_device_is_named_and_the_person_agrees() {
        server.route("GET /api/keys/link/$LINK_ID/device", 200, """{"device":"Firefox"}""")
        server.route("PUT /api/keys/link/$LINK_ID", 204)
        // X25519's base point: a key of zeros is one nothing can be sealed to.
        val code = "GOM LINK 1 $LINK_ID CQ" + "A".repeat(41)
        settings { found, _ -> LaunchedEffect(Unit) { found(code) } }

        screen.tap("Scan the code")
        screen.await("Send your keys to Firefox?")
        assertTrue(server.sent("PUT /api/keys/link/$LINK_ID").isEmpty())
        screen.tap("Send the keys")

        screen.await("Keys sent to Firefox.")
        assertEquals(1, server.sent("PUT /api/keys/link/$LINK_ID").size)
    }

    // Requirement: E2E-29, E2E-117
    @Test
    fun a_refused_camera_says_what_to_do_and_offers_androids_settings() {
        settings { _, failed -> LaunchedEffect(Unit) { failed() } }
        screen.words("Open Android’s settings").assertDoesNotExist()

        screen.tap("Scan the code")

        screen.await("The camera cannot be used. Change the recovery key below, then type the new one on the other device.")
        screen.words("Open Android’s settings").assertExists()
        gone("Point the camera at the code on the other device.")
    }

    private val shownCode = "GOM LINK 2 $LINK_ID " + "A".repeat(43)

    // Requirement: E2E-21, E2E-125
    @Test
    fun a_phone_without_keys_scans_a_computers_code_and_waits_for_it_to_be_confirmed() {
        serverHolds(PhoneDeviceCrypto.publicKey(accountSecret))
        server.route("PUT /api/keys/link/$LINK_ID/ask", 204)
        server.route("GET /api/keys/link/$LINK_ID", 200, """{"sealed":null}""")
        var looking = false
        screen.setContent {
            Look {
                CompositionLocalProvider(LocalScanner provides { found, _ ->
                    DisposableEffect(Unit) {
                        looking = true
                        onDispose { looking = false }
                    }
                    LaunchedEffect(Unit) { found(shownCode) }
                }) { KeyGate(gom, Me("u1", "minh_tam", "Minh Tâm"), signOut = { null }, signedOut = {}) {} }
            }
        }
        screen.await("Enter your recovery key")

        screen.tap("Scan the code on your computer")

        screen.await("On the computer, check the device name and confirm sending the keys.")
        val ask = JSONObject(server.sent("PUT /api/keys/link/$LINK_ID/ask").single()).getString("ask")
        assertEquals(64, Base64.getDecoder().decode(ask).size)
        screen.runOnIdle { assertTrue(!looking) }
    }

    // Requirement: E2E-29, E2E-117, E2E-125
    @Test
    fun settings_on_a_phone_without_keys_offers_the_scan_and_says_what_to_do_without_a_camera() {
        val backup = sealBackup(ByteArray(40) { 4 }, "u1", ByteArray(32) { 2 }, accountSecret)
        server.route("GET /api/keys", 200, JSONObject().put("accountKey", encode(PhoneDeviceCrypto.publicKey(accountSecret)))
            .put("backup", JSONObject().put("wrappedKey", encode(backup.wrappedKey)).put("data", encode(backup.data)).put("version", 1)
                .put("updatedAt", "2026-12-20T03:00:00+00:00")).put("device", "unknown").toString())
        screen.setContent {
            Look {
                CompositionLocalProvider(LocalScanner provides { _, failed -> LaunchedEffect(Unit) { failed() } }) {
                    EncryptionPart(gom, Me("u1", "minh_tam", "Minh Tâm")) {}
                }
            }
        }
        screen.await("Scan the code on your computer")

        screen.tap("Scan the code on your computer")

        screen.await("The camera cannot be used. On the device that has the keys, change the recovery key (Settings › Encryption), then type the new one here.")
        screen.words("Open Android’s settings").assertExists()
    }

    private fun nothingToCarry() {
        server.route("GET /api/me", 200, ME)
        server.route("GET /api/conversations", 200, "[]")
        server.route("GET /api/keys/pins", 200, """{"pins":[]}""")
        server.route("GET /api/keys/content", 200, """{"keys":[],"more":false}""")
        server.route("GET /api/keys/handover", 200, """{"keys":[],"more":false}""")
    }

    // Requirement: E2E-64, E2E-65, E2E-3
    @Test
    fun a_lost_device_is_replaced_only_after_the_passwords_and_a_recovery_key_saved_and_checked() {
        nothingToCarry()
        server.route("POST /api/keys/replace", 204)
        settings { _, _ -> }

        screen.tap("A device was lost or stolen")
        screen.await("All other devices will be signed out. Earlier messages still open here. The lost device keeps what it already had.")
        screen.await("New password")
        assertTrue(hidden())
        screen.field("Your password").performTextInput("the old long password")
        screen.field("New password").performTextInput("a new long password")
        screen.tap("Replace the keys")
        screen.await("Save your recovery key")
        assertTrue(server.sent("POST /api/keys/replace").isEmpty())
        val key = shownKey()
        screen.tap("I have saved the key")
        screen.field("Last 4 characters").performTextInput(key.takeLast(4))
        screen.tap("Done")

        screen.await("The keys were replaced. On your other devices, sign in with the new password, then link them by QR code or enter the new recovery key.")
        val request = JSONObject(server.sent("POST /api/keys/replace").single())
        assertEquals("the old long password", request.getString("password"))
        assertEquals("a new long password", request.getString("newPassword"))
        assertEquals(request.getString("accountKey"), encode(PhoneDeviceCrypto.publicKey(checkNotNull(keys.identity()).accountSecret)))
    }

    // Requirement: ACC-30
    @Test
    fun signing_out_every_other_device_offers_to_replace_the_keys() {
        holdKeys()
        server.route("GET /api/me", 200, ME)
        server.route("GET /api/sessions", 200, """[{"id":"s2","deviceLabel":"Firefox","createdAt":"2026-12-20T03:00:00+00:00",
            "lastSeenAt":"2026-12-20T03:00:00+00:00","current":false}]""")
        server.route("POST /api/sessions/end-others", 200, """{"ended":1}""")
        screen.setContent {
            Look { SettingsScreen(gom, Me("u1", "minh_tam", "Minh Tâm"), unsent = { 0 }, signOut = { null }, signedOut = {}, start = ACCOUNT) }
        }

        screen.await("Sign out all other devices")
        screen.tap("Sign out all other devices")
        screen.field("Password").performTextInput("the old long password")
        screen.tap("Sign out all other devices")

        screen.await("A device was lost or stolen")
    }
}

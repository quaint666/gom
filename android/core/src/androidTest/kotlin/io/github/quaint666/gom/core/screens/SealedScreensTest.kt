package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.performSemanticsAction
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.last
import io.github.quaint666.gom.core.chats.list
import io.github.quaint666.gom.core.chats.said
import io.github.quaint666.gom.core.contacts.ContactsApi
import io.github.quaint666.gom.core.contacts.ReportTarget
import io.github.quaint666.gom.core.contacts.ReportedSealed
import io.github.quaint666.gom.core.e2e.Envelope64
import io.github.quaint666.gom.core.e2e.Identity
import io.github.quaint666.gom.core.e2e.PhoneDeviceCrypto
import io.github.quaint666.gom.core.e2e.PhoneKeys
import io.github.quaint666.gom.core.e2e.sealBackup
import io.github.quaint666.gom.core.testSeal
import io.github.quaint666.gom.core.thread.history
import io.github.quaint666.gom.core.thread.message
import java.io.File
import java.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test

private const val FACTS = """{"release":"4.0.0","reactions":["👍"],""" +
    """"limits":{"encryption":true,"quoteChars":100,"messageChars":4000,"reportNoteChars":500}}"""
private const val PIN = "PUT /api/keys/pins/p-c"
private const val INTO_A = "POST /api/conversations/a/messages"

private fun encode(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)

/** What a screen of an encrypted chat shows and asks, against a server on the phone. */
class SealedScreensTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server

    @Before
    fun signedIn() {
        phone.kept.language = "en"
        phone.kept.client = FACTS
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 200, FACTS)
        server.route("GET /api/me", 200, ME)
        server.route("GET /api/conversations/c/messages", 200, history(message(1, "their words")))
        server.connects()
    }

    @After
    fun stop() = phone.close()

    private fun open(gom: Gom, vararg others: JSONObject) {
        val direct = chat("c", "Lan") { put("lastSeq", 1).put("lastReadSeq", 1).last(said("the last one")) }
        server.route("GET /api/conversations", 200, list(direct, *others))
        screen.setContent { GomScreens(gom, browse = {}, update = {}) }
        screen.waitUntil(10_000) { screen.onAllNodes(hasText("the last one", substring = true)).fetchSemanticsNodes().isNotEmpty() }
        screen.onNode(hasText("Lan") and hasClickAction()).performClickAction()
        screen.await("their words")
    }

    private fun androidx.compose.ui.test.SemanticsNodeInteraction.performClickAction() =
        performSemanticsAction(SemanticsActions.OnClick)

    /** This phone holds its person's keys, and the server knows the device and the other person's key. */
    private fun holding(): Gom {
        val account = ByteArray(32) { 1 }
        val device = ByteArray(32) { 3 }
        val public = PhoneDeviceCrypto.publicKey(device)
        val keys = PhoneKeys(File(phone.folder, "e2e"), testSeal())
        keys.belongTo("u1")
        keys.saveIdentity(Identity("u1", "d1", device, public, PhoneDeviceCrypto.certify(account, "u1", "d1", public), account,
            ByteArray(32) { 2 }))
        val backup = sealBackup(ByteArray(40) { 4 }, "u1", ByteArray(32) { 2 }, account)
        val accountKey = encode(PhoneDeviceCrypto.publicKey(account))
        server.route("GET /api/keys", 200, JSONObject().put("accountKey", accountKey).put("device", "known")
            .put("backup", JSONObject().put("wrappedKey", encode(backup.wrappedKey)).put("data", encode(backup.data)).put("version", 1)
                .put("updatedAt", "2026-12-20T03:00:00+00:00")).toString())
        fun person(id: String, key: String) =
            JSONObject().put("id", id).put("accountKey", key).put("retiredKeys", JSONArray()).put("devices", JSONArray())
        server.route("GET /api/keys/chats/c", 200, JSONObject().put("number", 0).put("suite", JSONObject.NULL)
            .put("groupInfo", JSONObject.NULL).put("steps", JSONArray()).put("people", JSONArray().put(person("u1", accountKey))
                .put(person("p-c", encode(PhoneDeviceCrypto.publicKey(ByteArray(32) { 9 }))))).toString())
        server.route(PIN, 204)
        val made = phone.gom()
        return Gom(made.origin, made.http, made.kept, made.account, made.chats, keys)
    }

    // Requirement: UX-22
    @Test
    fun a_phone_that_holds_its_keys_shows_no_loading_page_on_its_way_to_the_chats() {
        val gom = holding()
        server.route("GET /api/conversations", 200, list(chat("c", "Lan")))
        screen.mainClock.autoAdvance = false
        screen.setContent { GomScreens(gom, browse = {}, update = {}) }

        screen.framesUntil("Contacts") { screen.onNode(hasText("Loading", substring = true)).assertDoesNotExist() }
    }

    // Requirement: UX-22
    @Test
    fun a_chat_on_a_phone_without_keys_is_drawn_in_one_piece() {
        phone.kept.keysPutOff = "u1"
        server.route("GET /api/keys", 200, JSONObject().put("accountKey", "AA==").put("device", "unknown").toString())
        server.route("GET /api/conversations", 200, list(chat("c", "Lan") { put("lastSeq", 2).put("lastReadSeq", 2) }))
        val sealed = message(2, "").put("clientId", "k2").put("sealed", JSONObject().put("keyNumber", 0).put("device", "d9")
            .put("ciphertext", "AA==").put("signature", "AA==").put("revision", 0))
        server.forget("GET /api/conversations/c/messages")
        server.route("GET /api/conversations/c/messages", 200, history(message(1, "their words"), sealed))
        val made = phone.gom()
        val gom = Gom(made.origin, made.http, made.kept, made.account, made.chats, PhoneKeys(File(phone.folder, "e2e"), testSeal()))
        screen.setContent { GomScreens(gom, browse = {}, update = {}) }
        screen.await("Lan")
        screen.mainClock.autoAdvance = false
        screen.onNode(hasText("Lan") and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)

        screen.framesUntil("their words")

        screen.onNode(hasText("cannot be opened", substring = true)).assertExists()
    }

    // Requirement: E2E-58
    @Test
    fun the_person_marks_the_other_verified_and_takes_the_mark_away() {
        open(holding())
        screen.onNode(hasContentDescription("Conversation info") and hasClickAction()).performClickAction()
        screen.await("Safety number")
        screen.tap("Safety number")
        screen.await("Mark as verified")
        screen.words("Verified").assertDoesNotExist()

        screen.tap("Mark as verified")
        screen.await("Verified")

        screen.tap("Remove the mark")
        screen.await("Mark as verified")
        screen.words("Verified").assertDoesNotExist()
    }

    // The announcements are the one readable chat left, and only the owner writes there.
    private fun forwardToTheAnnouncements() {
        server.forget("GET /api/me")
        server.route("GET /api/me", 200, JSONObject(ME).put("isOwner", true).toString())
        server.route(INTO_A, 200, message(1, "x", from = "u1").put("conversationId", "a").toString())
        open(phone.gom(), chat("a", "Gom", "announce"))
        screen.onNode(hasContentDescription("their words", substring = true)).performSemanticsAction(SemanticsActions.OnLongClick)
        screen.tap("Forward")
        screen.await("Notice board")
        screen.onNode(hasText("Notice board") and hasClickAction()).performClickAction()
        screen.await("Forward (1)")
        screen.onNode(hasText("Forward (1)") and hasClickAction()).performClickAction()
        screen.await("Forward out of encryption?")
    }

    // Requirement: E2E-76
    @Test
    fun words_leaving_an_encrypted_chat_are_warned_about_by_name_and_cancel_sends_nothing() {
        forwardToTheAnnouncements()
        screen.onNode(hasText("Notice board", substring = true) and hasText("the server will be able to read", substring = true)).assertExists()
        assertEquals(emptyList<String>(), server.sent(INTO_A))

        screen.onAllNodes(hasText("Cancel") and hasClickAction()).onLast().performClickAction()

        screen.waitUntil(10_000) { screen.onAllNodes(hasText("Forward out of encryption?")).fetchSemanticsNodes().isEmpty() }
        assertEquals(emptyList<String>(), server.sent(INTO_A))
    }

    // Requirement: E2E-76
    @Test
    fun once_agreed_the_words_go() {
        forwardToTheAnnouncements()

        screen.onNode(hasText("Forward") and hasClickAction()).performClickAction()

        screen.waitUntil(10_000) { server.sent(INTO_A).isNotEmpty() }
        assertEquals("their words", JSONObject(server.sent(INTO_A).single()).getString("body"))
    }

    @Composable
    private fun ReportOf(gom: Gom, target: ReportTarget) {
        val scope = rememberCoroutineScope()
        val friendRows = rememberLazyListState()
        val groupRows = rememberLazyListState()
        val contacts = remember {
            ContactsHolder(ContactsApi(gom.http), scope, friendRows, groupRows, TextFieldState(), TextFieldState(),
                mutableStateOf(""), mutableStateOf(false)).also { it.report = target }
        }
        val appearance = remember { Appearance(gom.kept) }
        CompositionLocalProvider(LocalAppearance provides appearance) {
            GomLook(appearance.language, appearance.palette, appearance.shade) {
                ContactOverlays(gom, contacts, 0, open = {}, message = {}, requests = {})
            }
        }
    }

    // Requirement: E2E-79
    @Test
    fun a_report_of_an_encrypted_message_says_before_sending_that_the_owner_can_read_its_words() {
        val envelope = Envelope64(1, "d", "c2VhbGVk", "c2ln", null, 0)
        val gom = phone.gom()
        screen.setContent {
            ReportOf(gom, ReportTarget("Lan", false, conversationId = "c", messageId = "m1",
                sealed = ReportedSealed("p-c", "k1", envelope)))
        }

        screen.await("Gom’s owner will be able to read this message’s words. Its files stay encrypted.")

        assertEquals(emptyList<String>(), server.sent("POST /api/reports"))
    }
}

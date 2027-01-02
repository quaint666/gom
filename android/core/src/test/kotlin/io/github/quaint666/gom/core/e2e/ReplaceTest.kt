package io.github.quaint666.gom.core.e2e

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.testSeal
import java.io.File
import java.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * Replacing the keys for a lost or stolen device with the real keys store and sealed formats, against a server and an MLS library
 * of the test's own: a key pair's two halves are the same bytes, a signature is a hash of them and what was signed, and what is
 * "sealed to" an account is the bytes themselves.
 */
class ReplaceTest {
    @get:Rule val folder = TemporaryFolder()

    private fun b64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)
    private fun bytes(text: String) = Base64.getDecoder().decode(text)

    private val crypto = object : E2eCrypto {
        override val verify: Verify = { key, message, signature -> signature.contentEquals(sha256(key + message)) }
        override val hpke: Hpke = object : Hpke {
            override fun publicKey(seed: ByteArray) = seed
            override fun seal(recipient: ByteArray, info: ByteArray, plain: ByteArray) = plain
            override fun open(seed: ByteArray, info: ByteArray, sealed: ByteArray) = sealed
        }
        override fun sign(secret: ByteArray): Sign = { message -> sha256(secret + message) }
        override fun publicKey(secret: ByteArray) = secret
        override fun certify(accountSecret: ByteArray, userId: String, deviceId: String, devicePublic: ByteArray) =
            sha256(accountSecret + "gom/device/v1\n$userId\n$deviceId\n${b64(devicePublic)}".encodeToByteArray())
        override fun newPackage(identity: Identity) = HeldPackage("new package".encodeToByteArray(), "secret".encodeToByteArray())
        override fun fitsGroups(published: ByteArray) = true
        override fun mls(identity: Identity): ChatMls = throw MlsRefused()
    }

    private val account = sha256("my account".encodeToByteArray())
    private val backupKey = sha256("my backup key".encodeToByteArray())
    private val lanAccount = sha256("her account".encodeToByteArray())
    private val lanDevice = sha256("her device".encodeToByteArray())

    private fun contentKey(number: Long) = sha256("key $number".encodeToByteArray())

    /** What the server holds. */
    private var accountKey = b64(account)
    private var newest = 0L
    private val backup = mutableListOf<JSONObject>()
    private val handed = mutableListOf<JSONObject>()
    private val keptPins = mutableListOf<JSONObject>()
    private val messages = mutableListOf<JSONObject>()
    private var reply = Answer(204, "")
    /** Whether the replacement is taken, whatever is answered. */
    private var takes = true
    private val sent = mutableListOf<JSONObject>()
    private val caughtUp = mutableListOf<String>()

    private val lan = JSONObject().put("id", "lan").put("accountKey", b64(lanAccount)).put("retiredKeys", JSONArray())
        .put("devices", JSONArray().put(JSONObject().put("id", "d-lan").put("publicKey", b64(lanDevice))
            .put("certificate", b64(crypto.certify(lanAccount, "lan", "d-lan", lanDevice))).put("live", true)))

    private fun list(rows: List<JSONObject>) = JSONObject().put("keys", JSONArray(rows)).put("more", false)

    private fun server(method: String, path: String, json: String?): Answer {
        val body: Any = when {
            path == "/api/keys" || path.startsWith("/api/keys?") -> JSONObject().put("accountKey", accountKey).put("device", "known")
            path == "/api/conversations" -> JSONArray().put(JSONObject().put("id", "c").put("kind", "direct"))
            path.startsWith("/api/conversations/c/messages") -> JSONObject().put("messages", JSONArray(messages)).put("hasMore", false)
            path.startsWith("/api/keys/chats/left-group") -> return Answer(404, "")
            path.startsWith("/api/keys/chats/") -> JSONObject().put("number", newest).put("people", JSONArray().put(lan)
                .put(JSONObject().put("id", "me").put("accountKey", accountKey)))
            path.startsWith("/api/keys/content") -> list(backup)
            path.startsWith("/api/keys/handover") -> list(handed)
            path == "/api/keys/pins" -> JSONObject().put("pins", JSONArray(keptPins))
            path == "/api/keys/replace" -> {
                val request = JSONObject(json.orEmpty())
                sent.add(request)
                if (takes) accountKey = request.getString("accountKey")
                return reply
            }
            method == "GET" -> return Answer(404, "")
            else -> return Answer(204, "")
        }
        return Answer(200, body.toString())
    }

    private val keys by lazy { PhoneKeys(File(folder.root, "e2e"), testSeal()) }
    private fun replacing() = KeyReplacement(keys, crypto, ::server, { caughtUp.add(it) })
    private fun flows() = KeyFlows(DeviceKeys(keys, crypto, ::server), crypto, object : LinkCrypto {
        override fun pair(seed: ByteArray) = seed to seed
        override fun seal(publicKey: ByteArray, info: ByteArray, plain: ByteArray) = plain
        override fun open(secretKey: ByteArray, info: ByteArray, sealed: ByteArray) = sealed
    }, ::server)

    @Before
    fun holdingKeys() {
        keys.belongTo("me")
        val device = sha256("my device".encodeToByteArray())
        keys.saveIdentity(Identity("me", "d-me", device, device, crypto.certify(account, "me", "d-me", device), account, backupKey))
        // Met before, as catching up with their chat does.
        keys.savePin("lan", Pin(b64(lanAccount)))
    }

    private fun begin(): Replacement = (replacing().begin("me") as Begun.Ready).replacement

    private fun replace(newPassword: String = "a new password"): Replaced =
        replacing().finish("me", begin(), "the old password", newPassword, null)

    private fun backedUp(number: Long) = JSONObject().put("conversation", "c").put("number", number)
        .put("sealed", b64(sealRow(backupKey, "me", "c", number, contentKey(number))))

    private fun handedKey(number: Long, key: ByteArray): JSONObject {
        val out = sealKey(crypto.hpke, account, HandedRow("c", "me", number), key, crypto.sign(lanDevice))
        return JSONObject().put("conversation", "c").put("from", "lan").put("device", "d-lan").put("number", number)
            .put("sealed", b64(out.sealed)).put("signature", b64(out.signature))
    }

    private fun message(number: Long): JSONObject {
        val header = Header("c", "lan", "client-1", "", number, 0)
        val envelope = sealMessage(contentKey(number), header, Content.Words("hello"), crypto.sign(lanDevice))
        return JSONObject().put("id", "m1").put("seq", 1).put("clientId", "client-1").put("sender", JSONObject().put("id", "lan"))
            .put("createdAt", "2026-12-20T03:00:00+00:00").put("sealed", Envelope64(number, "d-lan", b64(envelope.ciphertext),
                b64(envelope.signature), null, 0).json())
    }

    /** The keys sent, opened under the new backup key, by number. */
    private fun carried(): Map<Long, ByteArray?> {
        val new = checkNotNull(keys.identity())
        val rows = sent.single().getJSONArray("keys")
        return (0 until rows.length()).map(rows::getJSONObject).associate {
            it.getLong("number") to openRow(new.backupKey, "me", "c", it.getLong("number"), bytes(it.getString("sealed")))
        }
    }

    // Requirement: E2E-67
    @Test
    fun what_the_backup_a_handover_and_this_phone_hold_is_all_sealed_under_the_new_key() {
        newest = 3
        backup.add(backedUp(1))
        handed.add(handedKey(2, contentKey(2)))
        keys.keep("c", 3, contentKey(3))

        assertTrue(replace() is Replaced.Done)

        val carried = carried()
        for (number in 1L..3L) assertArrayEquals(contentKey(number), carried[number])
        assertEquals(0, sent.single().getJSONArray("unreadable").length())
        assertEquals(listOf("c"), caughtUp)
        // Still here to open what was said before.
        assertArrayEquals(contentKey(3), keys.contentKey("c", 3))
    }

    // Requirement: E2E-67
    @Test
    fun a_key_that_cannot_be_opened_is_named_as_such() {
        backup.add(JSONObject().put("conversation", "c").put("number", 9).put("sealed", b64(ByteArray(60))))

        assertTrue(replace() is Replaced.Done)

        val named = sent.single().getJSONArray("unreadable")
        assertEquals(9, named.getJSONObject(0).getInt("number"))
        assertEquals(1, named.length())
    }

    // Requirement: E2E-67
    @Test
    fun a_key_handed_in_a_group_since_left_is_named_as_unreadable_and_the_replacement_goes_through() {
        // The handover stays on record after they leave; the group's keys are then not theirs to read.
        handed.add(handedKey(1, contentKey(1)).put("conversation", "left-group"))

        assertTrue(replace() is Replaced.Done)

        val named = sent.single().getJSONArray("unreadable")
        assertEquals("left-group", named.getJSONObject(0).getString("conversation"))
        assertEquals(1, named.length())
    }

    // Requirement: E2E-86
    @Test
    fun of_the_keys_handed_for_a_number_only_the_right_one_is_carried() {
        val cases = JSONObject(File("../../tests/vectors/decisions.json").readText()).getJSONArray("handedKeys")
        for (at in 0 until cases.length()) {
            val case = cases.getJSONObject(at)
            keys.wipe()
            accountKey = b64(account)
            listOf(handed, messages, sent).forEach { it.clear() }
            holdingKeys()
            newest = 1
            val kinds = case.getJSONArray("handed")
            for (kind in (0 until kinds.length()).map(kinds::getString)) handed.add(when (kind) {
                "right" -> handedKey(1, contentKey(1))
                "wrong" -> handedKey(1, sha256("no key of this chat".encodeToByteArray()))
                else -> handedKey(1, contentKey(1)).put("sealed", b64(ByteArray(80) { 7 })).put("signature", b64(ByteArray(64) { 7 }))
            })
            messages.add(message(1))

            assertTrue(replace() is Replaced.Done)

            // Whether the person ends up with the key that opens the message.
            assertEquals(case.getString("says"), case.getBoolean("kept"), carried()[1]?.contentEquals(contentKey(1)) == true)
        }
    }

    // Requirement: E2E-86
    @Test
    fun of_two_keys_handed_for_a_number_only_the_one_that_opens_a_message_is_carried() {
        newest = 1
        handed.add(handedKey(1, sha256("no key of this chat".encodeToByteArray())))
        handed.add(handedKey(1, contentKey(1)))
        messages.add(message(1))

        assertTrue(replace() is Replaced.Done)

        assertArrayEquals(contentKey(1), carried()[1])
    }

    // Requirement: E2E-68
    @Test
    fun verified_marks_and_the_persons_own_earlier_key_go_under_the_new_backup_key() {
        keys.savePeer("c", "lan")
        keptPins.add(JSONObject().put("about", "lan")
            .put("sealed", b64(sealPin(backupKey, "me", "lan", Pin(b64(lanAccount), verified = true, mark = 1, chat = "c")))))

        assertTrue(replace() is Replaced.Done)

        val new = checkNotNull(keys.identity())
        val rows = sent.single().getJSONArray("pins")
        val pins = (0 until rows.length()).map(rows::getJSONObject).associate {
            it.getString("about") to openPin(new.backupKey, "me", it.getString("about"), bytes(it.getString("sealed")))
        }
        assertEquals(true, pins.getValue("lan")?.verified)
        assertEquals(listOf(b64(account)), pins.getValue("me")?.earlier)
        assertEquals(listOf(b64(account)), keys.pin("me")?.earlier)
    }

    // Requirement: E2E-65
    @Test
    fun everything_is_new_and_the_recovery_key_is_not_sent() {
        val replacement = begin()

        assertTrue(replacing().finish("me", replacement, "the old password", "a new password", "123456") is Replaced.Done)

        val request = sent.single()
        assertEquals(b64(account), request.getString("replaces"))
        assertEquals("a new password", request.getString("newPassword"))
        assertEquals("123456", request.getString("code"))
        val new = checkNotNull(keys.identity())
        assertTrue(!new.accountSecret.contentEquals(account) && !new.backupKey.contentEquals(backupKey) && new.deviceId != "d-me")
        assertEquals(new.deviceId, request.getJSONObject("device").getString("id"))
        assertTrue(replacement.new.recoveryKey !in request.toString())
    }

    // Requirement: E2E-65
    @Test
    fun with_the_answer_lost_the_next_look_finds_the_server_has_the_new_keys_and_takes_them() {
        keys.keep("c", 1, contentKey(1))
        newest = 1
        reply = Answer(0, "")

        assertEquals("network", (replace() as Replaced.Failed).failure.code)
        assertEquals("d-me", keys.identity()?.deviceId)
        flows().state("me")

        assertEquals(sent.single().getJSONObject("device").getString("id"), keys.identity()?.deviceId)
        assertArrayEquals(contentKey(1), keys.contentKey("c", 1))
    }

    // Requirement: E2E-24
    @Test
    fun one_that_never_arrived_is_said_as_a_key_not_in_use_and_the_old_keys_stay() {
        takes = false
        reply = Answer(0, "")
        replace()

        assertEquals(KeyState.Unused, flows().state("me"))
        flows().discard()

        assertNull(keys.next())
        assertEquals("d-me", keys.identity()?.deviceId)
    }

    // Requirement: E2E-65
    @Test
    fun a_refusal_keeps_nothing_and_the_same_new_keys_go_with_the_next_try() {
        takes = false
        reply = Answer(400, """{"error":"wrong_password"}""")
        val replacement = begin()

        replacing().finish("me", replacement, "wrong", "a new password", null)
        assertNull(keys.next())
        reply = Answer(204, "")
        replacing().finish("me", replacement, "right", "a new password", null)

        assertEquals(sent[0].getString("accountKey"), sent[1].getString("accountKey"))
        assertEquals(sent[0].getString("wrappedKey"), sent[1].getString("wrappedKey"))
    }

    // Requirement: E2E-65, E2E-24
    @Test
    fun keys_replaced_elsewhere_meanwhile_are_not_replaced_over() {
        takes = false
        reply = Answer(409, """{"error":"keys_changed"}""")

        assertEquals(Replaced.Unused, replace())
        assertNull(keys.next())
        assertEquals("d-me", keys.identity()?.deviceId)
    }

    // Requirement: E2E-18
    @Test
    fun a_recovery_key_typed_as_the_new_password_is_not_sent() {
        val done = replace(newPassword = newRecoveryKey())

        assertEquals("recovery_key", (done as Replaced.Failed).failure.code)
        assertTrue(sent.isEmpty())
    }

    // Requirement: E2E-64
    @Test
    fun a_phone_with_no_keys_has_nothing_to_replace_them_from() {
        keys.wipe()

        assertEquals("no_keys", (replacing().begin("me") as Begun.Failed).failure.code)
    }
}

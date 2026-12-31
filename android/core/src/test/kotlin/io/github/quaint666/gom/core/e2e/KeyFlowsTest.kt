package io.github.quaint666.gom.core.e2e

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.testSeal
import java.io.File
import java.util.Base64
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

// Made by the web's own steps (`keys/crypto.ts`): the recovery key of bytes 0 to 39, a backup key of 2s and an account key of 1s.
private const val KEY = "000G-40R4-0M30-E209-185G-R38E-1W81-24GK-2GAH-C5RR-34D1-P70X-3RFJ-0892-4CJ2-A9H7"
private const val WRAPPED = "AwMDAwMDAwMDAwMDNyMcX5ak60kSJ/39poqGtOgoSojB3hWlc7M17FS+xXWiIOAeKWYusn+KfAXBc+AA"
private const val DATA = "BAQEBAQEBAQEBAQEf26nLMR6vHj8PbSPwy1t7X7L+/Ogaso+/INpnIn6WJxw/2dkjzJDHEyI93CiH72s4+tc97hVQLFpdHTVaQe9ljttE55p0HJpe0utr09cWzCMgmKVF4DjSn7dxL+Ovz2UfUmEqw=="

class KeyFlowsTest {
    @get:Rule val folder = TemporaryFolder()
    private val keys by lazy { PhoneKeys(File(folder.root, "e2e"), testSeal()) }

    private val account = ByteArray(32) { 1 }
    private val backupKey = ByteArray(32) { 2 }

    /** Stands in for the MLS library: a public half that says whose it is. */
    private val crypto = object : DeviceCrypto {
        override fun publicKey(secret: ByteArray) = secret.map { (it + 100).toByte() }.toByteArray()
        override fun certify(accountSecret: ByteArray, userId: String, deviceId: String, devicePublic: ByteArray) =
            "certificate".encodeToByteArray()
        override fun newPackage(identity: Identity) = HeldPackage(ByteArray(1), ByteArray(1))
        override fun fitsGroups(published: ByteArray) = true
    }

    /** "Sealed" in the open: what HPKE does is the Rust library's to test. */
    private val link = object : LinkCrypto {
        override fun pair(seed: ByteArray) = seed to seed
        override fun seal(publicKey: ByteArray, info: ByteArray, plain: ByteArray) = plain
        override fun open(secretKey: ByteArray, info: ByteArray, sealed: ByteArray) = sealed
    }

    private val sent = mutableListOf<Pair<String, String>>()
    private val answers = mutableMapOf<String, Answer>()

    private val send = { method: String, path: String, json: String? ->
        sent.add("$method $path" to json.orEmpty())
        answers["$method ${path.substringBefore('?')}"] ?: Answer(204, "")
    }

    private val flows by lazy { KeyFlows(DeviceKeys(keys, crypto, send), crypto, link, send) }

    private fun encode(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)

    private fun serverHolds(accountKey: ByteArray = crypto.publicKey(account), device: String = "known") {
        val backup = JSONObject().put("wrappedKey", WRAPPED).put("data", DATA).put("version", 1)
        answers["GET /api/keys"] = Answer(200, JSONObject().put("accountKey", encode(accountKey)).put("backup", backup)
            .put("device", device).toString())
    }

    private fun serverHoldsNothing() {
        answers["GET /api/keys"] = Answer(200, """{"accountKey":null,"backup":null,"device":"unknown"}""")
    }

    private fun writes() = sent.filter { !it.first.startsWith("GET") }

    // no requirement: the web's bytes, so that a key saved in a browser opens here
    @Test
    fun the_webs_backup_opens_with_the_key_as_typed_in_any_case_and_without_dashes() {
        val recovery = checkNotNull(parseRecoveryKey(KEY.lowercase().replace("-", " ")))

        val opened = checkNotNull(openBackup(recovery, "u1", Backup(Base64.getDecoder().decode(WRAPPED), Base64.getDecoder().decode(DATA))))

        assertArrayEquals(account, opened.accountSecret)
        assertArrayEquals(backupKey, opened.backupKey)
        assertNull(openBackup(recovery, "u2", Backup(Base64.getDecoder().decode(WRAPPED), Base64.getDecoder().decode(DATA))))
        assertEquals(KEY, newRecoveryKey { n -> ByteArray(n) { it.toByte() } })
    }

    // Requirement: E2E-14
    @Test
    fun a_wrong_key_changes_nothing_and_the_right_one_gives_the_phone_the_keys() {
        serverHolds()

        assertEquals(KeyDone.Wrong, flows.restore("u1", KEY.dropLast(1) + "8"))
        assertEquals(emptyList<Pair<String, String>>(), writes())
        assertEquals(KeyState.Enter, flows.state("u1"))

        assertEquals(KeyDone.Done, flows.restore("u1", KEY))

        assertArrayEquals(account, keys.identity()?.accountSecret)
        assertEquals("PUT /api/keys/devices/${keys.identity()?.deviceId}", writes().single().first)
        assertEquals(KeyState.Ready, flows.state("u1"))
    }

    // Requirement: E2E-25
    @Test
    fun keys_the_server_no_longer_matches_are_kept_and_not_used() {
        serverHolds()
        flows.restore("u1", KEY)
        serverHolds(accountKey = ByteArray(32) { 9 })

        assertEquals(KeyState.Enter, flows.state("u1"))
        assertNotNull(keys.identity())
    }

    // no requirement: the web's setup, which the server takes as the same one when it is sent again after a lost answer
    @Test
    fun a_setup_sent_again_sends_the_same_bytes_and_keeps_the_device_only_once_taken() {
        serverHoldsNothing()
        assertEquals(KeyState.Setup, flows.state("u1"))
        val new = flows.newKey("u1")
        answers["PUT /api/keys"] = Answer(0, "")

        assertTrue(flows.setUp(new) is KeyDone.Failed)
        assertNull(keys.identity())
        answers["PUT /api/keys"] = Answer(204, "")

        assertEquals(KeyDone.Done, flows.setUp(new))
        assertEquals(writes()[0].second, writes()[1].second)
        assertEquals(new.identity.deviceId, keys.identity()?.deviceId)
        assertTrue(!writes()[1].second.contains(new.recoveryKey))
    }

    // Requirement: E2E-24
    @Test
    fun a_saved_key_that_is_not_taken_is_not_in_use() {
        answers["PUT /api/keys"] = Answer(409, """{"error":"keys_exist"}""")

        assertEquals(KeyDone.Unused, flows.setUp(flows.newKey("u1")))
        assertNull(keys.identity())
    }

    // Requirement: E2E-18
    @Test
    fun a_recovery_key_typed_as_the_password_is_not_sent() {
        val done = flows.startOver(flows.newKey("u1"), "old", KEY)

        assertEquals("recovery_key", (done as KeyDone.Failed).failure.code)
        assertEquals(emptyList<Pair<String, String>>(), writes())
    }

    // Requirement: E2E-17
    @Test
    fun a_typed_key_is_checked_without_changing_anything() {
        serverHolds()

        assertEquals(true, flows.check("u1", KEY))
        assertEquals(false, flows.check("u1", KEY.dropLast(1) + "8"))
        assertEquals(emptyList<Pair<String, String>>(), writes())
    }

    // Requirement: E2E-22
    @Test
    fun keys_from_another_device_that_are_not_the_persons_are_refused() {
        serverHolds()
        answers["POST /api/keys/link"] = Answer(200, """{"id":"11111111-1111-1111-1111-111111111111","seconds":120}""")
        val waiting = checkNotNull(flows.openLink())
        answers["GET /api/keys/link/${waiting.id}"] = Answer(200, """{"sealed":null}""")
        assertEquals(Received.Waiting, flows.take("u1", waiting))
        answers["GET /api/keys/link/${waiting.id}"] = Answer(200, """{"sealed":"${encode(ByteArray(64) { 5 })}"}""")

        assertEquals(Received.Mismatch, flows.take("u1", waiting))
        assertNull(keys.identity())
    }

    private val request = "11111111-2222-4333-8444-555555555555"
    private val secret = ByteArray(32) { 7 }
    private val shown = "GOM LINK 2 $request ${Base64.getUrlEncoder().withoutPadding().encodeToString(secret)}"

    /** The stamp as the design words it, made here on its own. */
    private fun stamp(with: ByteArray, label: String, person: String, id: String, vararg parts: ByteArray): ByteArray {
        val mac = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(with, "HmacSHA256")) }
        mac.update("$label\n$person\n$id\n".encodeToByteArray())
        parts.forEach(mac::update)
        return mac.doFinal()
    }

    /** The phone's public key and stamp, as sent. */
    private fun asked() = Base64.getDecoder()
        .decode(JSONObject(sent.last { it.first == "PUT /api/keys/link/$request/ask" }.second).getString("ask"))

    // no requirement: what the computer checks (E2E-122), and the secret stays in the code as the web keeps it (E2E-121)
    @Test
    fun a_scanned_computers_code_sends_a_stamped_public_key_and_never_the_secret() {
        assertEquals(LinkAsked.Other, flows.ask("u1", "https://example.com"))
        assertEquals(LinkAsked.Other, flows.ask("u1", "GOM LINK 1 $request ${"A".repeat(43)}"))
        assertEquals(emptyList<Pair<String, String>>(), sent)

        assertTrue(flows.ask("u1", shown) is LinkAsked.Sent)

        val ask = asked()
        assertEquals(64, ask.size)
        assertArrayEquals(stamp(secret, "gom/link/ask/v1", "u1", request, ask.copyOf(32)), ask.copyOfRange(32, 64))
        val everything = sent.joinToString()
        assertTrue(encode(secret) !in everything && shown.substringAfterLast(' ') !in everything)
    }

    // no requirement: the web's bytes (`link-shown.test.tsx` expects the same), so that a phone's stamp fits in a browser
    @Test
    fun stamps_as_the_web_does() {
        val phone = KeyFlows(DeviceKeys(keys, crypto, send), crypto, link, send) { n -> ByteArray(n) { 3 } }

        assertTrue(phone.ask("u1", shown) is LinkAsked.Sent)

        assertEquals("d682572c02c54ee2998f18dda91f58538fea6c9a636d3edb8b532abc5301c7ca",
            asked().copyOfRange(32, 64).joinToString("") { "%02x".format(it) })
    }

    // Requirement: E2E-123
    @Test
    fun keys_stamped_with_the_codes_secret_are_taken() {
        serverHolds()
        val waiting = (flows.ask("u1", shown) as LinkAsked.Sent).waiting
        val sealed = account + backupKey
        val answer = sealed + stamp(secret, "gom/link/answer/v1", "u1", request, asked().copyOf(32), sealed)
        answers["GET /api/keys/link/$request"] = Answer(200, """{"sealed":"${encode(answer)}"}""")

        assertEquals(Received.Done, flows.take("u1", waiting))
        assertArrayEquals(account, keys.identity()?.accountSecret)
    }

    // Requirement: E2E-123
    @Test
    fun keys_stamped_wrongly_or_not_at_all_are_refused() {
        serverHolds()
        val sealed = account + backupKey
        val wrongs: List<(ByteArray) -> ByteArray> = listOf(
            { _ -> sealed },
            { public -> sealed + stamp(ByteArray(32) { 8 }, "gom/link/answer/v1", "u1", request, public, sealed) },
            { public -> sealed + stamp(secret, "gom/link/answer/v1", "u2", request, public, sealed) },
            { public -> sealed + stamp(secret, "gom/link/ask/v1", "u1", request, public, sealed) },
            { _ -> sealed + stamp(secret, "gom/link/answer/v1", "u1", request, ByteArray(32), sealed) },
        )
        for (wrong in wrongs) {
            val waiting = (flows.ask("u1", shown) as LinkAsked.Sent).waiting
            answers["GET /api/keys/link/$request"] = Answer(200, """{"sealed":"${encode(wrong(asked().copyOf(32)))}"}""")

            assertEquals(Received.Mismatch, flows.take("u1", waiting))
            assertNull(keys.identity())
        }
    }

    // no requirement: what the phone is told when the server takes another scanner's first
    @Test
    fun a_code_another_device_scanned_first_is_gone() {
        answers["PUT /api/keys/link/$request/ask"] = Answer(404, """{"error":"link_gone"}""")

        assertEquals(LinkAsked.Gone, flows.ask("u1", shown))
    }

    // Requirement: E2E-21
    @Test
    fun a_scanned_code_sends_nothing_until_it_is_given_the_keys() {
        serverHolds()
        flows.restore("u1", KEY)
        answers["POST /api/keys/link"] = Answer(200, """{"id":"11111111-1111-1111-1111-111111111111","seconds":120}""")
        val code = checkNotNull(flows.openLink()).code
        answers["GET /api/keys/link/11111111-1111-1111-1111-111111111111/device"] = Answer(200, """{"device":"Firefox"}""")
        sent.clear()

        assertEquals(Scanned.Other, flows.scanned("https://example.com"))
        val offer = (flows.scanned(code) as Scanned.Found).offer
        assertEquals("Firefox", offer.device)
        assertEquals(emptyList<Pair<String, String>>(), writes())

        assertEquals(KeyDone.Done, flows.give("u1", offer))
        val body = JSONObject(writes().single().second)
        assertArrayEquals(account + backupKey, Base64.getDecoder().decode(body.getString("sealed")))
    }
}

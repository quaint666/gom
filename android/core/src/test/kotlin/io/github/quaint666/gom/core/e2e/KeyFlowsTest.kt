package io.github.quaint666.gom.core.e2e

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.testSeal
import java.io.File
import java.util.Base64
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

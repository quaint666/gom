package io.github.quaint666.gom.core.e2e

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.testSeal
import java.io.File
import java.util.Base64
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private const val DAY = 24L * 60 * 60 * 1000

/** This device's keys and its key package, against a server and a library of the test's own. */
class DeviceKeysTest {
    @get:Rule val folder = TemporaryFolder()
    private val seal = testSeal()
    private val keys by lazy { PhoneKeys(File(folder.root, "e2e"), seal) }

    private var now = 1_000_000L
    private var made = 0
    private val unfit = mutableSetOf<String>()
    private val crypto = object : DeviceCrypto {
        override fun publicKey(secret: ByteArray) = "public of ".encodeToByteArray() + secret
        override fun certify(accountSecret: ByteArray, userId: String, deviceId: String, devicePublic: ByteArray) =
            "certificate".encodeToByteArray()
        override fun newPackage(identity: Identity) = (++made).let {
            HeldPackage("package $it".encodeToByteArray(), "half $it".encodeToByteArray())
        }
        override fun fitsGroups(published: ByteArray) = published.decodeToString() !in unfit
    }

    private val sent = mutableListOf<Triple<String, String, JSONObject>>()
    private var answer = Answer(204, "")

    private val devices by lazy {
        DeviceKeys(keys, crypto, { method, path, json -> sent.add(Triple(method, path, JSONObject(json!!))); answer }, { now })
    }

    private val account = ByteArray(32) { 1 }

    private fun adopt() = devices.adopt("u1", account, ByteArray(32) { 2 })

    private fun identity() = checkNotNull(devices.identity("u1"))

    private fun published() = sent.filter { it.second == "/api/keys/package" }
        .map { Base64.getDecoder().decode(it.third.getString("keyPackage")).decodeToString() }

    // no requirement: the shape of the server's request (src/Gom.Web/Keys/KeyEndpoints.cs)
    @Test
    fun a_device_that_takes_the_keys_keeps_them_and_tells_the_server() {
        assertTrue(adopt().ok)

        val (method, path, body) = sent.single()
        assertEquals("PUT /api/keys/devices/${identity().deviceId}", "$method $path")
        assertEquals(setOf("accountKey", "publicKey", "certificate"), body.keys().asSequence().toSet())
        assertEquals(32, identity().deviceSecret.size)
    }

    // no requirement: one device for a session is the server's to hold (E2E-33); this is the lost answer of the web's `adopt`
    @Test
    fun after_a_lost_answer_the_same_device_joins_again() {
        answer = Answer(0, "")
        adopt()
        answer = Answer(204, "")

        adopt()

        assertEquals(sent[0].second, sent[1].second)
    }

    // Requirement: E2E-15
    @Test
    fun a_removed_device_wipes_its_keys() {
        answer = Answer(409, """{"error":"device_removed"}""")

        assertFalse(adopt().ok)

        assertNull(devices.identity("u1"))
    }

    // no requirement: what was kept of another account key's chats is not carried into new keys (the web's `adopt`)
    @Test
    fun taking_other_keys_than_those_held_drops_what_was_kept_of_the_chats() {
        adopt()
        keys.keep("c", 1, ByteArray(32) { 9 })

        adopt()
        assertTrue(keys.contentKey("c", 1) != null)

        devices.adopt("u1", ByteArray(32) { 3 }, ByteArray(32) { 2 })
        assertNull(keys.contentKey("c", 1))
    }

    // Requirement: E2E-71
    @Test
    fun a_key_package_is_published_and_kept_for_a_week_then_renewed() {
        adopt()
        devices.publishPackage(identity())
        now += 7 * DAY
        devices.publishPackage(identity())
        now += 1

        val renewed = devices.publishPackage(identity())

        assertEquals(listOf("package 1", "package 1", "package 2"), published())
        assertEquals(listOf("half 2", "half 1"), renewed.held.map { it.secret.decodeToString() })
        assertTrue(renewed.published)
    }

    // Requirement: E2E-71
    @Test
    fun a_package_the_server_did_not_take_is_kept_and_sent_again() {
        adopt()
        answer = Answer(0, "")

        assertFalse(devices.publishPackage(identity()).published)
        answer = Answer(204, "")

        assertTrue(devices.publishPackage(identity()).published)
        assertEquals(listOf("package 1", "package 1"), published())
    }

    // Requirement: E2E-71
    @Test
    fun one_that_cannot_be_used_is_replaced_at_once_and_old_halves_go_after_their_lifetime() {
        adopt()
        devices.publishPackage(identity())
        unfit.add("package 1")
        devices.publishPackage(identity())
        now += 83 * DAY

        val later = devices.publishPackage(identity())

        assertEquals(listOf("package 1", "package 2", "package 3"), published())
        assertEquals(listOf("half 3"), later.held.map { it.secret.decodeToString() })
    }
}

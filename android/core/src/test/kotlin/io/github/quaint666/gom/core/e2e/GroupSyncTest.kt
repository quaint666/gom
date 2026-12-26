package io.github.quaint666.gom.core.e2e

import java.util.Base64
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Bringing a device up to a group's keys, against a server and an MLS library of the test's own: a device's id is its person and a
 * number, and a group is its number, its devices and whom it lists from which number.
 */
class GroupSyncTest {
    private fun base64(text: String) = Base64.getEncoder().encodeToString(text.encodeToByteArray())

    private val verify: Verify = { key, message, signature -> signature.contentEquals(sha256(key + message)) }

    private fun leaf(device: String): Leaf {
        val person = device.substringBefore('-')
        val vouched = "gom/device/v1\n$person\n$device\n${base64(device)}".encodeToByteArray()
        return Leaf(person, device, device.encodeToByteArray(), sha256("$person-key".encodeToByteArray() + vouched))
    }

    private fun device(id: String, wanted: Boolean = true) =
        PublicDevice(id, id.encodeToByteArray(), leaf(id).certificate, true, id.encodeToByteArray(), wanted)

    private fun person(id: String, vararg devices: PublicDevice) = ChatPerson(id, base64("$id-key"), emptyList(), devices.toList())

    private fun state(number: Long, devices: List<String>, list: Map<String, Long>) =
        "$number;${devices.joinToString(",")};${list.entries.joinToString(",") { "${it.key}:${it.value}" }}".encodeToByteArray()

    private fun parts(state: ByteArray) = state.decodeToString().split(';')
    private fun devices(state: ByteArray) = parts(state)[1].split(',')
    private fun listed(state: ByteArray) = KeyList(0, parts(state)[2].split(',').associate {
        it.substringBefore(':') to ListEntry(base64("${it.substringBefore(':')}-key"), it.substringAfter(':').toLong())
    })

    private inner class Mls : ChatMls {
        override val suite = 16
        override fun create(chat: MlsChat): ByteArray = throw MlsRefused()
        override fun join(chat: MlsChat, info: ByteArray, floor: Long, before: Held?) = MlsJoined(
            state(keyNumber(info) + 1, devices(info) + "me-1", listed(info).people.mapValues { it.value.first }), "join".encodeToByteArray())
        override fun welcomed(chat: MlsChat, welcome: ByteArray, held: HeldPackage, floor: Long, before: Held?): ByteArray =
            throw MlsRefused()
        override fun apply(state: ByteArray, chat: MlsChat, commit: ByteArray) = commit
        override fun step(state: ByteArray, chat: MlsChat, remove: List<Long>, add: List<ByteArray>, list: KeyList?): MlsStep {
            val next = devices(state).filterIndexed { at, _ -> at.toLong() !in remove } + add.map { it.decodeToString() }
            val entries = (list ?: listed(state)).people.mapValues { it.value.first }
            return MlsStep(state(keyNumber(state) + 1, next, entries), "step".encodeToByteArray(), null)
        }
        override fun list(state: ByteArray) = listed(state)
        override fun infoList(chat: String, info: ByteArray) = listed(info)
        override fun active(state: ByteArray) = true
        override fun keyNumber(state: ByteArray) = parts(state)[0].toLong()
        override fun contentKey(state: ByteArray) = "key ${keyNumber(state)}".encodeToByteArray()
        override fun groupInfo(state: ByteArray) = state
        override fun members(state: ByteArray) = devices(state).mapIndexed { at, id -> MlsMember(at.toLong(), leaf(id)) }
        override fun packageLeaf(published: ByteArray) = leaf(published.decodeToString())
    }

    private inner class Server : KeyServer {
        var people = listOf(person("me", device("me-1")), person("lan", device("lan-1")))
        var number = 2L
        var info = state(2, listOf("lan-1"), mapOf("me" to 1L, "lan" to 1L))
        val sent = mutableListOf<NewStep>()

        override fun read(chat: String, after: Long) = ServerChat(16, number, info, emptyList(), null, people, null)

        override fun step(chat: String, number: Long, step: NewStep): StepAnswer {
            sent.add(step)
            this.number = number
            info = step.groupInfo
            return StepAnswer.TAKEN
        }
    }

    private class Store : ChatKeyStore {
        val states = mutableMapOf<String, ByteArray>()
        val pins = mutableMapOf<String, Pin>()
        override fun state(chat: String) = states[chat]
        override fun saveState(chat: String, state: ByteArray) { states[chat] = state }
        override fun keep(chat: String, number: Long, key: ByteArray) {}
        override fun pin(userId: String) = pins[userId]
        override fun savePin(userId: String, pin: Pin) { pins[userId] = pin }
        override fun peer(chat: String): String? = null
        override fun savePeer(chat: String, userId: String) {}
    }

    private val server = Server()
    private val store = Store()

    private fun sync(vararg letIn: String) =
        ChatSync(server, store, Mls(), OwnDevice("me", "me-1", "me-1".encodeToByteArray(), leaf("me-1").certificate), verify)
            .sync("g", emptyList(), group = true, letIn = letIn.toList())

    /** This device already holds the group's newest keys. */
    private fun inGroup(list: Map<String, Long> = mapOf("me" to 1L, "lan" to 1L), devices: List<String> = listOf("me-1", "lan-1")) {
        server.info = state(2, devices, list)
        store.states["g"] = server.info
    }

    // Requirement: E2E-84
    @Test
    fun a_device_whose_person_is_not_listed_waits_and_sends_no_step() {
        server.info = state(2, listOf("lan-1"), mapOf("lan" to 1L))

        assertEquals(Sync.Why.UNLISTED, (sync() as Sync.Waiting).why)
        assertTrue(server.sent.isEmpty())
    }

    // Requirement: E2E-87
    @Test
    fun a_device_past_the_limit_says_so_and_does_not_join() {
        server.people = listOf(person("me", device("me-1", wanted = false)), person("lan", device("lan-1")))

        assertEquals(Sync.Why.DEVICES, (sync() as Sync.Waiting).why)
        assertTrue(server.sent.isEmpty())
    }

    // no requirement: joining a group that lists this device's person is the design's (docs/encryption.md §4)
    @Test
    fun a_listed_person_adds_their_new_device() {
        assertEquals(3L, (sync() as Sync.Ready).number)
        assertEquals(listOf("me", "lan"), server.sent.single().people)
        assertEquals(listOf("lan-1", "me-1"), server.sent.single().devices)
    }

    // Requirement: E2E-83
    @Test
    fun someone_not_listed_gets_no_key_until_a_member_lets_them_in() {
        inGroup()
        server.people += person("an", device("an-1"))

        val before = sync() as Sync.Ready
        assertEquals(2L, before.number)
        assertNull(before.list?.people?.get("an"))
        assertTrue(server.sent.isEmpty())

        val after = sync("an") as Sync.Ready
        assertEquals(ListEntry(base64("an-key"), 3), after.list?.people?.get("an"))
        assertEquals(listOf("me-1", "lan-1", "an-1"), server.sent.single().devices)
    }

    // Requirement: E2E-85
    @Test
    fun someone_gone_is_taken_off_the_list_and_their_devices_out_in_one_step() {
        inGroup(mapOf("me" to 1L, "lan" to 1L, "an" to 1L), listOf("me-1", "lan-1", "an-1"))

        assertEquals(3L, (sync() as Sync.Ready).number)
        assertEquals(listOf("me", "lan"), server.sent.single().people)
        assertEquals(listOf("me-1", "lan-1"), server.sent.single().devices)
    }

    // no requirement: making a group's first keys is not done by this app yet
    @Test
    fun a_group_without_keys_gets_none_from_this_device() {
        val none = object : KeyServer by server {
            override fun read(chat: String, after: Long) = ServerChat(null, 0, null, emptyList(), null, server.people, null)
        }
        val result = ChatSync(none, store, Mls(), OwnDevice("me", "me-1", "me-1".encodeToByteArray(), leaf("me-1").certificate),
            verify).sync("g", emptyList(), group = true)

        assertEquals(Sync.Refused, result)
        assertTrue(server.sent.isEmpty())
    }
}

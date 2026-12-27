package io.github.quaint666.gom.core.e2e

import java.util.Base64
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Bringing a device up to a one-to-one chat's keys, against a server and an MLS library of the test's own: a device's id is
 * its person and a number, and a group is its number and its devices.
 */
class ChatSyncTest {
    private fun base64(text: String) = Base64.getEncoder().encodeToString(text.encodeToByteArray())

    private val verify: Verify = { key, message, signature -> signature.contentEquals(sha256(key + message)) }

    private fun certificate(person: String, device: String, accountKey: String = "$person-key") =
        sha256(accountKey.encodeToByteArray() + "gom/device/v1\n$person\n$device\n${base64(device)}".encodeToByteArray())

    private fun leaf(device: String, accountKey: String? = null): Leaf {
        val person = device.substringBefore('-')
        return Leaf(person, device, device.encodeToByteArray(), certificate(person, device, accountKey ?: "$person-key"))
    }

    private fun device(id: String, live: Boolean = true, away: Boolean = true, accountKey: String? = null) =
        PublicDevice(id, id.encodeToByteArray(), leaf(id, accountKey).certificate, live, if (away) published(id, accountKey) else null)

    /** A key package of the test's own: the device, and the account key that certified it where that is not its person's. */
    private fun published(id: String, accountKey: String?) = listOfNotNull(id, accountKey).joinToString("|").encodeToByteArray()

    private fun person(id: String, vararg devices: PublicDevice, key: String = "$id-key") =
        ChatPerson(id, base64(key), emptyList(), devices.toList())

    private fun group(number: Long, vararg devices: String, active: Boolean = true) =
        "$number;${devices.joinToString(",")};$active".encodeToByteArray()

    private fun parts(state: ByteArray) = state.decodeToString().split(';')
    private fun devices(state: ByteArray) = parts(state)[1].split(',').filter { it.isNotEmpty() }
    private fun numberOf(state: ByteArray) = parts(state)[0].toLong()

    private inner class Mls : ChatMls {
        override val suite = 16
        override fun create(chat: MlsChat, list: KeyList?) = group((list?.base ?: 0) + 1, "me-1")
        override fun join(chat: MlsChat, info: ByteArray, floor: Long, before: Held?) =
            MlsJoined(group(numberOf(info) + 1, *(devices(info) + "me-1").toTypedArray()), "join".encodeToByteArray())
        override fun welcomed(chat: MlsChat, welcome: ByteArray, held: HeldPackage, floor: Long, before: Held?): ByteArray =
            throw MlsRefused()
        override fun apply(state: ByteArray, chat: MlsChat, commit: ByteArray) = MlsApplied(commit, "lan")
        override fun step(state: ByteArray, chat: MlsChat, remove: List<Long>, add: List<ByteArray>, list: KeyList?): MlsStep {
            val added = add.map { it.decodeToString().substringBefore('|') }
            if ("lan-bad" in added) throw MlsRefused()
            val next = devices(state).filterIndexed { at, _ -> at.toLong() !in remove } + added
            return MlsStep(group(numberOf(state) + 1, *next.toTypedArray()), "step".encodeToByteArray(),
                if (added.isEmpty()) null else "welcome".encodeToByteArray())
        }
        override fun list(state: ByteArray): KeyList? = null
        override fun infoList(chat: String, info: ByteArray): KeyList? = null
        override fun active(state: ByteArray) = parts(state)[2] == "true"
        override fun keyNumber(state: ByteArray) = numberOf(state)
        override fun contentKey(state: ByteArray) = "key ${numberOf(state)}".encodeToByteArray()
        override fun groupInfo(state: ByteArray) = state
        override fun members(state: ByteArray) = devices(state).mapIndexed { at, id -> MlsMember(at.toLong(), leaf(id)) }
        override fun packageLeaf(published: ByteArray) = published.decodeToString().split('|').let { leaf(it[0], it.getOrNull(1)) }
    }

    private inner class Server : KeyServer {
        var people = listOf(person("me", device("me-1", away = false)), person("lan", device("lan-1")))
        var number = 0L
        var info: ByteArray? = null
        var answer = StepAnswer.TAKEN
        var down = false
        /** Another device's group, taken just before this one's first step. */
        var winner: ByteArray? = null
        val sent = mutableListOf<NewStep>()

        override fun read(chat: String, after: Long) =
            if (down) null else ServerChat(if (number == 0L) null else 16, number, info, emptyList(), null, people, null)

        override fun step(chat: String, number: Long, step: NewStep): StepAnswer {
            winner?.let {
                winner = null
                this.number = numberOf(it)
                info = it
                return StepAnswer.LOST
            }
            if (answer != StepAnswer.TAKEN) return answer
            sent.add(step)
            this.number = number
            info = step.groupInfo
            return StepAnswer.TAKEN
        }
    }

    private class Store : ChatKeyStore {
        val states = mutableMapOf<String, ByteArray>()
        val keys = mutableMapOf<Long, String>()
        val pins = mutableMapOf<String, Pin>()
        val peers = mutableMapOf<String, String>()
        override fun state(chat: String) = states[chat]
        override fun saveState(chat: String, state: ByteArray) { states[chat] = state }
        override fun keep(chat: String, number: Long, key: ByteArray) { keys[number] = key.decodeToString() }
        override fun pin(userId: String) = pins[userId]
        override fun savePin(userId: String, pin: Pin) { pins[userId] = pin }
        override fun peer(chat: String) = peers[chat]
        override fun savePeer(chat: String, userId: String) { peers[chat] = userId }
    }

    private val server = Server()
    private val store = Store()

    private fun sync() = ChatSync(server, store, Mls(), OwnDevice("me", "me-1", "me-1".encodeToByteArray(), leaf("me-1").certificate),
        verify).sync("c", listOf(HeldPackage("me-1".encodeToByteArray(), "secret".encodeToByteArray())))

    private fun sentDevices() = server.sent.map { it.devices }

    // Requirement: E2E-50
    @Test
    fun the_first_to_write_makes_the_keys_and_adds_the_friends_device_that_is_away() {
        val ready = sync() as Sync.Ready

        assertEquals(2L, ready.number)
        assertEquals("key 2", ready.key.decodeToString())
        assertEquals(listOf(listOf("me-1"), listOf("me-1", "lan-1")), sentDevices())
        assertEquals(listOf("lan-1"), server.sent.last().added)
    }

    // no requirement: that state is kept only after the server has taken a step is the design's (docs/encryption.md §4)
    @Test
    fun a_step_the_server_does_not_take_leaves_nothing_kept() {
        server.answer = StepAnswer.FAILED

        assertEquals(Sync.NoAnswer, sync())
        assertNull(store.states["c"])
        assertTrue(store.keys.isEmpty())
    }

    // no requirement: joining the group of the device that was first is the design's (docs/encryption.md §4)
    @Test
    fun when_another_device_was_first_its_group_is_joined() {
        server.winner = group(1, "lan-1")

        assertEquals(2L, (sync() as Sync.Ready).number)
        assertEquals(listOf(listOf("lan-1", "me-1")), sentDevices())
        assertEquals(mapOf(2L to "key 2"), store.keys)
    }

    // Requirement: E2E-70
    @Test
    fun a_third_person_in_a_one_to_one_chat_is_not_believed() {
        server.people = server.people + person("eve", device("eve-1"))

        assertEquals(Sync.Refused, sync())
        assertTrue(server.sent.isEmpty())
        assertTrue(store.pins.isEmpty())
    }

    // Requirement: E2E-70
    @Test
    fun someone_other_than_the_one_first_seen_is_not_believed() {
        store.peers["c"] = "lan"
        server.people = listOf(server.people.first(), person("eve", device("eve-1")))

        assertEquals(Sync.Refused, sync())
        assertTrue(server.sent.isEmpty())
    }

    // Requirement: E2E-45
    @Test
    fun a_friends_changed_key_is_taken_and_said() {
        store.pins["lan"] = Pin(base64("lan-old"))

        assertEquals(listOf("lan"), (sync() as Sync.Ready).changed)
        assertEquals(base64("lan-key"), store.pins["lan"]?.key)
    }

    // Requirement: E2E-45
    @Test
    fun nothing_is_made_or_sent_while_a_verified_friends_changed_key_waits() {
        store.pins["lan"] = Pin(base64("lan-old"), verified = true)

        assertEquals(listOf("lan"), (sync() as Sync.Blocked).people)
        assertTrue(server.sent.isEmpty())
        assertEquals(base64("lan-old"), store.pins["lan"]?.key)
    }

    // Requirement: E2E-69
    @Test
    fun a_key_that_was_already_replaced_waits_for_approval() {
        store.pins["lan"] = Pin(base64("lan-new"), earlier = listOf(base64("lan-key")))

        assertTrue(sync() is Sync.Blocked)
        assertTrue(server.sent.isEmpty())
    }

    // Requirement: E2E-46
    @Test
    fun a_removed_device_is_taken_out_before_anything_is_sealed() {
        server.people = listOf(server.people.first(), person("lan", device("lan-1", away = false), device("lan-2", live = false)))
        store.states["c"] = group(2, "me-1", "lan-1", "lan-2")
        server.number = 2

        assertEquals(3L, (sync() as Sync.Ready).number)
        assertEquals(listOf(listOf("me-1", "lan-1")), sentDevices())
    }

    // Requirement: E2E-44
    @Test
    fun a_device_not_certified_by_its_persons_key_is_not_added() {
        server.people = listOf(server.people.first(), person("lan", device("lan-1"), device("lan-2", accountKey = "server-key")))

        assertTrue(sync() is Sync.Ready)
        assertEquals(listOf("me-1", "lan-1"), server.sent.last().devices)
        assertEquals(listOf("lan-2"), server.sent.last().unusable)
    }

    // Requirement: E2E-71
    @Test
    fun a_key_package_that_is_no_good_does_not_stop_the_others() {
        server.people = listOf(server.people.first(), person("lan", device("lan-bad"), device("lan-1")))

        assertTrue(sync() is Sync.Ready)
        assertEquals(listOf("me-1", "lan-1"), server.sent.last().devices)
        assertEquals(listOf("lan-bad"), server.sent.last().unusable)
    }

    // Requirement: E2E-102
    @Test
    fun an_old_group_offered_again_is_not_joined() {
        store.states["c"] = group(5, "me-1", active = false)
        server.number = 3
        server.info = group(3, "lan-1")

        assertEquals(Sync.Refused, sync())
        assertTrue(server.sent.isEmpty())
    }

    // Requirement: E2E-65
    @Test
    fun a_group_kept_from_before_this_phones_keys_were_replaced_is_joined_as_the_new_device() {
        store.states["c"] = group(2, "me-0", "lan-1")
        server.number = 2
        server.info = group(2, "me-0", "lan-1")

        sync()

        assertTrue("me-1" in sentDevices().first())
    }

    // no requirement: with no answer there is nothing to judge
    @Test
    fun with_no_answer_nothing_is_judged() {
        server.down = true

        assertEquals(Sync.NoAnswer, sync())
        assertTrue(store.pins.isEmpty())
    }

    // Requirement: E2E-89
    @Test
    fun a_stuck_one_to_one_chat_is_started_again_by_a_step_of_this_device_alone_that_carries_the_numbers_on() {
        server.number = 4
        server.info = group(4, "lan-1")

        ChatSync(server, store, Mls(), OwnDevice("me", "me-1", "me-1".encodeToByteArray(), leaf("me-1").certificate), verify)
            .restart("c", group = false)

        val step = server.sent.single()
        assertTrue(step.restart)
        assertNull(step.commit)
        assertNull(step.people)
        assertEquals(listOf("me-1"), step.devices)
        assertEquals(5L, server.number)
        assertEquals("key 5", store.keys[5L])
    }
}

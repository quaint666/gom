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
        override fun create(chat: MlsChat, list: KeyList?): ByteArray {
            val made = checkNotNull(list)
            return state(made.base + 1, listOf("me-1"), made.people.mapValues { it.value.first })
        }
        override fun join(chat: MlsChat, info: ByteArray, floor: Long, before: Held?) = MlsJoined(
            state(keyNumber(info) + 1, devices(info) + "me-1", listed(info).people.mapValues { it.value.first }), "join".encodeToByteArray())
        override fun welcomed(chat: MlsChat, welcome: ByteArray, held: HeldPackage, floor: Long, before: Held?): ByteArray =
            throw MlsRefused()
        override fun apply(state: ByteArray, chat: MlsChat, commit: ByteArray) = MlsApplied(commit, "lan")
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
        /** The commits after the one this device holds. */
        var steps = emptyList<ByteArray?>()

        override fun read(chat: String, after: Long) = ServerChat(if (number == 0L) null else 16, number, info.takeIf { number > 0 },
            steps.also { steps = emptyList() }, null, people, null)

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
    private val notes = mutableListOf<KeyNote>()

    private fun chats() = ChatSync(server, store, Mls(),
        OwnDevice("me", "me-1", "me-1".encodeToByteArray(), leaf("me-1").certificate), verify, { _, note -> notes.add(note) })

    private fun sync(vararg letIn: String, make: Boolean = false) =
        chats().sync("g", emptyList(), group = true, letIn = letIn.toList(), make = make)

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

    // Requirement: E2E-46
    @Test
    fun a_removed_device_is_taken_out_by_a_step_of_its_own_before_anything_is_sealed() {
        inGroup(devices = listOf("me-1", "lan-1", "lan-2"))
        val removed = PublicDevice("lan-2", "lan-2".encodeToByteArray(), leaf("lan-2").certificate, false, null, true)
        server.people = listOf(person("me", device("me-1")), person("lan", device("lan-1"), removed))

        assertEquals(3L, (sync() as Sync.Ready).number)
        assertEquals(listOf("me-1", "lan-1"), server.sent.single().devices)
    }

    // Requirement: E2E-87
    @Test
    fun a_device_past_the_limit_is_taken_out_by_the_next_step_and_is_no_reason_for_one() {
        inGroup(devices = listOf("me-1", "lan-1", "lan-2"))
        server.people = listOf(person("me", device("me-1")), person("lan", device("lan-1"), device("lan-2", wanted = false)))

        sync()
        assertTrue(server.sent.isEmpty())

        server.people += person("an", device("an-1"))
        sync("an")
        assertEquals(listOf("me-1", "lan-1", "an-1"), server.sent.single().devices)
    }

    // Requirement: E2E-107
    @Test
    fun asking_about_a_group_without_keys_makes_none() {
        server.number = 0

        assertEquals(Sync.Refused, sync())
        assertTrue(server.sent.isEmpty())
    }

    // Requirement: E2E-81
    @Test
    fun sealing_in_a_group_without_keys_makes_them_and_says_whom_they_are_for() {
        server.number = 0

        assertTrue(sync(make = true) is Sync.Ready)

        assertNull(server.sent.first().commit)
        assertEquals(listOf("me", "lan"), server.sent.first().people)
        assertTrue(notes.first().first)
        assertEquals(listOf("me", "lan"), notes.first().added)
        assertEquals(1L, notes.first().number)
    }

    // no requirement: a server that denies keys a device has held is not believed (docs/encryption.md §4)
    @Test
    fun a_group_that_had_keys_gets_no_new_first_ones() {
        inGroup()
        server.number = 0

        assertEquals(Sync.Refused, sync(make = true))
        assertTrue(server.sent.isEmpty())
    }

    // Requirement: E2E-90
    @Test
    fun a_step_that_lists_someone_is_told_with_who_made_it() {
        inGroup()
        server.people += person("an", device("an-1"))
        server.number = 3
        server.steps = listOf(state(3, listOf("me-1", "lan-1", "an-1"), mapOf("me" to 1L, "lan" to 1L, "an" to 3L)))

        sync()

        assertEquals("lan", notes.single().by)
        assertEquals(listOf("an"), notes.single().added)
        assertEquals(3L, notes.single().number)
    }

    // Requirement: E2E-89
    @Test
    fun a_listed_member_starts_stuck_keys_again_and_the_numbers_carry_on() {
        inGroup()

        assertEquals(Again.LISTED, chats().restartable("g"))
        chats().restart("g", group = true)

        val step = server.sent.single()
        assertTrue(step.restart)
        assertEquals(listOf("me", "lan"), step.people)
        assertEquals(listOf("me-1"), step.devices)
        assertEquals(3L, server.number)
        assertEquals(emptyList<String>(), notes.single().left)
    }

    // Requirement: E2E-89
    @Test
    fun one_the_list_does_not_hold_may_not_start_the_keys_again() {
        server.info = state(2, listOf("lan-1"), mapOf("lan" to 1L))

        assertNull(chats().restartable("g"))
        chats().restart("g", group = true)
        assertTrue(server.sent.isEmpty())
    }

    // Requirement: E2E-89
    @Test
    fun with_nobody_listed_still_a_member_any_member_may_start_them_trusting_the_server() {
        server.info = state(2, listOf("an-1"), mapOf("an" to 1L))

        assertEquals(Again.TRUSTING, chats().restartable("g"))
    }
}

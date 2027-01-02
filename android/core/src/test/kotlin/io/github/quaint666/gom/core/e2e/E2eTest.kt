package io.github.quaint666.gom.core.e2e

import io.github.quaint666.gom.core.thread.SealedBy
import io.github.quaint666.gom.core.screens.OpenedWords
import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.Kept
import io.github.quaint666.gom.core.thread.Changes
import io.github.quaint666.gom.core.thread.MessageActions
import io.github.quaint666.gom.core.thread.ThreadMessage
import io.github.quaint666.gom.core.testSeal
import java.io.File
import java.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * A phone's encrypted chat with the real keys store and message formats, against a server and an MLS library of the test's own:
 * a key pair's two halves are the same bytes, and a signature is a hash of them and what was signed.
 */
class E2eTest {
    @get:Rule val folder = TemporaryFolder()

    private fun b64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)

    private val accounts = mapOf("me" to "my account".encodeToByteArray(), "lan" to "her account".encodeToByteArray())

    private fun vouch(account: ByteArray, user: String, device: String, public: ByteArray) =
        sha256(account + "gom/device/v1\n$user\n$device\n${b64(public)}".encodeToByteArray())

    private fun leaf(user: String) = Leaf(user, "d-$user", "key of $user".encodeToByteArray(),
        vouch(accounts.getValue(user), user, "d-$user", "key of $user".encodeToByteArray()))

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
            vouch(accountSecret, userId, deviceId, devicePublic)
        override fun newPackage(identity: Identity) = HeldPackage("me".encodeToByteArray(), "secret".encodeToByteArray())
        override fun fitsGroups(published: ByteArray) = true
        override fun mls(identity: Identity): ChatMls = Mls()
    }

    /** A group's state is its number and its people. */
    private inner class Mls : ChatMls {
        override val suite = 16
        private fun state(number: Long, people: List<String>) = "$number;${people.joinToString(",")}".encodeToByteArray()
        private fun people(state: ByteArray) = state.decodeToString().substringAfter(';').split(',')
        override fun create(chat: MlsChat, list: KeyList?) = state(1, listOf("me"))
        override fun join(chat: MlsChat, info: ByteArray, floor: Long, before: Held?): MlsJoined = throw MlsRefused()
        override fun welcomed(chat: MlsChat, welcome: ByteArray, held: HeldPackage, floor: Long, before: Held?): ByteArray =
            throw MlsRefused()
        override fun apply(state: ByteArray, chat: MlsChat, commit: ByteArray) = MlsApplied(commit, "lan")
        override fun step(state: ByteArray, chat: MlsChat, remove: List<Long>, add: List<ByteArray>, list: KeyList?) = MlsStep(
            state(keyNumber(state) + 1, people(state) + add.map { it.decodeToString() }), "step".encodeToByteArray(),
            "welcome".encodeToByteArray())
        override fun list(state: ByteArray): KeyList? = null
        override fun infoList(chat: String, info: ByteArray): KeyList? = null
        override fun active(state: ByteArray) = true
        override fun keyNumber(state: ByteArray) = state.decodeToString().substringBefore(';').toLong()
        override fun contentKey(state: ByteArray) = sha256("key ${keyNumber(state)}".encodeToByteArray())
        override fun groupInfo(state: ByteArray) = state
        override fun members(state: ByteArray) = people(state).mapIndexed { at, user -> MlsMember(at.toLong(), leaf(user)) }
        override fun packageLeaf(published: ByteArray) = leaf(published.decodeToString())
    }

    private var number = 0L
    private var info = ""
    private var device = "known"
    private var accountKey = b64(accounts.getValue("me"))
    private var herAccount = b64(accounts.getValue("lan"))

    private fun person(user: String, key: String) = JSONObject().put("id", user).put("accountKey", key).put("retiredKeys", JSONArray())
        .put("devices", JSONArray().put(JSONObject().put("id", "d-$user").put("publicKey", b64(leaf(user).publicKey))
            .put("certificate", b64(vouch(Base64.getDecoder().decode(key), user, "d-$user", leaf(user).publicKey))).put("live", true).put("keyPackage", b64(user.encodeToByteArray()))))

    /** Each request on the server, and whether it lists the other person's device. */
    private var requests = 0
    private val paths = mutableListOf<String>()
    private var herDeviceListed = true

    private fun server(method: String, path: String, json: String?): Answer {
        requests++
        paths.add(path)
        val body = when {
            path.startsWith("/api/keys?device=") -> JSONObject().put("accountKey", accountKey).put("device", device)
            path.startsWith("/api/keys/chats/") && method == "GET" -> JSONObject().put("number", number)
                .put("suite", if (number == 0L) JSONObject.NULL else 16).put("groupInfo", if (number == 0L) JSONObject.NULL else info)
                .put("steps", JSONArray()).put("people", JSONArray().put(person("me", accountKey))
                    .put(person("lan", herAccount).apply { if (!herDeviceListed) put("devices", JSONArray()) }))
            path.startsWith("/api/keys/chats/") -> {
                number = path.substringAfterLast('/').toLong()
                info = JSONObject(json.orEmpty()).getString("groupInfo")
                JSONObject()
            }
            path.startsWith("/api/keys/pins") && method == "GET" -> JSONObject().put("pins", pinRows)
            path.startsWith("/api/keys/handover/") && method == "GET" -> JSONObject().put("keys", handed)
            else -> JSONObject()
        }
        return Answer(200, body.toString())
    }

    /** What the person's other devices have kept of their pins. */
    private var pinRows = JSONArray()

    /** What others have handed this person. */
    private var handed = JSONArray()

    private val keys by lazy { PhoneKeys(File(folder.root, "e2e"), testSeal()) }

    private fun phone() = E2e(keys, ::server, crypto)

    @Before
    fun holdingKeys() {
        keys.belongTo("me")
        keys.saveIdentity(Identity("me", "d-me", "key of me".encodeToByteArray(), "key of me".encodeToByteArray(), leaf("me").certificate,
            accounts.getValue("me"), ByteArray(32)))
    }

    private fun send(words: String) = phone().seal("me", "c", "client-1", Content.Words(words), null)

    // Requirement: THR-15
    @Test
    fun a_thread_is_sealed_with_its_groups_keys_and_what_is_signed_names_the_thread() {
        val phone = phone()
        phone.adopt("t", "c")

        val sealed = phone.seal("me", "t", "client-1", Content.Words("in the thread"), null) as Sealing.Done

        assertTrue(paths.any { it.startsWith("/api/keys/chats/c") })
        assertTrue(paths.none { it.startsWith("/api/keys/chats/t") })
        val there = phone().also { it.adopt("t", "c") }
        assertEquals(Content.Words("in the thread"), there.open("me", "t", "me", "client-1", envelope(sealed))?.content)
        // The same message said to be in the group itself is not what was signed.
        assertNull(there.open("me", "c", "me", "client-1", envelope(sealed)))
    }

    private fun envelope(sealed: Sealing.Done, ciphertext: String = sealed.ciphertext) =
        Envelope64(sealed.keyNumber, "d-me", ciphertext, sealed.signature, null, 0)

    /** The requests the second to thirtieth messages make, each sealed by [device] under key [number], none of which opens. */
    private fun requestsAfterTheFirst(device: String, number: Long): Int {
        val e2e = phone()
        fun open(id: String) = assertNull(e2e.open("me", "c", "lan", id, Envelope64(number, device, "AA==", "AA==", null, 0)))
        open("m1")
        requests = 0
        (2..30).forEach { open("m$it") }
        return requests
    }

    // Requirement: E2E-119
    @Test
    fun a_device_found_to_be_gone_is_not_asked_about_for_each_further_message() {
        assertEquals(0, requestsAfterTheFirst("d-gone", 1))
    }

    // Requirement: E2E-119
    @Test
    fun a_key_found_not_to_be_there_is_not_asked_for_with_each_further_message() {
        assertEquals(0, requestsAfterTheFirst("d-lan", 7))
    }

    // Requirement: E2E-119
    @Test
    fun once_the_connection_or_the_keys_change_what_was_missing_is_asked_for_again() {
        val e2e = phone()
        fun open(id: String) = e2e.open("me", "c", "lan", id, Envelope64(1, "d-gone", "AA==", "AA==", null, 0))
        open("m1")
        requests = 0
        open("m2")
        assertEquals(0, requests)

        e2e.lookAgain()
        open("m3")

        assertTrue(requests > 0)
    }

    // Requirement: E2E-86
    @Test
    fun of_the_keys_handed_for_a_number_a_message_is_opened_with_the_right_one() {
        val cases = JSONObject(File("../../tests/vectors/decisions.json").readText()).getJSONArray("handedKeys")
        val signer = crypto.sign(leaf("lan").publicKey)
        for (at in 0 until cases.length()) {
            val case = cases.getJSONObject(at)
            // A number of its own, so that one case's key is not there for the next.
            val number = 10L + at
            val key = sha256("her key $number".encodeToByteArray())
            fun row(kind: String): JSONObject {
                val out = sealKey(crypto.hpke, accounts.getValue("me"), HandedRow("c", "me", number),
                    if (kind == "right") key else sha256("no key".encodeToByteArray()), signer)
                val junk = kind == "junk"
                return JSONObject().put("from", "lan").put("device", "d-lan").put("number", number)
                    .put("sealed", b64(if (junk) ByteArray(80) { 7 } else out.sealed))
                    .put("signature", b64(if (junk) ByteArray(64) { 7 } else out.signature))
            }
            val kinds = case.getJSONArray("handed")
            handed = JSONArray((0 until kinds.length()).map { row(kinds.getString(it)) })
            val message = sealMessage(key, Header("c", "lan", "client-$at", "", number, 0), Content.Words("before"), signer)

            val opened = phone().open("me", "c", "lan", "client-$at",
                Envelope64(number, "d-lan", b64(message.ciphertext), b64(message.signature), null, 0))

            assertEquals(case.getString("says"), if (case.getBoolean("kept")) Content.Words("before") else null, opened?.content)
        }
    }

    // Requirement: E2E-107
    @Test
    fun a_group_without_keys_is_not_said_to_be_stuck_so_that_its_first_words_can_be_typed() {
        val standing = phone().group("me", "c")?.standing

        assertEquals(Standing.READY, standing)
        assertTrue(paths.none { it.startsWith("/api/keys/chats/c/") })
    }

    // Requirement: E2E-38
    @Test
    fun what_is_written_leaves_sealed_and_reads_back() {
        val sealed = send("dinner at seven") as Sealing.Done

        assertTrue("dinner" !in Base64.getDecoder().decode(sealed.ciphertext).decodeToString())
        // A new start of the app, with nothing opened yet in memory.
        val opened = phone().open("me", "c", "me", "client-1", envelope(sealed))
        assertEquals(Content.Words("dinner at seven"), opened?.content)
    }

    /** The saved messages' words, as the phone's database holds them: by chat and envelope signature. */
    private val shelf = object : WordStore {
        val held = HashMap<Pair<String, String>, ByteArray>()
        override fun words(chat: String, signature: String) = held[chat to signature]
        override fun keepWords(chat: String, signature: String, words: ByteArray) {
            held[chat to signature] = words
        }
        val felt = HashMap<Pair<String, String>, ByteArray>()
        override fun reactions(chat: String, message: String) = felt[chat to message]
        override fun keepReactions(chat: String, message: String, reactions: ByteArray) {
            felt[chat to message] = reactions
        }
        override fun forgetWords() {
            held.clear()
            felt.clear()
        }
    }

    // Requirement: MSG-66
    @Test
    fun what_was_opened_once_is_read_after_a_restart_with_no_server_and_is_not_kept_in_the_clear() {
        keys.wiped = shelf::forgetWords
        val sealed = send("dinner at seven") as Sealing.Done
        val envelope = envelope(sealed)
        E2e(keys, ::server, crypto, words = shelf).open("me", "c", "me", "client-1", envelope)
        assertTrue("dinner" !in shelf.held.values.single().decodeToString())
        val offline = E2e(keys, { _, _, _ -> Answer(0, "") }, crypto, words = shelf)

        assertEquals(Content.Words("dinner at seven"), offline.stored("me", "c", "me", "client-1", envelope)?.content)
        assertEquals(Content.Words("dinner at seven"), offline.peek("me", "c", "me", "client-1", envelope)?.content)
        // Another message's words do not stand in for it.
        assertNull(offline.stored("me", "c", "me", "client-2", envelope))
        keys.wipe()
        assertTrue(shelf.held.isEmpty())
    }

    private val photo = FileRef("44444444-4444-4444-8444-444444444444", SealedPart(b64(ByteArray(32)), b64(ByteArray(32)), 5),
        FileKind.Image, "cat.webp", w = 4, h = 3)

    private val asked = mutableListOf<String>()

    private fun changes(e2e: E2e) = Changes("me", "c", false,
        MessageActions("c") { method, path, body -> Answer(200, "{}").also { asked.add("$method $path $body") } },
        ReadableWords(Kept(folder.newFolder()).also { it.keepSealed("c") }, { true }, { null }), e2e)

    private fun mine(sealed: Envelope64) = ThreadMessage("m1", 1, "client-1", "me", "Me", "", 0, envelope = sealed)

    // Requirement: E2E-41
    @Test
    fun new_words_go_sealed_under_the_next_revision_with_the_same_files_and_an_older_one_is_then_refused() {
        val phone = phone()
        val first = phone.seal("me", "c", "client-1", Content.Words("at seven"), null, listOf(photo)) as Sealing.Done

        assertNull(changes(phone).edit(mine(envelope(first)), "at eight"))

        val (method, path, json) = asked.single().split(' ', limit = 3)
        assertEquals("PATCH /api/conversations/c/messages/m1", "$method $path")
        assertTrue("eight" !in json)
        val sent = JSONObject(json).getJSONObject("sealed")
        assertEquals(1, sent.getInt("revision"))
        val edited = Envelope64(sent.getLong("keyNumber"), "d-me", sent.getString("ciphertext"), sent.getString("signature"), null, 1)
        val later = phone()
        val opened = later.open("me", "c", "me", "client-1", edited)
        assertEquals("at eight", (opened?.content as Content.Words).text)
        assertEquals(listOf(photo), opened.files)
        assertNull(later.open("me", "c", "me", "client-1", envelope(first)))
    }

    // Requirement: E2E-78
    @Test
    fun a_reaction_leaves_sealed_and_opens_for_its_message_alone() {
        val phone = phone()

        assertNull(changes(phone).react("m1", "like"))

        val json = asked.single().substringAfter("reaction ")
        val sent = JSONObject(json)
        assertTrue(!sent.has("emoji") && "like" !in json)
        fun open(message: String, allowed: List<String>) = phone().openReaction("me", "c", message, "me", sent.getLong("keyNumber"),
            "d-me", sent.getString("sealed"), sent.getString("signature"), allowed)
        assertEquals("like", open("m1", listOf("like")))
        assertNull(open("m2", listOf("like")))
        assertNull(open("m1", listOf("love")))
    }

    // Requirement: MSG-66
    @Test
    fun a_reaction_opened_once_is_drawn_with_its_message_after_a_restart_with_no_server() {
        keys.wiped = shelf::forgetWords
        assertNull(changes(phone()).react("m1", "like"))
        val sent = JSONObject(asked.single().substringAfter("reaction "))
        val by = SealedBy("me", "Me", sent.getLong("keyNumber"), "d-me", sent.getString("sealed"), sent.getString("signature"))
        fun message() = ThreadMessage("m1", 1, "k1", "me", "Me", "dinner", 0, sealedReactions = listOf(by))
        OpenedWords(E2e(keys, ::server, crypto, words = shelf), "me", "c", reactions = { listOf("like") }).open(listOf(message()), false)
        assertTrue("like" !in shelf.felt.values.single().decodeToString())

        val offline = OpenedWords(E2e(keys, { _, _, _ -> Answer(0, "") }, crypto, words = shelf), "me", "c", reactions = { listOf("like") })
        offline.restore(listOf(message()))

        // Before anything is opened: there as the chat is first drawn.
        assertEquals(listOf("like"), offline.draw(listOf(message()), "cannot", 100)!!.single().reactions.map { it.emoji })
        keys.wipe()
        assertTrue(shelf.felt.isEmpty())
    }

    // Requirement: E2E-45
    @Test
    fun no_reaction_is_sent_while_a_verified_persons_changed_key_waits() {
        keys.savePin("lan", Pin(herAccount, verified = true))
        herAccount = b64("another account".encodeToByteArray())

        assertEquals("chat_blocked", changes(phone()).react("m1", "like")?.code)
        assertTrue(asked.isEmpty())
    }

    // Requirement: E2E-48
    @Test
    fun a_message_that_was_altered_or_moved_to_another_does_not_open() {
        val sealed = send("dinner at seven") as Sealing.Done
        val altered = Base64.getDecoder().decode(sealed.ciphertext).also { it[it.size - 1] = (it[it.size - 1] + 1).toByte() }

        assertNull(phone().open("me", "c", "me", "client-1", envelope(sealed, b64(altered))))
        assertNull(phone().open("me", "c", "me", "client-2", envelope(sealed)))
    }

    // Requirement: E2E-45
    @Test
    fun nothing_is_sealed_while_a_verified_persons_changed_key_waits() {
        keys.savePin("lan", Pin(herAccount, verified = true))
        herAccount = b64("another account".encodeToByteArray())

        assertEquals("chat_blocked", (send("words") as Sealing.Refused).code)
        assertNotNull(phone().safety("me", "c")?.waiting)
    }

    // Requirement: E2E-15
    @Test
    fun a_device_removed_elsewhere_wipes_its_keys_at_its_next_start() {
        device = "removed"

        phone().start("me")

        assertNull(keys.identity())
    }

    // Requirement: E2E-45
    @Test
    fun a_message_from_keys_replaced_before_this_phone_caught_up_opens_and_the_new_key_is_taken() {
        send("first")
        herAccount = b64("another account".encodeToByteArray())
        val sealed = sealMessage(keys.contentKey("c", 1)!!, Header("c", "lan", "client-2", "", 1, 0), Content.Words("new phone"),
            crypto.sign("key of lan".encodeToByteArray()))

        val opened = phone().open("me", "c", "lan", "client-2",
            Envelope64(1, "d-lan", b64(sealed.ciphertext), b64(sealed.signature), null, 0))

        assertEquals(Content.Words("new phone"), opened?.content)
        assertEquals(herAccount, keys.pin("lan")?.key)
    }

    // Requirement: E2E-25
    @Test
    fun keys_the_server_no_longer_matches_are_kept_and_not_used() {
        val before = send("dinner") as Sealing.Done
        number = 0
        accountKey = b64("replaced".encodeToByteArray())

        assertTrue(send("words") is Sealing.Refused)
        assertNull(phone().open("me", "c", "me", "client-1", envelope(before)))
        assertEquals(0L, number)
        assertNotNull(keys.identity())
    }

    // Requirement: E2E-58
    @Test
    fun the_other_person_is_marked_verified_only_for_the_number_compared() {
        val phone = phone()
        val number = checkNotNull(phone.safety("me", "c")?.number)

        phone.verify("me", "c", "another number")
        assertEquals(false, phone.safety("me", "c")?.verified)

        phone.verify("me", "c", number)
        assertEquals(true, phone.safety("me", "c")?.verified)

        phone.verify("me", "c", null)
        assertEquals(false, phone.safety("me", "c")?.verified)
    }

    // Requirement: E2E-57
    @Test
    fun the_safety_number_changes_when_the_others_key_does() {
        val phone = phone()
        val before = phone.safety("me", "c")?.number
        herAccount = b64("another account".encodeToByteArray())

        val after = phone.safety("me", "c")?.number

        assertNotNull(before)
        assertNotNull(after)
        assertTrue(before != after)
    }

    // Requirement: E2E-52
    @Test
    fun a_report_carries_the_key_of_that_message_alone() {
        val first = send("dinner at seven") as Sealing.Done
        val second = phone().seal("me", "c", "client-2", Content.Words("bring rice"), null) as Sealing.Done

        val key = Base64.getDecoder().decode(checkNotNull(phone().reportKey("me", "c", "me", "client-1", envelope(first))))

        fun opened(clientId: String, sealed: Sealing.Done) = openWithMessageKey(key,
            Header("c", "me", clientId, "", sealed.keyNumber, 0), Base64.getDecoder().decode(sealed.ciphertext))
        assertEquals(Content.Words("dinner at seven"), opened("client-1", first))
        assertNull(opened("client-2", second))
    }

    // Requirement: E2E-60
    @Test
    fun a_mark_made_on_another_of_the_persons_devices_is_there_on_this_phone() {
        val marked = Pin(herAccount, verified = true, mark = 1)
        pinRows = JSONArray().put(JSONObject().put("about", "lan").put("sealed", b64(sealPin(ByteArray(32), "me", "lan", marked))))

        assertEquals(true, phone().safety("me", "c")?.verified)
    }

    // Requirement: E2E-59
    @Test
    fun a_verified_persons_changed_key_is_taken_only_for_the_number_that_was_shown() {
        keys.savePin("lan", Pin(herAccount, verified = true))
        herAccount = b64("another account".encodeToByteArray())
        val phone = phone()
        val shown = checkNotNull(phone.safety("me", "c")?.waiting)

        phone.approve("me", "c", "another number")
        assertEquals(shown, phone.safety("me", "c")?.waiting)

        phone.approve("me", "c", shown)
        assertNull(phone.safety("me", "c")?.waiting)
    }
}

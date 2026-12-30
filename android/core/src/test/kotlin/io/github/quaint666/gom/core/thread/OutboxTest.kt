package io.github.quaint666.gom.core.thread

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.Kept
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.e2e.ReadableWords
import io.github.quaint666.gom.core.e2e.beginsKeys
import io.github.quaint666.gom.core.e2e.orSealedBy
import io.github.quaint666.gom.core.OutboxStore
import io.github.quaint666.gom.core.e2e.Readable
import io.github.quaint666.gom.core.e2e.FileKind
import io.github.quaint666.gom.core.e2e.FileRef
import io.github.quaint666.gom.core.e2e.SealedPart
import io.github.quaint666.gom.core.e2e.Sealing
import io.github.quaint666.gom.core.live.FakeTimers
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Messages on their way. */
class OutboxTest {
    @get:Rule val folder = TemporaryFolder()

    private class Store : OutboxStore {
        val held = LinkedHashMap<String, Pair<String, String>>()
        override fun outbox() = held.values.map { it.first to JSONObject(it.second) }
        override fun hold(chat: String, clientId: String, item: JSONObject) { held[clientId] = chat to item.toString() }
        override fun note(clientId: String, item: JSONObject) { held[clientId]?.let { held[clientId] = it.first to item.toString() } }
        override fun drop(clientId: String) { held.remove(clientId) }
    }

    private val store = Store()
    private val timers = FakeTimers()
    /** What was posted, as "chat body clientId". */
    private val posted = mutableListOf<String>()
    private var answers: (String) -> Answer = { ok(it) }
    private val taken = mutableListOf<String>()
    private var ids = 0
    private var judged = Readable.YES

    private fun ok(body: String) = Answer(200, JSONObject().put("id", "s${posted.size}").put("seq", posted.size).put("body", body).toString())

    private fun outbox() = Outbox("u1", "Minh", store, timers, { chat, json ->
        val message = JSONObject(json)
        posted.add("$chat ${message.getString("body")} ${message.getString("clientId")}")
        answers(message.getString("body"))
    }, { _, message -> taken.add(message.getString("body")) }, {}, { "k${++ids}" }, { 1_000L }, { judged })

    private val outbox = outbox().also { it.resume() }

    private fun states() = outbox.pending("c").map { "${it.body} ${it.state}" }

    // Requirement: MSG-7
    @Test
    fun with_no_connection_messages_wait_and_then_go_one_at_a_time_in_the_order_written() {
        answers = { Answer(0, "") }
        outbox.post("c", "first")
        outbox.post("c", "second")
        assertEquals(listOf("first QUEUED", "second QUEUED"), states())
        assertEquals(listOf("c first k1", "c first k1"), posted)

        answers = { ok(it) }
        timers.pass(2_000)

        assertEquals(listOf("first", "second"), taken)
        assertEquals(emptyList<String>(), states())
        assertEquals(0, store.held.size)
    }

    // Requirement: MSG-70
    @Test
    fun words_that_show_nothing_are_neither_kept_nor_sent() {
        for (words in listOf("\u200B", "\u2800", "\u3164 \uFEFF", "\u00A0\uFE0F")) {
            outbox.post("c", words)
            assertEquals(Posted.SENT, outbox.postOnce("c", words))
        }
        assertEquals(emptyList<String>(), posted)
        assertEquals(0, store.held.size)

        outbox.post("c", "a\u200B")
        assertEquals(listOf("a\u200B"), taken)
    }

    // Requirement: MSG-7
    @Test
    fun a_waiting_message_is_tried_again_after_longer_and_longer_waits() {
        answers = { Answer(0, "") }
        outbox.post("c", "hello")

        timers.pass(999)
        assertEquals(1, posted.size)
        timers.pass(1)
        assertEquals(2, posted.size)
        timers.pass(1_999)
        assertEquals(2, posted.size)
        timers.pass(1)
        assertEquals(3, posted.size)
    }

    // Requirement: MSG-7, MSG-8
    @Test
    fun one_refused_for_good_fails_with_the_reason_and_the_next_still_goes() {
        answers = { Answer(0, "") }
        outbox.post("c", "bad")
        outbox.post("c", "good")

        answers = { if (it == "bad") Answer(400, """{"error":"invalid_message"}""") else ok(it) }
        outbox.resume()

        assertEquals(listOf("bad FAILED"), states())
        assertEquals("invalid_message", outbox.pending("c").single().error)
        assertEquals(listOf("good"), taken)
    }

    // Requirement: MSG-8, MSG-2
    @Test
    fun send_again_uses_the_same_id_and_delete_takes_it_away() {
        answers = { Answer(400, """{"error":"invalid_message"}""") }
        outbox.post("c", "words")

        answers = { ok(it) }
        outbox.retry("k1")

        assertEquals(listOf("c words k1", "c words k1"), posted)
        answers = { Answer(400, """{"error":"invalid_message"}""") }
        outbox.post("c", "other")
        outbox.drop("k2")
        assertEquals(0, store.held.size)
    }

    // Requirement: MSG-9, DLV-14
    @Test
    fun what_was_not_sent_is_there_after_the_app_ends_and_goes_once_it_is_in_front_again() {
        answers = { Answer(0, "") }
        outbox.post("c", "kept")

        answers = { ok(it) }
        val again = outbox()
        again.restore()
        assertEquals(listOf("kept"), again.pending("c").map { it.body })
        assertEquals(emptyList<String>(), taken)

        again.resume()

        assertEquals(listOf("kept"), taken)
        assertEquals("c kept k1", posted.last())
    }

    // Requirement: DLV-14
    @Test
    fun nothing_is_sent_while_the_app_is_not_in_front() {
        outbox.pause()

        outbox.post("c", "later")
        timers.pass(60_000)

        assertEquals(emptyList<String>(), posted)
        assertEquals(listOf("later QUEUED"), states())
    }

    // Requirement: MED-22
    @Test
    fun a_message_names_its_uploads_in_the_order_chosen_also_after_the_app_ends() {
        val named = mutableListOf<String>()
        val sends = Outbox("u1", "Minh", store, timers, { _, json ->
            named.add(JSONObject(json).getJSONArray("attachments").toString())
            Answer(0, "")
        }, { _, _ -> }, {}, { "k1" }, { 1_000L }, { Readable.YES })
        sends.hold("c", "", files = listOf(Attached("image", "b.webp", "a2"), Attached("image", "a.webp", "a1")))
        val again = outbox()
        again.restore()
        assertEquals(listOf("a2", "a1"), again.pending("c").single().attachments.map { it.id })

        sends.resume()

        assertEquals(listOf("""["a2","a1"]"""), named)
    }

    // Requirement: MSG-7
    @Test
    fun a_server_that_keeps_failing_is_given_up_on_after_five_tries() {
        answers = { Answer(500, "") }
        outbox.post("c", "words")

        timers.pass(60_000)

        assertEquals(5, posted.size)
        assertEquals(listOf("words FAILED"), states())
    }

    // Requirement: E2E-38
    @Test
    fun a_message_for_an_encrypted_chat_is_never_posted_and_says_why() {
        judged = Readable.NO

        outbox.post("c", "secret words")
        outbox.retry("k1")

        assertEquals(emptyList<String>(), posted)
        assertEquals(listOf("secret words FAILED"), states())
        assertEquals("chat_encrypted", outbox.pending("c").single().error)
    }

    // Requirement: E2E-38
    @Test
    fun a_message_waits_while_it_cannot_be_told_whether_its_chat_is_encrypted() {
        judged = Readable.UNKNOWN

        outbox.post("c", "hello")
        assertEquals(emptyList<String>(), posted)
        assertEquals(listOf("hello QUEUED"), states())

        judged = Readable.YES
        timers.pass(1_000)
        assertEquals(listOf("c hello k1"), posted)
    }

    // Requirement: MED-11
    @Test
    fun a_sticker_is_sent_as_the_whole_message_also_after_the_app_was_ended() {
        val sent = mutableListOf<JSONObject>()
        var away = true
        fun sending() = Outbox("u1", "Minh", store, timers, { _, json ->
            sent.add(JSONObject(json))
            if (away) Answer(0, "") else Answer(200, "{}")
        }, { _, _ -> }, {}, { "k1" }, { 1_000L }, { Readable.YES })
        val first = sending().also { it.resume() }
        first.hold("c", "", sticker = "1f600")()
        first.pause()
        away = false

        sending().also { it.restore(); it.resume() }

        assertEquals("1f600", sent.last().getString("sticker"))
        assertEquals("", sent.last().getString("body"))
        assertEquals(0, store.held.size)
    }

    // Requirement: NOT-24, MSG-7
    @Test
    fun a_reply_from_a_notification_that_cannot_go_waits_and_goes_when_the_app_is_in_front() {
        answers = { Answer(0, "") }
        assertEquals(Posted.WAITS, outbox().postOnce("c", "from the shade"))

        answers = { ok(it) }
        outbox.restore()
        outbox.resume()

        assertEquals(listOf("from the shade"), taken)
        assertEquals("c from the shade k1", posted.last())
    }

    // Requirement: NOT-24
    @Test
    fun a_reply_from_a_notification_that_goes_leaves_nothing_waiting() {
        assertEquals(Posted.SENT, outbox().postOnce("c", "on my way"))

        assertEquals(listOf("on my way"), taken)
        assertEquals(0, store.held.size)
    }

    // Requirement: E2E-38
    @Test
    fun an_encrypted_chat_is_sent_the_sealed_words_and_nothing_readable() {
        judged = Readable.NO
        val bodies = mutableListOf<String>()
        val sends = Outbox("u1", "Minh", store, timers, { _, json ->
            bodies.add(json)
            Answer(200, "{}")
        }, { _, _ -> }, {}, { "k1" }, { 1_000L }, { judged }) { _, _, _, _, _ -> Sealing.Done(3, "c2VhbGVk", "c2ln") }
        sends.resume()

        sends.post("c", "dinner at seven")

        assertEquals(false, "dinner" in bodies.single())
        assertEquals("c2VhbGVk", JSONObject(bodies.single()).getJSONObject("sealed").getString("ciphertext"))
    }

    // Requirement: E2E-45
    @Test
    fun a_message_nothing_may_be_sealed_for_is_not_sent_and_stays_as_failed() {
        judged = Readable.NO
        val sends = Outbox("u1", "Minh", store, timers, { _, _ -> error("sent") }, { _, _ -> }, {}, { "k1" }, { 1_000L }, { judged }) {
            _, _, _, _, _ -> Sealing.Refused("chat_blocked")
        }
        sends.resume()

        sends.post("c", "dinner at seven")

        assertEquals("chat_blocked", sends.pending("c").single().error)
    }

    // Requirement: E2E-53
    @Test
    fun a_reply_that_cannot_be_sealed_is_never_sent_and_its_words_wait_for_the_message_field() {
        judged = Readable.NO
        fun sealing() = Outbox("u1", "Minh", store, timers, { chat, json ->
            posted.add("$chat $json")
            ok("")
        }, { _, _ -> }, {}, { "k1" }, { 1_000L }, { judged }, seal = { _, _, _, _, _ -> Sealing.Refused("chat_blocked") })

        assertEquals(Posted.IN_FIELD, sealing().postOnce("c", "on my way"))
        // The app's next start leaves it alone.
        sealing().also { it.restore(); it.resume() }

        assertEquals(emptyList<String>(), posted)
        assertEquals("on my way", takeForField(store, "c"))
        assertNull(takeForField(store, "c"))
    }

    private val ref = FileRef("44444444-4444-4444-8444-444444444444", SealedPart("A".repeat(43) + "=", "B".repeat(43) + "=", 5), FileKind.Image,
        "cat.webp")

    private fun sealingFirst(bodies: MutableList<String>) = Outbox("u1", "Minh", store, timers, { _, json ->
        bodies.add(json)
        Answer(200, "{}")
    }, { _, _ -> }, {}, { "k${++ids}" }, { 1_000L }, { judged }, { true }) { _, _, _, _, _ ->
        Sealing.Done(1, "c2VhbGVk", "c2ln")
    }.also { it.resume() }

    // Requirement: E2E-107
    @Test
    fun the_first_words_to_a_group_without_keys_go_sealed_from_a_phone_that_has_them() {
        val bodies = mutableListOf<String>()

        sealingFirst(bodies).post("c", "hello")

        assertTrue(JSONObject(bodies.single()).has("sealed"))
        assertEquals(false, "hello" in bodies.single())
    }

    /** A group whose keys the server holds at step 3, judged as the app and a notification's reply judge it. */
    private fun keyedGroup() = ReadableWords(Kept(folder.newFolder()), { true },
        { Conversation.of(JSONObject("""{"id":"c","kind":"group","title":"Family"}""")) }, { Answer(200, """{"number":3}""") })

    // Requirement: E2E-38, E2E-53
    @Test
    fun a_notification_reply_into_a_group_with_keys_is_never_sent_readable() {
        val bodies = mutableListOf<String>()
        var sealing: Sealing = Sealing.Refused("chat_blocked")
        val words = keyedGroup()
        fun outbox() = Outbox("u1", "Minh", store, timers, { _, json ->
            bodies.add(json)
            Answer(200, "{}")
        }, { _, _ -> }, {}, { "k${++ids}" }, { 1_000L }, words::judge, seal = { _, _, _, _, _ -> sealing })

        assertEquals(Posted.IN_FIELD, outbox().postOnce("c", "on my way"))
        assertEquals(emptyList<String>(), bodies)

        sealing = Sealing.Done(3, "c2VhbGVk", "c2ln")
        assertEquals(Posted.SENT, outbox().postOnce("c", "see you"))
        assertTrue(JSONObject(bodies.single()).has("sealed"))
        assertEquals(false, "see you" in bodies.single())
    }

    // Requirement: E2E-107
    @Test
    fun a_file_for_a_group_without_keys_goes_in_a_sealed_message_too() {
        val bodies = mutableListOf<String>()

        sealingFirst(bodies).hold("c", "", files = listOf(Attached("image", "cat.webp", ref.id, sealed = ref)))()

        assertTrue(JSONObject(bodies.single()).has("sealed"))
    }

    // Requirement: E2E-107
    @Test
    fun only_a_group_and_only_a_phone_with_the_keys_begins_them() {
        fun row(kind: String) = Conversation.of(JSONObject("""{"id":"c","kind":"$kind","title":"x"}"""))

        assertEquals(Readable.NO, Readable.YES.orSealedBy { beginsKeys(row("group"), true) { true } })
        assertEquals(Readable.YES, Readable.YES.orSealedBy { beginsKeys(row("group"), true) { false } })
        assertEquals(Readable.YES, Readable.YES.orSealedBy { beginsKeys(row("group"), false) { true } })
        assertEquals(Readable.YES, Readable.YES.orSealedBy { beginsKeys(row("announce"), true) { true } })
        assertEquals(Readable.UNKNOWN, Readable.UNKNOWN.orSealedBy { true })
    }

    // Requirement: MSG-23
    @Test
    fun whom_sealed_words_mention_travels_beside_them() {
        judged = Readable.NO
        val bodies = mutableListOf<String>()

        sealingFirst(bodies).hold("c", "@Lan and @all, look", mentions = listOf("u2"))()

        val sent = JSONObject(bodies.single())
        assertEquals("u2", sent.getJSONArray("mentions").getString(0))
        assertEquals(true, sent.getBoolean("mentionsAll"))
    }

    // Requirement: E2E-73
    @Test
    fun a_sealed_picture_goes_named_by_its_id_alone_with_what_opens_it_sealed_in_the_message() {
        judged = Readable.NO
        val bodies = mutableListOf<String>()
        var sealed = emptyList<FileRef>()
        val sends = Outbox("u1", "Minh", store, timers, { _, json ->
            bodies.add(json)
            Answer(200, "{}")
        }, { _, _ -> }, {}, { "k1" }, { 1_000L }, { judged }) { _, _, _, _, files ->
            sealed = files
            Sealing.Done(3, "c2VhbGVk", "c2ln")
        }
        sends.resume()

        sends.hold("c", "", files = listOf(Attached("image", "cat.webp", ref.id, sealed = ref)))()

        assertEquals(listOf(ref), sealed)
        assertEquals(ref.id, JSONObject(bodies.single()).getJSONArray("attachments").getString(0))
        assertEquals(false, "cat.webp" in bodies.single())
    }

    // Requirement: E2E-40
    @Test
    fun a_file_that_went_up_readable_is_not_put_in_an_encrypted_message() {
        judged = Readable.NO
        val sends = Outbox("u1", "Minh", store, timers, { _, _ -> error("sent") }, { _, _ -> }, {}, { "k1" }, { 1_000L }, { judged })
        sends.resume()

        sends.hold("c", "", files = listOf(Attached("image", "cat.webp", "a1")))()

        assertEquals("chat_encrypted", sends.pending("c").single().error)
    }
}

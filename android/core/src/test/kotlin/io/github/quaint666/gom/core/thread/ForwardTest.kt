package io.github.quaint666.gom.core.thread

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.OutboxStore
import io.github.quaint666.gom.core.e2e.Envelope64
import io.github.quaint666.gom.core.e2e.Readable
import io.github.quaint666.gom.core.live.FakeTimers
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** Passing a message on. */
class ForwardTest {
    private class Store : OutboxStore {
        val held = LinkedHashMap<String, Pair<String, String>>()
        override fun outbox() = held.values.map { it.first to JSONObject(it.second) }
        override fun hold(chat: String, clientId: String, item: JSONObject) { held[clientId] = chat to item.toString() }
        override fun note(clientId: String, item: JSONObject) { held[clientId]?.let { held[clientId] = it.first to item.toString() } }
        override fun drop(clientId: String) { held.remove(clientId) }
    }

    private val store = Store()
    /** What was posted to a conversation. */
    private val posted = mutableListOf<JSONObject>()
    private var answer = Answer(200, """{"id":"s1","seq":1}""")
    private val copied = mutableListOf<String>()
    private var copy = Answer(201, """{"id":"new","kind":"image","name":"a.webp"}""")
    private var ids = 0
    private val outbox = Outbox("u1", "Minh", store, FakeTimers(), { _, json ->
        posted.add(JSONObject(json))
        answer
    }, { _, _ -> }, {}, { "k${++ids}" }, { 1_000L }, { Readable.YES }).also { it.resume() }

    private val forwarder = Forwarder(outbox, { target, from ->
        copied.add("$target $from")
        copy
    }, { if (it == "secret") Readable.NO else Readable.YES }, { "f${++ids}" })

    private val picture = Attached("image", "a.webp", "old")

    // Requirement: E2E-38
    @Test
    fun a_picture_is_not_copied_into_a_chat_that_takes_nothing_readable() {
        assertEquals(Passed.Failed(Failure("chat_encrypted")), forwarder.send(Passing("look", listOf(picture), null), "secret", ""))

        assertEquals(emptyList<String>(), copied)
        assertEquals(0, posted.size)
    }

    // no requirement: E2E-76's warning is not in the app, so what came sealed is not offered for passing on
    @Test
    fun a_message_that_came_sealed_is_not_passed_on_opened_or_not() {
        val said = ThreadMessage("m", 1, "c", "u2", "Lan", "secret words", 1_000L)
        val envelope = Envelope64(1, "d", "c2VhbGVk", "c2ln", null, 0)

        assertEquals(true, forwardable(said))
        assertEquals(false, forwardable(said.copy(envelope = envelope)))
        assertEquals(false, forwardable(said.copy(sealed = true)))
    }

    // Requirement: MSG-16
    @Test
    fun the_words_go_as_a_new_message_with_no_quote_and_the_note_after_them() {
        assertEquals(Passed.Sent, forwarder.send(Passing("hello", emptyList(), null), "d", "see this"))

        assertEquals(listOf("hello", "see this"), posted.map { it.getString("body") })
        assertEquals(false, posted[0].has("replyTo"))
    }

    // Requirement: MSG-25
    @Test
    fun passed_on_words_with_a_mention_say_that_they_name_nobody() {
        forwarder.send(Passing("@all come", emptyList(), null), "d", "@lan look")

        assertEquals(true, posted[0].getBoolean("noMentions"))
        // The note is the person's own.
        assertEquals(false, posted[1].has("noMentions"))
    }

    // Requirement: MSG-49
    @Test
    fun a_picture_is_copied_for_the_conversation_and_the_copy_is_named_in_the_message() {
        forwarder.send(Passing("", listOf(picture), null), "d", "")

        assertEquals(listOf("d old"), copied)
        assertEquals("new", posted.single().getJSONArray("attachments").getString(0))
    }

    // Requirement: MSG-49
    @Test
    fun nothing_is_sent_when_a_picture_cannot_be_copied() {
        copy = Answer(403, """{"error":"not_friends"}""")

        assertEquals(Passed.Failed(Failure("not_friends")), forwarder.send(Passing("look", listOf(picture), null), "d", "note"))

        assertEquals(0, posted.size)
        assertEquals(0, store.held.size)
    }

    // Requirement: MSG-49
    @Test
    fun a_refused_message_is_told_and_not_left_in_that_conversation_and_its_note_is_not_sent() {
        answer = Answer(403, """{"error":"not_friends"}""")

        assertEquals(Passed.Failed(Failure("not_friends")), forwarder.send(Passing("hello", emptyList(), null), "d", "note"))

        assertEquals(1, posted.size)
        assertEquals(0, store.held.size)
    }

    // Requirement: MSG-49, MSG-7
    @Test
    fun with_no_connection_the_words_and_the_note_wait() {
        answer = Answer(0, "")

        assertEquals(Passed.Queued, forwarder.send(Passing("hello", emptyList(), null), "d", "note"))

        assertEquals(listOf("hello", "note"), outbox.pending("d").map { it.body })
    }
}

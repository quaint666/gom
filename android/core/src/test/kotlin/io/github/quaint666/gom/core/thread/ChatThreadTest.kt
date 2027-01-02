package io.github.quaint666.gom.core.thread

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.ThreadStore
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** An open conversation between the phone's copies and the server. What the copies themselves do is LocalCopiesTest's. */
class ChatThreadTest {
    private class Store : ThreadStore {
        val held = sortedMapOf<Long, JSONObject>()
        var forgotten = false
        private var at: Long? = null
        override fun belongTo(user: String) {}
        override fun wipe() {}
        override fun keepList(user: String, json: String) {}
        override fun keptList(user: String): String? = null
        override fun cursors() = at?.let { mapOf("c" to it) }.orEmpty()
        override fun cursor(chat: String) = at ?: 0
        override fun begin(chat: String, at: Long) { this.at = this.at ?: at }
        override fun apply(chat: String, events: List<JSONObject>) {}
        override fun sent(chat: String, message: JSONObject) {}
        override fun page(chat: String, messages: List<JSONObject>, asOf: Long, before: Long?, hasMore: Boolean) {
            for (message in messages) held[message.getLong("seq")] = message
        }
        override fun messages(chat: String, from: Long) = held.tailMap(from).values.toList()
        override fun startOf(chat: String, count: Int, below: Long) = held.headMap(below).keys.toList().takeLast(count).firstOrNull()
        override fun remove(chat: String, message: String) {}
        override fun trimmed(chat: String) {}
        override fun forget(chat: String) { forgotten = true; held.clear() }
    }

    private val store = Store()
    private val asked = mutableListOf<String>()
    private var answer = Answer(0, "")
    private val thread = ChatThread("c", store) { asked.add(it); answer }
    private fun bodies() = thread.state.messages?.map { it.body }

    // Requirement: MSG-65
    @Test
    fun what_the_phone_kept_is_shown_before_the_server_is_asked_and_stays_with_no_connection() {
        store.held[1] = message(1, "kept")

        thread.restore()
        assertEquals(listOf("kept"), bodies())
        assertEquals(emptyList<String>(), asked)

        thread.load(1)
        assertEquals(listOf("kept"), bodies())
        assertEquals("network", thread.state.failure?.code)
    }

    // Requirement: MSG-65
    @Test
    fun the_servers_page_brings_what_was_kept_up_to_date() {
        store.held[1] = message(1, "kept")
        thread.restore()
        answer = Answer(200, history(message(1, "kept"), message(2, "since")))

        thread.load(2)

        assertEquals(listOf("kept", "since"), bodies())
        assertEquals("/api/conversations/c/messages", asked.single())
        assertEquals(false, thread.state.hasOlder)
    }

    // Requirement: MSG-5
    @Test
    fun older_messages_are_asked_for_by_the_number_of_the_oldest_shown() {
        answer = Answer(200, history(message(51), message(52), hasMore = true))
        thread.restore()
        thread.load(52)
        assertEquals(true, thread.state.hasOlder)
        answer = Answer(200, history(message(49), message(50)))

        thread.older()

        assertEquals("/api/conversations/c/messages?before=51", asked.last())
        assertEquals(listOf(49L, 50L, 51L, 52L), thread.state.messages?.map { it.seq })
        assertEquals(false, thread.state.hasOlder)
    }

    // Requirement: MSG-65
    @Test
    fun older_messages_the_phone_holds_are_reached_with_no_connection() {
        for (seq in 1L..120L) store.held[seq] = message(seq)
        thread.restore()
        assertEquals(71L, thread.state.messages?.first()?.seq)
        thread.load(120)

        thread.older()

        assertEquals(21L, thread.state.messages?.first()?.seq)
        assertEquals(true, thread.state.hasOlder)
    }

    // Requirement: MSG-65
    @Test
    fun a_conversation_the_person_is_no_longer_in_leaves_the_phone() {
        store.held[1] = message(1, "kept")
        thread.restore()
        answer = Answer(404, "")

        thread.load(1)

        assertEquals(true, store.forgotten)
        assertEquals(true, thread.state.gone)
        assertEquals(emptyList<ThreadMessage>(), thread.state.messages)
    }
}

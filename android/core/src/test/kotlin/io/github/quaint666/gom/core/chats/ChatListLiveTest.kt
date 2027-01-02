package io.github.quaint666.gom.core.chats

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.ChatStore
import io.github.quaint666.gom.core.live.FakeTimers
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** What the socket tells, laid over the list and the phone's copies. */
class ChatListLiveTest {
    private class Store : ChatStore {
        val held = mutableMapOf<String, Long>()
        val taken = mutableListOf<Long>()
        val forgotten = mutableListOf<String>()
        val trimmed = mutableListOf<String>()
        override fun trimmed(chat: String) { trimmed.add("$chat after ${taken.size}") }
        override fun belongTo(user: String) {}
        override fun wipe() {}
        override fun keepList(user: String, json: String) {}
        override fun keptList(user: String): String? = null
        override fun cursors() = held.toMap()
        override fun apply(chat: String, events: List<JSONObject>) {
            for (event in events) {
                taken.add(event.getLong("seq"))
                held[chat] = maxOf(held[chat] ?: 0, event.getLong("seq"))
            }
        }
        override fun remove(chat: String, message: String) {}
        override fun forget(chat: String) { forgotten.add(chat) }
    }

    private val store = Store()
    private val timers = FakeTimers()
    private val sent = mutableListOf<JSONObject>()
    private var asked = 0
    private var answer = list(chat("a"), chat("b", "Hoa"))
    private var whileAsking: () -> Unit = {}
    private val chats: ChatList = ChatList("me", store, {
        asked++
        val now = answer
        whileAsking()
        Answer(200, now)
    }, timers, { sent.add(JSONObject(it)) }, { 10 })

    private fun row(id: String) = chats.state.chats!!.first { it.id == id }
    private fun order() = chats.state.chats!!.map { it.id }

    private fun event(chat: String, seq: Long, kind: String = "created", body: String = "hello", from: String = "u2",
        more: JSONObject.() -> Unit = {}) = chats.frame(JSONObject().put("t", "event").put("c", chat).put("event",
        JSONObject().put("seq", seq).put("kind", kind).put("message", JSONObject().put("id", "m$seq").put("seq", seq)
            .put("body", body).put("createdAt", "2026-12-01T09:00:00+00:00").put("sender", JSONObject().put("id", from))
            .apply(more))).toString())

    // Requirement: MSG-6
    @Test
    fun a_new_message_moves_its_chat_up_and_counts_one_to_read_but_not_your_own() {
        chats.refresh()

        event("b", 2, body = "a long message indeed")
        event("b", 2, body = "a long message indeed")

        assertEquals(listOf("b", "a"), order())
        assertEquals("a long mes", row("b").lastMessage?.body)
        assertEquals(1, row("b").unread)
        event("a", 2, from = "me")
        assertEquals(listOf("a", "b"), order())
        assertEquals(0, row("a").unread)
    }

    // Requirement: MSG-65, MSG-66
    @Test
    fun a_trim_notice_takes_the_phones_copies_of_that_chat_before_it_is_kept() {
        store.held["a"] = 4
        chats.refresh()

        event("a", 5)
        event("a", 6, more = { put("notice", JSONObject().put("type", "messagesTrimmed")) })
        chats.frame(JSONObject().put("t", "events").put("c", "a").put("hasMore", false).put("events", org.json.JSONArray()
            .put(JSONObject().put("seq", 7).put("kind", "created").put("message", JSONObject().put("id", "m7").put("seq", 7)
                .put("notice", JSONObject().put("type", "filesTrimmed"))))).toString())

        assertEquals(listOf("a after 1", "a after 2"), store.trimmed)
        assertEquals(listOf(5L, 6L, 7L), store.taken)
    }

    // Requirement: MSG-10, MSG-61
    @Test
    fun a_message_taken_back_or_removed_leaves_its_words_without_moving_its_chat() {
        answer = list(chat("a") { put("unread", 1).put("lastReadSeq", 0).last(said("words")) }, chat("b"))
        chats.refresh()

        event("a", 2, "deleted", "", more = { put("seq", 1).put("deleted", true).put("removed", true) })

        assertEquals("", row("a").lastMessage?.body)
        assertEquals(true, row("a").lastMessage?.removed)
        assertEquals(0, row("a").unread)
        assertEquals(listOf("a", "b"), order())
    }

    // Requirement: MSG-26
    @Test
    fun a_new_message_that_names_you_marks_its_chat() {
        answer = list(chat("g", "Family", "group"))
        chats.refresh()

        event("g", 2) { put("mentionsAll", true) }

        assertEquals(true, row("g").mentioned)
    }

    // Requirement: DLV-1
    @Test
    fun a_skipped_number_or_a_chat_not_known_fetches_the_list_again() {
        chats.refresh()

        event("a", 3)
        assertEquals(2, asked)

        event("zzz", 1)
        assertEquals(3, asked)
    }

    // Requirement: DLV-11
    @Test
    fun being_told_the_chats_changed_fetches_the_list_again() {
        chats.refresh()
        answer = list(chat("c", "New group", "group"))

        chats.frame("""{"t":"conversations"}""")

        assertEquals(listOf("c"), order())
    }

    // Requirement: DLV-1
    @Test
    fun a_message_that_came_while_the_list_was_being_fetched_is_not_lost_to_the_older_answer() {
        chats.refresh()
        whileAsking = {
            whileAsking = {}
            event("b", 2, body = "meanwhile")
        }

        chats.refresh()

        assertEquals("meanwhile", row("b").lastMessage?.body)
        assertEquals(1, row("b").unread)
    }

    // Requirement: DLV-12
    @Test
    fun connected_again_each_chat_held_on_the_phone_is_asked_for_what_it_missed_one_at_a_time() {
        store.held.putAll(mapOf("a" to 4L, "b" to 7L, "gone" to 2L))
        answer = list(chat("a") { put("lastSeq", 6) }, chat("b") { put("lastSeq", 9) })

        chats.connected()

        assertEquals(listOf("gone"), store.forgotten)
        assertEquals("""a after 4""", sent.single().let { "${it.getString("c")} after ${it.getLong("after")}" })
        chats.frame("""{"t":"events","c":"a","events":[{"seq":5,"kind":"created"}],"hasMore":true}""")
        assertEquals(5L, sent.last().getLong("after"))
        chats.frame("""{"t":"error","c":"a","error":"slow_down"}""")
        assertEquals(2, sent.size)
        timers.pass(1_000)
        assertEquals(3, sent.size)
        chats.frame("""{"t":"events","c":"a","events":[{"seq":6,"kind":"created"}],"hasMore":false}""")
        assertEquals("b", sent.last().getString("c"))
        assertEquals(listOf(5L, 6L), store.taken)
    }

    // Requirement: DLV-1
    @Test
    fun a_copy_is_not_taken_past_a_gap_the_missing_events_are_asked_for() {
        store.held["a"] = 1
        chats.refresh()

        event("a", 3)

        assertEquals(emptyList<Long>(), store.taken)
        assertEquals(1L, sent.single().getLong("after"))
    }

    // no requirement: frames the app does not know are passed over (PLT-41 is tested on the frames themselves)
    @Test
    fun a_frame_not_known_changes_nothing() {
        chats.refresh()

        chats.frame("""{"t":"something-new","c":"a"}""")
        chats.frame("not a frame")

        assertEquals(1, asked)
        assertEquals(listOf("a", "b"), order())
    }
}

package io.github.quaint666.gom.core.chats

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.ChatStore
import io.github.quaint666.gom.core.live.FakeTimers
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** A group's threads as the app holds them: named by the group's row of the list, and drawn as their group. */
class ThreadsTest {
    private class Store : ChatStore {
        var kept: String? = null
        var held = mapOf<String, Long>()
        val forgotten = mutableListOf<String>()
        override fun belongTo(user: String) {}
        override fun wipe() {}
        override fun keepList(user: String, json: String) { kept = json }
        override fun keptList(user: String) = kept
        override fun cursors() = held
        override fun apply(chat: String, events: List<JSONObject>) {}
        override fun remove(chat: String, message: String) {}
        override fun trimmed(chat: String) {}
        override fun forget(chat: String) { forgotten.add(chat) }
    }

    private val rows = list(chat("g", "Nhà", kind = "group") {
        put("threads", JSONArray().put("t").put("u")).put("threadUnread", 3)
    })
    private val store = Store()
    private var asked = 0
    private fun open() = ChatList("me", store, { asked++; Answer(200, rows) }, FakeTimers(), {}, { 200 }).also { it.refresh() }

    // Requirement: THR-1
    @Test
    fun a_thread_of_the_list_is_its_groups_chat_under_its_own_name() {
        val chats = open().state.chats.orEmpty()
        val held = GroupThread.parse("""{"threads":[{"id":"t","name":"Cơm tối","startedBy":"lan","lastSeq":7,"lastReadSeq":4,
            "replies":6,"unread":2,"closed":true}]}""")!!.single()

        val thread = chats.find("t", held)!!

        assertEquals("Cơm tối", thread.title)
        assertEquals("g", thread.home)
        assertEquals(true, thread.group)
        assertEquals(InThread("g", closed = true, startedBy = "lan"), thread.thread)
        assertEquals(listOf(7L, 4L, 2L), listOf(thread.lastSeq, thread.lastReadSeq, thread.unread.toLong()))
        assertEquals("Nhà", chats.find("u")?.title)
        assertNull(chats.find("x"))
    }

    // Requirement: THR-16
    @Test
    fun a_thread_of_the_list_of_threads_carries_its_last_message_with_who_wrote_it() {
        val held = GroupThread.parse("""{"threads":[{"id":"t","name":"Cơm","lastMessage":{"seq":2,"body":"11 giờ",
            "sender":{"id":"lan","displayName":"Lan"}}},{"id":"u","name":"Vé","lastMessage":null}]}""")!!

        assertEquals("11 giờ" to "Lan", held[0].lastMessage?.let { it.body to it.senderName })
        assertNull(held[1].lastMessage)
        assertEquals("11 giờ", open().state.chats!!.find("t", held[0])?.lastMessage?.body)
    }

    // Requirement: THR-12
    @Test
    fun a_groups_row_counts_what_is_unread_in_the_threads_followed() {
        assertEquals(3, open().state.chats?.single()?.threadUnread)
    }

    // Requirement: THR-1
    @Test
    fun asking_for_the_list_again_keeps_what_the_phone_holds_of_a_thread() {
        store.held = mapOf("g" to 1L, "t" to 1L, "gone" to 1L)

        open()

        assertEquals(listOf("gone"), store.forgotten)
    }

    // Requirement: THR-12
    @Test
    fun reading_a_thread_on_another_device_asks_for_the_list_again() {
        val list = open()
        val before = asked

        list.frame("""{"t":"readMine","c":"t","seq":7}""")

        assertEquals(before + 1, asked)
    }
}

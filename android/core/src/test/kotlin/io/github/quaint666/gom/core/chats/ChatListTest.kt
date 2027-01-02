package io.github.quaint666.gom.core.chats

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.ChatStore
import io.github.quaint666.gom.core.live.FakeTimers
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The list as the app holds it: what was kept, and what the server says. */
class ChatListTest {
    private class Store : ChatStore {
        var kept: String? = null
        override fun belongTo(user: String) {}
        override fun wipe() { kept = null }
        override fun keepList(user: String, json: String) { kept = json }
        override fun keptList(user: String) = kept
        override fun cursors() = emptyMap<String, Long>()
        override fun apply(chat: String, events: List<JSONObject>) {}
        override fun remove(chat: String, message: String) {}
        override fun trimmed(chat: String) {}
        override fun forget(chat: String) {}
    }

    private val store = Store()
    private var answer = Answer(200, list(chat("a") { last(said("secret words one")) }))
    private fun open() = ChatList("me", store, { answer }, FakeTimers(), {}, { 200 })
    private fun ChatList.bodies() = state.chats.orEmpty().map { it.lastMessage?.body }

    // Requirement: MSG-62
    @Test
    fun the_list_it_last_had_is_there_with_no_connection_and_says_so() {
        open().refresh()
        answer = Answer(0, "")

        val again = open()
        again.restore()
        assertEquals(listOf("secret words one"), again.bodies())
        again.refresh()

        assertEquals(listOf("secret words one"), again.bodies())
        assertTrue(again.state.offline)
    }

    // Requirement: MSG-62
    @Test
    fun with_nothing_kept_there_is_no_list_until_the_server_gives_one() {
        answer = Answer(0, "")
        val list = open()

        list.restore()
        list.refresh()

        assertNull(list.state.chats)
        assertTrue(list.state.offline)
    }

    // no requirement: what is kept for a chat whose words are hidden or run out, which the copies' own lines (MSG-65) will cover
    @Test
    fun the_words_of_a_hidden_or_disappearing_chat_are_not_kept() {
        answer = Answer(200, list(
            chat("a") { put("wordsHidden", true).last(said("secret words one")) },
            chat("b") { put("disappearSeconds", 3600).last(said("secret words two")) },
        ))

        open().refresh()

        assertFalse(store.kept!!.contains("secret words"))
    }

    // Requirement: MSG-62
    @Test
    fun a_server_that_fails_leaves_what_was_kept_and_one_that_refuses_the_sign_in_is_told() {
        val list = open()
        list.refresh()

        answer = Answer(500, "")
        list.refresh()
        assertEquals(listOf("secret words one"), list.bodies())
        assertEquals("server", list.state.failure?.code)
        assertFalse(list.state.offline)

        answer = Answer(401, "")
        list.refresh()
        assertTrue(list.state.ended)
    }

    // no requirement: an answer that arrives after the person left
    @Test
    fun a_closed_list_keeps_nothing_more() {
        val list = open()
        list.close()

        list.refresh()

        assertNull(store.kept)
    }

    // Requirement: MSG-64
    @Test
    fun fetching_again_keeps_what_is_shown_until_the_new_list_replaces_it() {
        lateinit var chats: ChatList
        var during: List<String?>? = null
        chats = ChatList("me", store, { during = chats.state.chats?.map { it.lastMessage?.body }; answer }, FakeTimers(), {}, { 200 })
        chats.refresh()
        val seen = mutableListOf<List<String?>?>()
        chats.listen { state -> seen.add(state.chats?.map { it.lastMessage?.body }) }
        answer = Answer(200, list(chat("a") { last(said("new words")) }))

        chats.refresh()

        assertEquals(listOf("secret words one"), during)
        assertEquals(listOf(listOf("secret words one"), listOf("new words")), seen)
    }
}

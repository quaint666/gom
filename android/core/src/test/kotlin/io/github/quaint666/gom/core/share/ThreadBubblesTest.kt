package io.github.quaint666.gom.core.share

import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.chats.chat
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ThreadBubblesTest {
    private fun group(more: JSONObject.() -> Unit = {}) = checkNotNull(Conversation.of(chat("g", kind = "group") {
        put("threads", JSONArray(listOf("t")))
        more()
    }))

    // Requirement: NOT-28
    @Test
    fun a_thread_of_a_hidden_group_has_no_bubble() {
        assertTrue(mayBubble(listOf(group()), "t"))
        assertFalse(mayBubble(listOf(group { put("hidden", true) }), "t"))
        assertFalse(mayBubble(listOf(group { put("wordsHidden", true) }), "t"))
    }

    // Requirement: NOT-28
    @Test
    fun hiding_a_group_takes_the_bubbles_of_its_threads_too() {
        assertEquals(setOf("g", "t"), bubbleless(listOf(group { put("hidden", true) })))
    }

    // Requirement: NOT-27
    @Test
    fun a_threads_shortcut_stays_while_its_group_may_have_one() {
        assertEquals(setOf("g", "t"), eligible(listOf(ChatShortcut("g", "Nhà", share = true, threads = listOf("t")))))
    }

    // Requirement: PLT-53
    @Test
    fun a_message_does_not_take_a_chat_out_of_the_share_sheet() {
        val held = ChatShortcut("c", "Lan", share = true)
        assertNull(ensured(held, "c", "Lan"))
        assertEquals(ChatShortcut("c", "Lan Anh", share = true), ensured(held, "c", "Lan Anh"))
        assertEquals(ChatShortcut("c", "Lan", share = false), ensured(null, "c", "Lan"))
    }
}

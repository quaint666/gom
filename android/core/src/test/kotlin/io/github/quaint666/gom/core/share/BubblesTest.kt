package io.github.quaint666.gom.core.share

import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.chats.chat
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.json.JSONObject

class BubblesTest {
    private fun row(more: JSONObject.() -> Unit = {}) = checkNotNull(Conversation.of(chat("c", more = more)))

    // Requirement: NOT-28
    @Test
    fun a_hidden_chat_or_one_with_hidden_words_has_no_bubble() {
        assertTrue(bubbles(row()))
        assertFalse(bubbles(row { put("hidden", true) }))
        assertFalse(bubbles(row { put("wordsHidden", true) }))
        assertFalse(bubbles(null))
    }
}

package io.github.quaint666.gom.core.notify

import io.github.quaint666.gom.core.Answer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** What a notification opens, and whether it offers Reply. */
class TappedTest {
    private val chat = "0198c0de-0000-7000-8000-000000000001"

    private fun list(hidden: Boolean) = Answer(200, """[{"id":"$chat","wordsHidden":$hidden}]""")

    // Requirement: NOT-23, NOT-9
    @Test
    fun a_tap_opens_the_chat_named_and_anything_else_opens_chats() {
        assertEquals(chat, tappedChat("/c/$chat"))
        assertEquals(null, tappedChat("/friends"))
        assertEquals(null, tappedChat("/c/../settings"))
    }

    // Requirement: NOT-25
    @Test
    fun reply_is_offered_only_where_the_words_are_shown() {
        assertTrue(mayReply("words", chat, list(hidden = false)))
        assertFalse(mayReply("words", chat, list(hidden = true)))
        assertFalse(mayReply("name", chat, list(hidden = false)))
        assertFalse(mayReply("nothing", chat, list(hidden = false)))
        // With no answer whether the words are hidden is not known.
        assertFalse(mayReply("words", chat, Answer(0, "")))
    }
}

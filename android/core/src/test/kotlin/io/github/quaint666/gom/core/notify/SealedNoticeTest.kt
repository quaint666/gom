package io.github.quaint666.gom.core.notify

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.e2e.Content
import io.github.quaint666.gom.core.e2e.Opened
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The words of an encrypted message's notification. */
class SealedNoticeTest {
    private var hidden = false
    private var opened: Opened? = Opened(Content.Words("dinner at seven"), unchecked = false)

    private fun list() = Answer(200, """[{"id":"c","kind":"direct","wordsHidden":$hidden}]""")

    private val page = """{"messages":[{"id":"m","seq":7,"clientId":"k","sender":{"id":"lan","displayName":"Lan"},"body":"",
        "createdAt":"2026-12-01T10:00:00Z","sealed":{"keyNumber":1,"device":"d","ciphertext":"AA==","signature":"AA=="}}],"hasMore":false}"""

    private fun notice(level: String = "words", chars: Int = 0) =
        sealedNotice(level, "c", "m", 7, chars, list(), { Answer(200, page) }) { _, _ -> opened }

    // Requirement: E2E-62
    @Test
    fun at_the_level_words_the_message_is_opened_for_the_notification() {
        assertEquals(SealedNotice("dinner at seven", sticker = false, direct = true), notice())
        assertEquals("dinner", notice(chars = 6)?.words)
    }

    // Requirement: THR-15
    @Test
    fun a_thread_is_opened_as_a_chat_of_its_group_and_takes_no_reply_as_a_one_to_one_chat_would() {
        val adopted = mutableListOf<Pair<String, String>>()
        val list = Answer(200, """[{"id":"g","kind":"group","threads":["c"]}]""")

        val found = sealedNotice("words", "c", "m", 7, 0, list, { Answer(200, page) }, { t, g -> adopted.add(t to g) }) { _, _ -> opened }

        assertEquals(SealedNotice("dinner at seven", sticker = false, direct = false), found)
        assertEquals(listOf("c" to "g"), adopted)
    }

    // Requirement: E2E-62, MSG-51
    @Test
    fun no_words_at_a_lower_level_or_for_a_chat_whose_words_are_hidden() {
        assertNull(notice(level = "name"))
        assertNull(notice(level = "nothing"))
        hidden = true
        assertNull(notice())
    }

    // Requirement: E2E-62
    @Test
    fun no_words_of_a_message_that_does_not_open_or_whose_sender_is_not_checked() {
        opened = null
        assertNull(notice())
        opened = Opened(Content.Words("dinner at seven"), unchecked = true)
        assertNull(notice())
    }
}

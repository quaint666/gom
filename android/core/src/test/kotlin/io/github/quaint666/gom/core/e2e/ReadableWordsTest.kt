package io.github.quaint666.gom.core.e2e

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.Kept
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.last
import io.github.quaint666.gom.core.chats.said
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Whether readable words may go into a chat. */
class ReadableWordsTest {
    @get:Rule val folder = TemporaryFolder()

    private var encryption: Boolean? = true
    private var keys = Answer(200, """{"number":0}""")
    private val asked = mutableListOf<String>()
    private val rows = listOf(chat("d"), chat("g", "Nhà", kind = "group"), chat("a", "Gom", kind = "announce"),
        chat("s") { last(said("") { put("sealed", JSONObject().put("keyNumber", 1)) }) }).associate { it.getString("id") to Conversation.of(it) }

    private fun words() = ReadableWords(Kept(folder.root), { encryption }, rows::get) { asked.add(it); keys }

    // Requirement: E2E-38
    @Test
    fun with_encryption_on_a_one_to_one_chat_takes_nothing_readable_and_the_announcements_do() {
        assertEquals(Readable.NO, words().judge("d"))
        assertEquals("chat_encrypted", words().refusal("d")?.code)
        assertEquals(Readable.YES, words().judge("a"))
        encryption = false
        assertEquals(Readable.YES, words().judge("d"))
    }

    // Requirement: E2E-38
    @Test
    fun nothing_is_taken_as_readable_before_the_chat_and_the_server_are_known() {
        assertEquals(Readable.UNKNOWN, words().judge("x"))
        encryption = null
        assertEquals(Readable.UNKNOWN, words().judge("d"))
    }

    // Requirement: E2E-38
    @Test
    fun a_group_takes_nothing_readable_once_it_has_keys() {
        assertEquals(Readable.YES, words().judge("g"))
        keys = Answer(0, "")
        assertEquals(Readable.UNKNOWN, words().judge("g"))
        keys = Answer(200, """{"number":2}""")
        assertEquals(Readable.NO, words().judge("g"))
        assertEquals("/api/keys/chats/g?after=2147483647", asked.last())
    }

    // Requirement: E2E-38
    @Test
    fun a_chat_once_seen_to_be_encrypted_stays_so_whatever_the_server_says_later() {
        keys = Answer(200, """{"number":2}""")
        words().judge("g")
        words().judge("s")
        keys = Answer(200, """{"number":0}""")
        encryption = false

        assertEquals(Readable.NO, words().judge("g"))
        assertEquals(Readable.NO, words().judge("s"))
    }
}

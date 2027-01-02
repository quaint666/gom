package io.github.quaint666.gom.core.e2e

import io.github.quaint666.gom.core.Kept
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.last
import io.github.quaint666.gom.core.chats.said
import io.github.quaint666.gom.core.chats.threadOf
import java.io.File
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Whether readable words may go into a chat. */
class ReadableWordsTest {
    @get:Rule val folder = TemporaryFolder()

    private var encryption: Boolean? = true
    private val rows = listOf(chat("d"), chat("g", "Nhà", kind = "group"), chat("a", "Gom", kind = "announce"),
        chat("s") { last(said("") { put("sealed", JSONObject().put("keyNumber", 1)) }) }).associate { it.getString("id") to Conversation.of(it) }

    private fun words() = ReadableWords(Kept(folder.root), { encryption }, rows::get)

    // Requirement: E2E-38
    @Test
    fun the_decisions_the_web_makes_too() {
        val cases = JSONObject(File("../../tests/vectors/decisions.json").readText()).getJSONArray("readable")
        val ids = mapOf("direct" to "d", "group" to "g", "announcements" to "a", "unlisted" to "x")
        for (at in 0 until cases.length()) {
            val case = cases.getJSONObject(at)
            var id = ids.getValue(case.getString("chat"))
            val listed = rows.toMutableMap()
            if (case.optBoolean("thread")) listed["t"] = rows.getValue(id)!!.threadOf("t").also { id = "t" }
            val words = ReadableWords(Kept(folder.newFolder()), { true }, listed::get)
            if (case.optBoolean("seenSealed")) words.sealed(id)

            assertEquals(case.getString("says"), case.getBoolean("goes"), words.judge(id) == Readable.YES)
        }
    }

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

    // Requirement: E2E-38, E2E-107
    @Test
    fun a_group_takes_nothing_readable_even_before_it_has_keys() {
        assertEquals(Readable.NO, words().judge("g"))
        assertEquals("chat_encrypted", words().refusal("g")?.code)
        encryption = false
        assertEquals(Readable.YES, words().judge("g"))
    }

    // Requirement: THR-15
    @Test
    fun a_thread_takes_nothing_readable_as_its_group_takes_none() {
        val thread = rows.getValue("g")!!.threadOf("t")
        val judged = ReadableWords(Kept(folder.root), { encryption }, { if (it == "t") thread else rows[it] })

        assertEquals(Readable.NO, judged.judge("t"))
    }

    // Requirement: E2E-38
    @Test
    fun a_chat_once_seen_to_be_encrypted_stays_so_whatever_the_server_says_later() {
        words().sealed("g")
        words().judge("s")
        words().sealed("a")
        encryption = false

        assertEquals(Readable.NO, words().judge("g"))
        assertEquals(Readable.NO, words().judge("s"))
        assertEquals(Readable.NO, words().judge("a"))
    }
}

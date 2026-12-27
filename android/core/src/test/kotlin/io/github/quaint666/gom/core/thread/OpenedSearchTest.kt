package io.github.quaint666.gom.core.thread

import io.github.quaint666.gom.core.Answer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Searching an encrypted chat on the phone. */
class OpenedSearchTest {
    private fun message(seq: Int) = """{"id":"m$seq","seq":$seq,"clientId":"k$seq","sender":{"id":"lan","displayName":"Lan"},
        "body":"","createdAt":"2026-12-0${seq}T10:00:00Z","sealed":{"keyNumber":1,"device":"d","ciphertext":"AA==","signature":"AA=="}}"""

    private val words = mapOf("m1" to "Phở tonight", "m2" to "see you", "m3" to "pho was good", "m4" to "ok")
    private val asked = mutableListOf<String>()
    private val found = mutableListOf<Pair<List<String>, Boolean>>()

    private fun ask(path: String): Answer {
        asked.add(path)
        val page = if ("before=" in path) listOf(1, 2) else listOf(3, 4)
        return Answer(200, """{"messages":[${page.joinToString(",") { message(it) }}],"hasMore":${"before=" !in path}}""")
    }

    private fun search(most: Int = 30, wanted: () -> Boolean = { true }) =
        searchOpened(::ask, "c", "pho", most, { words[it.id] }, wanted) { sofar ->
            found.add(sofar.messages.map { it.body } to (sofar.reached == null))
        }

    // Requirement: E2E-61, E2E-8
    @Test
    fun the_phone_reads_back_newest_first_and_the_words_searched_for_are_never_sent() {
        assertNull(search())

        // Each page's matches as they come; the second page reaches the start of the chat.
        assertEquals(listOf(listOf("pho was good") to false, listOf("pho was good", "Phở tonight") to true), found)
        assertEquals(listOf("/api/conversations/c/messages?limit=100", "/api/conversations/c/messages?limit=100&before=3"), asked)
    }

    // Requirement: E2E-61, MSG-17
    @Test
    fun it_stops_at_the_most_results_and_when_it_is_closed() {
        search(most = 1)
        assertEquals(1, asked.size)

        asked.clear()
        var open = true
        searchOpened(::ask, "c", "pho", 30, { words[it.id] }, { open }) { open = false }
        assertEquals(1, asked.size)
    }
}

package io.github.quaint666.gom.core.thread

import org.junit.Assert.assertEquals
import org.junit.Test

/** The addresses found in a message, as the pages find them. */
class LinksTest {
    private fun found(body: String) = links(body).map { body.substring(it.start, it.end) to it.url }

    // Requirement: MSG-19
    @Test
    fun web_addresses_are_links_without_the_sentences_own_punctuation() {
        assertEquals(listOf("https://example.com/a?b=1" to "https://example.com/a?b=1"), found("see https://example.com/a?b=1."))
        assertEquals(listOf("www.example.com" to "https://www.example.com"), found("(www.example.com)"))
        assertEquals(listOf("http://example.com/x_(y)" to "http://example.com/x_(y)"), found("http://example.com/x_(y), then"))
    }

    // Requirement: MSG-19
    @Test
    fun other_schemes_and_addresses_with_a_name_before_the_host_stay_plain() {
        assertEquals(emptyList<Pair<String, String>>(), found("javascript:alert(1) ftp://example.com mailto:a@example.com"))
        assertEquals(emptyList<Pair<String, String>>(), found("https://bank.example.com" + "@" + "evil.example.net/login"))
        assertEquals(emptyList<Pair<String, String>>(), found("xwww.example.com http://localhost"))
    }
}

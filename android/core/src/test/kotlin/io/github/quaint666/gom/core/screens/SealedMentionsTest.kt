package io.github.quaint666.gom.core.screens

import io.github.quaint666.gom.core.thread.ThreadMessage
import io.github.quaint666.gom.core.thread.message
import org.junit.Assert.assertEquals
import org.junit.Test

/** The mentions beside an encrypted message, against what its opened words hold. */
class SealedMentionsTest {
    private fun said(words: String) = ThreadMessage.of(message(1))!!.copy(body = words, mentions = listOf("u1", "u3"), mentionsAll = true)

    // Requirement: MSG-23
    @Test
    fun a_mention_of_you_or_of_everyone_stands_only_where_the_words_hold_it() {
        val without = said("hello @Lan").heldMentions("u1") { "Minh" }
        val with = said("@Minh, @all").heldMentions("u1") { "Minh" }

        assertEquals(listOf("u3") to false, without.mentions to without.mentionsAll)
        assertEquals(listOf("u1", "u3") to true, with.mentions to with.mentionsAll)
    }
}

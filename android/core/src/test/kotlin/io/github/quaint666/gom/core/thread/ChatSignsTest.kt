package io.github.quaint666.gom.core.thread

import io.github.quaint666.gom.core.groups.Member
import io.github.quaint666.gom.shared.EnWords
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Typing, seen, mentions, big emoji and the words a search marks. The people are made up. */
class ChatSignsTest {
    private fun member(id: String, name: String, me: Boolean = false) = Member(id, name, null, me, "member", false, null, "none")

    private val members = listOf(member("u1", "Minh Tâm", me = true), member("u2", "Lan"), member("u3", "Đào"))

    // Requirement: MED-12
    @Test
    fun one_to_three_emoji_and_nothing_else_are_large() {
        for (body in listOf("👍", "❤️ 😂", "👨‍👩‍👧‍👦", "🇻🇳🇻🇳🇻🇳", "👍🏽👍🏽👍🏽")) assertTrue(body, onlyEmoji(body))
        for (body in listOf("", "  ", "👍👍👍👍", "ok 👍", "1", "1️⃣", ":)")) assertFalse(body, onlyEmoji(body))
    }

    // Requirement: MSG-22
    @Test
    fun typing_names_three_in_the_order_they_began_and_counts_the_rest() {
        var typers = emptyList<Typer>()
        for (name in listOf("An", "Bình", "Chi", "Dũng", "Em")) typers = typers.typed(name, name, 1)
        typers = typers.typed("An", "An", 2)

        assertEquals("An, Bình, Chi and 2 others are typing…", typingText(typers, direct = false, EnWords))
        assertEquals("typing…", typingText(typers, direct = true, EnWords))
        assertNull(typingText(emptyList(), direct = false, EnWords))
    }

    // Requirement: MSG-22
    @Test
    fun it_is_said_at_most_every_three_seconds() {
        var now = 0L
        val pace = TypingPace { now }

        assertTrue(pace.due())
        now = 2_999
        assertFalse(pace.due())
        now = 3_000
        assertTrue(pace.due())
    }

    // Requirement: MSG-23
    @Test
    fun an_at_where_a_word_begins_offers_everyone_and_the_others_narrowed_without_accents() {
        assertEquals(Typed(3, "da"), mentionAt("hi @da", 6))
        assertNull(mentionAt("a@b", 3))
        assertNull(mentionAt("@Lan now", 8))
        assertEquals(listOf("@all", "@Lan", "@Đào"), mentionChoices(members, "", "Notify the whole group").map { it.written })
        assertEquals(listOf("@Đào"), mentionChoices(members, "dao", "Notify the whole group").map { it.written })
    }

    // Requirement: MSG-23
    @Test
    fun only_a_chosen_name_still_written_as_a_word_is_a_mention() {
        assertEquals(listOf("u2"), mentionedIds("@lan, look", setOf("u2", "u3"), members))
        assertEquals(emptyList<String>(), mentionedIds("@Lantern", setOf("u2"), members))
        assertEquals(emptyList<String>(), mentionedIds("mail@Lan", setOf("u2"), members))
    }

    // Requirement: MSG-27
    @Test
    fun the_words_found_are_marked_whatever_their_capitals_and_accents() {
        assertEquals(listOf("Phở", " ở ", "Hà", " ", "Nội"), markWords("Phở ở Hà Nội", "noi pho ha").map { it.text })
        assertEquals(listOf("Phở", "Hà", "Nội"), markWords("Phở ở Hà Nội", "noi pho ha").filter { it.hit }.map { it.text })
        val long = "x".repeat(300) + " phở"
        assertTrue(markedExcerpt(long, "pho").any { it.hit && it.text == "phở" })
        assertTrue(markedExcerpt(long, "pho").first().text.startsWith("…"))
    }

    // Requirement: MSG-37
    @Test
    fun seen_stands_only_under_your_own_newest_message_with_nothing_on_its_way() {
        val mine = ThreadMessage.of(message(2, from = "u1"))!!
        val theirs = ThreadMessage.of(message(1))!!
        val reads = Reads(read = mapOf("u2" to 2L), enabled = true)

        assertEquals(listOf("u2"), seen(listOf(theirs, mine), emptyList(), reads, "u1")?.readers)
        assertNull(seen(listOf(mine, ThreadMessage.of(message(3))!!), emptyList(), reads, "u1"))
        assertNull(seen(listOf(mine), listOf(mine.copy(clientId = "new", state = SendState.QUEUED)), reads, "u1"))
        assertNull(seen(listOf(mine.copy(deleted = true)), emptyList(), reads, "u1"))
        assertNull(seen(listOf(mine), emptyList(), reads.copy(enabled = false), "u1"))
    }
}

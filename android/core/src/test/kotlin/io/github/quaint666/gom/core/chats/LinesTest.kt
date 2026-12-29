package io.github.quaint666.gom.core.chats

import io.github.quaint666.gom.shared.EnWords
import java.time.Instant
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Test

/** What a row says, in the words the pages use. */
class LinesTest {
    private val zone = ZoneId.of("Asia/Ho_Chi_Minh")
    private val now = Instant.parse("2026-12-10T05:00:00Z").toEpochMilli()

    private fun line(kind: String = "direct", more: org.json.JSONObject.() -> Unit) =
        preview(Conversation.of(chat("c", kind = kind, more = more))!!, "me", EnWords)

    // Requirement: MSG-53
    @Test
    fun a_row_says_the_time_today_then_yesterday_then_the_date() {
        fun at(time: String) = listTime(Instant.parse(time).toEpochMilli(), now, zone, EnWords)

        assertEquals("08:05", at("2026-12-10T01:05:00Z"))
        assertEquals("Yesterday", at("2026-12-09T01:05:00Z"))
        assertEquals("8/12", at("2026-12-08T01:05:00Z"))
        assertEquals("8/12/2025", at("2025-12-08T01:05:00Z"))
    }

    // Requirement: MSG-53
    @Test
    fun the_speaker_is_named_before_a_groups_message_and_your_own() {
        assertEquals("Lan: hi", line("group") { last(said("hi")) })
        assertEquals("You: hi", line("group") { last(said("hi", from = "me")) })
        assertEquals("hi", line { last(said("hi")) })
        assertEquals("You: hi", line { last(said("hi", from = "me")) })
    }

    // Requirement: MSG-53
    @Test
    fun a_message_without_words_says_what_kind_it_was() {
        assertEquals("Sent a picture", line { last(said("") { put("attachment", "image") }) })
        assertEquals("Sent a video", line { last(said("") { put("attachment", "video") }) })
        assertEquals("Sent a file", line { last(said("") { put("attachment", "file") }) })
        assertEquals("Sent a sticker", line { last(said("") { put("sticker", "cat") }) })
        assertEquals("No messages yet", line {})
    }

    // Requirement: MSG-10
    @Test
    fun a_message_taken_back_is_shown_as_such() {
        val gone: org.json.JSONObject.() -> Unit = { put("deleted", true) }

        assertEquals("This message was taken back", line { last(said("", more = gone)) })
        assertEquals("You took back a message", line { last(said("", from = "me", more = gone)) })
        assertEquals("Lan took back a message", line("group") { last(said("", more = gone)) })
    }

    // Requirement: MSG-53
    @Test
    fun initials_and_their_colour_are_the_pages() {
        // Requirement: UX-26
        assertEquals("CT", initials("Claude (test)"))
        assertEquals("L", initials("- Lan -"))
        assertEquals("T", initials("(test)"))
        assertEquals("!", initials("!!"))
        assertEquals("MT", initials("Minh Tâm"))
        assertEquals("L", initials("lan"))
        assertEquals("ĐA", initials("  đức lê anh "))
        assertEquals("?", initials("  "))
        assertEquals(listOf(2, 3, 4, 5, 2), listOf("Minh Tâm", "Lan", "  ĐỨC anh ", "👨‍👩‍👧 Nhà", "Bố").map(::avatarTone))
    }
}

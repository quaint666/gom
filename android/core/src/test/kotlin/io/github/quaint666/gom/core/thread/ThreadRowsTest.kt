package io.github.quaint666.gom.core.thread

import io.github.quaint666.gom.core.e2e.Envelope64
import io.github.quaint666.gom.core.e2e.KeyLine
import io.github.quaint666.gom.core.e2e.LineKind
import io.github.quaint666.gom.shared.EnWords
import java.time.OffsetDateTime
import java.time.ZoneOffset
import org.junit.Assert.assertEquals
import org.junit.Test

/** The rows a thread is drawn from. */
class ThreadRowsTest {
    private val now = OffsetDateTime.parse("2026-12-02T12:00:00+00:00").toInstant().toEpochMilli()

    private fun said(seq: Long, time: String, from: String = "u2", day: String = "2026-12-02") =
        ThreadMessage.of(message(seq, from = from, at = "${day}T$time:00+00:00"))!!

    private fun rows(vararg messages: ThreadMessage, lastRead: Long = 0, unread: Int = 0) =
        threadRows(messages.toList(), emptyList(), "u1", lastRead, unread, now, ZoneOffset.UTC, EnWords)

    private fun drawn(rows: List<ThreadRow>) = rows.map {
        when (it) {
            is ThreadRow.Day -> it.label
            is ThreadRow.New -> "new ${it.count}"
            is ThreadRow.Notice -> "notice"
            is ThreadRow.Line -> it.text
            is ThreadRow.Said -> "${it.message.seq}" + (if (it.first) " first" else "") + if (it.last) " last" else ""
        }
    }

    // Requirement: MSG-55
    @Test
    fun a_pill_names_each_day_and_a_run_is_broken_by_time_sender_and_notice() {
        val notice = ThreadMessage.of(message(5, at = "2026-12-02T10:01:00+00:00") {
            put("notice", org.json.JSONObject().put("type", "left"))
        })!!
        val rows = rows(
            said(1, "23:59", day = "2026-12-01"), said(2, "09:00"), said(3, "09:05"), said(4, "09:11"), notice, said(6, "10:02"),
            said(7, "10:02", from = "u1"),
        )

        assertEquals(listOf("Yesterday", "1 first last", "Today", "2 first", "3 last", "4 first last", "notice", "6 first last", "7 first last"),
            drawn(rows))
    }

    // Requirement: THR-20
    @Test
    fun a_talk_line_says_who_began_where_and_once_over_how_long() {
        fun talk(seconds: Int?) = ThreadMessage.of(message(1, at = "2026-12-02T09:00:00+00:00") {
            put("notice", org.json.JSONObject().put("type", "talk").put("title", "Kitchen").apply { seconds?.let { put("seconds", it) } })
        })!!

        assertEquals("Lan started talking in Kitchen", noticeText(talk(null), "u1", ZoneOffset.UTC, EnWords))
        assertEquals("Talked in Kitchen for 42 minutes", noticeText(talk(42 * 60), "u1", ZoneOffset.UTC, EnWords))
    }

    // no requirement: the words of the line, as the pages have them; the server writes 0 seconds for off
    @Test
    fun disappearing_messages_turned_off_say_so() {
        val off = ThreadMessage.of(message(1, at = "2026-12-02T09:00:00+00:00") {
            put("notice", org.json.JSONObject().put("type", "disappearing").put("seconds", 0))
        })!!

        assertEquals(EnWords.notices.disappearOff("Lan"), noticeText(off, "u1", ZoneOffset.UTC, EnWords))
    }

    // Requirement: MSG-41
    @Test
    fun the_divider_stands_before_the_first_new_message_that_is_not_your_own() {
        val rows = rows(said(1, "09:00"), said(2, "09:00", from = "u1"), said(3, "09:01"), said(4, "09:01"), lastRead = 1, unread = 2)

        assertEquals(listOf("Today", "1 first last", "2 first last", "new 2", "3 first", "4 last"), drawn(rows))
    }

    // no requirement: what a chat with nothing new shows
    @Test
    fun with_nothing_unread_there_is_no_divider() {
        assertEquals(listOf("Today", "1 first last"), drawn(rows(said(1, "09:00"), lastRead = 0, unread = 0)))
    }

    // Requirement: E2E-90
    @Test
    fun a_line_about_the_keys_stands_before_the_first_message_sealed_under_its_number() {
        fun sealed(seq: Long, number: Long) = said(seq, "09:0$seq").copy(envelope = Envelope64(number, "d", "c", "s", null, 0))
        val messages = listOf(said(1, "09:01"), sealed(2, 1), sealed(3, 2))
        val kept = listOf(KeyLine(2, LineKind.ADDED, "Lan", listOf("An", "")), KeyLine(1, LineKind.MADE_FOR, names = listOf("Lan")))

        val rows = threadRows(messages, emptyList(), "u1", 0, 0, now, ZoneOffset.UTC, EnWords,
            keyLines(kept, messages, whole = true, EnWords))

        assertEquals(listOf("Today", "1 first last", EnWords.groupKeys.encryptedFromHere, EnWords.groupKeys.keysFor("Lan"), "2 first last",
            EnWords.groupKeys.added("Lan", "An, ${EnWords.groupKeys.someone}"), "3 first last"), drawn(rows))
    }

    // no requirement: at the top of what is loaded nothing is said to start there, as the web
    @Test
    fun nothing_is_said_to_start_above_the_oldest_message_loaded() {
        val messages = listOf(said(2, "09:02").copy(envelope = Envelope64(1, "d", "c", "s", null, 0)))

        assertEquals(emptyMap<String, List<String>>(), keyLines(emptyList(), messages, whole = false, EnWords))
    }
}

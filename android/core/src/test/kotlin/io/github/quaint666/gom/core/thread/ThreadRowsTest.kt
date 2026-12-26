package io.github.quaint666.gom.core.thread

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
}

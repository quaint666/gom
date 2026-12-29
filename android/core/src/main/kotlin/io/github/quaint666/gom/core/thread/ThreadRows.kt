package io.github.quaint666.gom.core.thread

import io.github.quaint666.gom.core.chats.CallLine
import io.github.quaint666.gom.core.chats.callPreview
import io.github.quaint666.gom.shared.Words
import java.time.Instant
import java.time.ZoneId
import java.util.Locale

// What the thread draws, in order, and what its lines say, as the pages have it (`Scripts/chat/model.ts`, `buildThread`).

sealed interface ThreadRow {
    val key: String

    data class Day(override val key: String, val label: String) : ThreadRow
    /** The line above the first message that was new when the chat was opened (MSG-41). */
    data class New(val count: Int) : ThreadRow {
        override val key: String get() = "new"
    }
    data class Notice(override val key: String, val message: ThreadMessage) : ThreadRow
    /** What this phone says of an encrypted chat's keys (E2E-90). */
    data class Line(override val key: String, val text: String) : ThreadRow
    /** [first] and [last] of a run by one sender. */
    data class Said(override val key: String, val message: ThreadMessage, val mine: Boolean, val first: Boolean, val last: Boolean) : ThreadRow
}

private const val RUN_GAP_MS = 5 * 60 * 1000L

/** A time of day as the pages write it: 09:05. */
fun clock(at: Long, zone: ZoneId): String {
    val time = Instant.ofEpochMilli(at).atZone(zone)
    return String.format(Locale.ROOT, "%02d:%02d", time.hour, time.minute)
}

/** The label of a day pill. */
fun dayLabel(at: Long, now: Long, zone: ZoneId, words: Words): String {
    val day = Instant.ofEpochMilli(at).atZone(zone).toLocalDate()
    val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
    return when (day) {
        today -> words.notices.today
        today.minusDays(1) -> words.notices.yesterday
        else -> String.format(Locale.ROOT, "%02d/%02d/%d", day.dayOfMonth, day.monthValue, day.year)
    }
}

/**
 * The rows of a thread: [messages] as stored, oldest first, then those still [pending]. The divider goes before the first message
 * after [lastReadAtOpen] that is not [me]'s, when [unreadAtOpen] said there was one.
 */
fun threadRows(messages: List<ThreadMessage>, pending: List<ThreadMessage>, me: String, lastReadAtOpen: Long, unreadAtOpen: Int, now: Long,
    zone: ZoneId, words: Words,
    /** The lines of the chat's keys, as [keyLines] places them. */
    lines: Map<String, List<String>> = emptyMap()): List<ThreadRow> {
    val rows = mutableListOf<ThreadRow>()
    var divided = false
    var previous: Pair<String, Long>? = null
    var lastDay: Any? = null
    val confirmed = messages.mapTo(HashSet()) { it.key }
    for (message in messages + pending.filterNot { it.key in confirmed }) {
        val day = Instant.ofEpochMilli(message.createdAt).atZone(zone).toLocalDate()
        if (lastDay != day) {
            rows.add(ThreadRow.Day("d:$day", dayLabel(message.createdAt, now, zone, words)))
            lastDay = day
            previous = null
        }
        lines[message.key]?.forEachIndexed { at, line ->
            rows.add(ThreadRow.Line("k:${message.key}:$at", line))
            previous = null
        }
        if (message.notice != null) {
            // A line between messages: it breaks a run, and is never what the divider stands before.
            rows.add(ThreadRow.Notice(message.key, message))
            previous = null
            continue
        }
        val mine = message.senderId == me
        if (!divided && unreadAtOpen > 0 && message.state == null && message.seq > lastReadAtOpen && !mine) {
            rows.add(ThreadRow.New(unreadAtOpen))
            divided = true
            previous = null
        }
        val continues = previous != null && previous.first == message.senderId && message.createdAt - previous.second <= RUN_GAP_MS
        if (continues) {
            val before = rows.lastIndex
            rows[before] = (rows[before] as ThreadRow.Said).copy(last = false)
        }
        rows.add(ThreadRow.Said(message.key, message, mine, first = !continues, last = true))
        previous = message.senderId to message.createdAt
    }
    lines[""]?.forEachIndexed { at, line -> rows.add(ThreadRow.Line("k::$at", line)) }
    return rows
}

/** A notice in words, as [me] reads it ("You" for yourself). */
fun noticeText(message: ThreadMessage, me: String, zone: ZoneId, words: Words): String {
    val notice = message.notice ?: return ""
    val said = words.notices
    val who = if (message.senderId == me) words.common.you else message.senderName
    val target = if (notice.targetId == me) said.you else notice.targetName.orEmpty()
    // The last day a trim reached: its cutoff is the first moment it left alone.
    val trimmed = notice.before?.let {
        val day = Instant.ofEpochMilli(it - 1).atZone(zone).toLocalDate()
        String.format(Locale.ROOT, "%02d/%02d/%d", day.dayOfMonth, day.monthValue, day.year)
    }.orEmpty()
    return when (notice.type) {
        "added" -> said.added(who, target)
        "removed" -> said.removed(who, target)
        "left" -> said.left(who)
        "renamed" -> said.renamed(who, notice.title.orEmpty())
        "restyled" -> said.restyled(who)
        "pictured" -> said.pictured(who)
        "talk" -> notice.seconds?.let { said.talked(notice.title.orEmpty(), maxOf(1, it / 60)) } ?: said.talking(who, notice.title.orEmpty())
        "disappearing" -> notice.seconds?.takeIf { it > 0 }?.let { said.disappearOn(who, words.chat.lasts(it)) } ?: said.disappearOff(who)
        "filesTrimmed" -> said.filesTrimmed(trimmed)
        "messagesTrimmed" -> said.messagesTrimmed(trimmed)
        "call" -> notice.call?.let { callPreview(CallLine(it.callerId, it.outcome, it.video, it.seconds), me, words) }.orEmpty()
        // A kind this app does not know says nothing (PLT-41).
        else -> ""
    }
}

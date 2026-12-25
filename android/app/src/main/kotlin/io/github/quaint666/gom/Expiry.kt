package io.github.quaint666.gom

import java.time.Duration
import java.time.OffsetDateTime
import java.time.format.DateTimeParseException
import org.json.JSONException
import org.json.JSONObject

/**
 * When the lines of a message notification run out (a disappearing message's, NOT-20): a deadline a line, in the phone's
 * milliseconds, [STAYS] for a line that does not disappear.
 */
object Expiry {
    const val STAYS = 0L
    /** Set where a notification no longer runs out as a whole: it replaces the alarm Android may still hold for the earlier time. */
    const val FAR_MS = 365L * 24 * 60 * 60 * 1000

    fun deadline(secondsLeft: Long?, now: Long): Long = if (secondsLeft == null) STAYS else now + maxOf(1, secondsLeft) * 1000

    /** What was noted for the [lines] kept from before; [none] for a line nothing was noted for (a deadline then: it stays). */
    fun <T> aligned(before: List<T>, lines: Int, none: T): List<T> = List(maxOf(0, lines - before.size)) { none } + before.takeLast(lines)

    /** Which lines are still to be shown. */
    fun shown(until: List<Long>, now: Long): List<Int> = until.indices.filter { until[it] == STAYS || until[it] > now }

    /** One notification that stands for two messages (not a stack) stays as long as the one that stays longer. */
    fun together(a: Long, b: Long): Long = if (a == STAYS || b == STAYS) STAYS else maxOf(a, b)

    /**
     * What to give `setTimeoutAfter`, so that Android takes the whole notification down once every line has run out. Always a time,
     * far off when a line stays: before Android 15 the alarm of an earlier, shorter time outlives an update that sets none.
     */
    fun timeout(until: List<Long>, now: Long): Long = if (until.isNotEmpty() && until.none { it == STAYS }) maxOf(1, until.max() - now) else FAR_MS

    /** When a line runs out while others stay, so the app has to redraw it; null when [timeout] is enough. */
    fun redrawAt(until: List<Long>, now: Long): Long? {
        val next = until.filter { it != STAYS && it > now }.minOrNull() ?: return null
        return next.takeIf { STAYS in until || next < until.max() }
    }

    /** How long a message just sent lives, from the server's answer to the send; null for one that does not disappear. */
    fun lifetime(sent: String): Long? = try {
        val message = JSONObject(sent)
        if (message.isNull("expiresAt")) null
        else Duration.between(OffsetDateTime.parse(message.getString("createdAt")), OffsetDateTime.parse(message.getString("expiresAt"))).seconds
    } catch (_: JSONException) { null } catch (_: DateTimeParseException) { null }
}

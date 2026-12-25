package io.github.quaint666.gom


/** Not written yet. */
object Expiry {
    const val STAYS = 0L
    const val FAR_MS = 365L * 24 * 60 * 60 * 1000
    fun deadline(secondsLeft: Long?, now: Long): Long = STAYS
    fun <T> aligned(before: List<T>, lines: Int, none: T): List<T> = before
    fun shown(until: List<Long>, now: Long): List<Int> = until.indices.toList()
    fun together(a: Long, b: Long): Long = b
    fun timeout(until: List<Long>, now: Long): Long = 0
    fun redrawAt(until: List<Long>, now: Long): Long? = null
    fun lifetime(sent: String): Long? = null
}

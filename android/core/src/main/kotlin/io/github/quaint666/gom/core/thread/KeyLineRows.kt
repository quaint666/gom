package io.github.quaint666.gom.core.thread

import io.github.quaint666.gom.core.e2e.KeyLine
import io.github.quaint666.gom.core.e2e.LineKind
import io.github.quaint666.gom.shared.Words

/**
 * Where the lines of an encrypted chat's keys stand (the web's `groups.ts`): before the first message of [messages] sealed under
 * their number or a later one, by that message's key, "" for after the last. [whole]: the oldest message is here; else nothing
 * is said to start at the top, as there may be more above.
 */
fun keyLines(lines: List<KeyLine>, messages: List<ThreadMessage>, whole: Boolean, words: Words): Map<String, List<String>> {
    val placed = mutableMapOf<String, MutableList<String>>()
    fun put(number: Long, line: String) {
        val at = messages.indexOfFirst { message -> message.envelope?.let { it.keyNumber >= number } == true }
        if (at == 0 && !whole) return
        placed.getOrPut(if (at < 0) "" else messages[at].key) { mutableListOf() }.add(line)
    }
    if (messages.any { it.envelope != null }) put(1, words.groupKeys.encryptedFromHere)
    for (line in lines.sortedBy { it.number }) put(line.number, said(line, words))
    return placed
}

private fun said(line: KeyLine, words: Words): String {
    fun named(name: String) = name.ifEmpty { words.groupKeys.someone }
    val names = line.names.joinToString(", ", transform = ::named)
    return when (line.kind) {
        LineKind.ADDED -> words.groupKeys.added(named(line.by), names)
        LineKind.MADE_FOR -> words.groupKeys.keysFor(names)
        LineKind.CHANGED -> words.chat.keyChanged(names)
        LineKind.RESTARTED -> words.groupKeys.keysRestarted(named(line.by))
        LineKind.LEFT_OUT -> words.groupKeys.keysLeftOut(names)
    }
}

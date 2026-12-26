package io.github.quaint666.gom.core.thread

import io.github.quaint666.gom.core.chats.fold
import java.text.BreakIterator

// The words a search found, marked in an excerpt (`Scripts/search.ts`, MSG-27).

/** A piece of a text, and whether it is one of the words searched for. */
data class Run(val text: String, val hit: Boolean)

/** How much of a found message a result shows (`CLIP.result` of the pages). */
const val RESULT_CHARS = 160

/** How many characters before the first word found an excerpt keeps (at most a third of it). */
private const val LEAD = 30

/** [text] cut into runs, every place a word of [query] stands marked, capitals and accents aside. */
fun markWords(text: String, query: String): List<Run> {
    val words = fold(query).split(Regex("""\s+""")).filter(String::isNotEmpty)
    // Each character's folded form, and where it starts in the folded text: a character can fold to none or several.
    val points = mutableListOf<String>()
    var at = 0
    while (at < text.length) {
        val next = at + Character.charCount(text.codePointAt(at))
        points.add(text.substring(at, next))
        at = next
    }
    val starts = IntArray(points.size + 1)
    val folded = StringBuilder()
    points.forEachIndexed { i, point ->
        starts[i] = folded.length
        folded.append(fold(point))
    }
    starts[points.size] = folded.length
    val hit = BooleanArray(folded.length)
    for (word in words) {
        var found = folded.indexOf(word)
        while (found >= 0) {
            hit.fill(true, found, found + word.length)
            found = folded.indexOf(word, found + 1)
        }
    }
    val runs = mutableListOf<Run>()
    points.forEachIndexed { i, point ->
        // A character that folds to nothing (an accent on its own) goes with the one before it.
        val marked = if (starts[i + 1] > starts[i]) (starts[i] until starts[i + 1]).any { hit[it] } else runs.lastOrNull()?.hit == true
        val last = runs.lastOrNull()
        if (last != null && last.hit == marked) runs[runs.lastIndex] = Run(last.text + point, marked)
        else runs.add(Run(point, marked))
    }
    return runs
}

/** About [chars] characters around the first word found, with "…" where something was left out, then marked. */
fun markedExcerpt(text: String, query: String, chars: Int = RESULT_CHARS): List<Run> {
    val breaks = BreakIterator.getCharacterInstance().apply { setText(text) }
    val edges = generateSequence(breaks.first()) { breaks.next().takeIf { it != BreakIterator.DONE } }.toList()
    val length = edges.size - 1
    if (length <= chars) return markWords(text, query)
    val runs = markWords(text, query)
    val first = runs.indexOfFirst { it.hit }
    val offset = if (first < 0) 0 else runs.take(first).sumOf { it.text.length }
    val at = edges.indexOfLast { it <= offset }.coerceAtLeast(0)
    val start = maxOf(0, minOf(at - minOf(LEAD, chars / 3), length - chars))
    val end = minOf(length, start + chars)
    val cut = (if (start > 0) "…" else "") + text.substring(edges[start], edges[end]) + (if (end < length) "…" else "")
    return markWords(cut, query)
}

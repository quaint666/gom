package io.github.quaint666.gom.core.e2e

import java.text.BreakIterator

/**
 * A file name from inside an encrypted message, made safe to show and to save: the server's rule for a name it can read, which
 * it cannot apply to one it never sees (MED-3), as the web's `filename.ts`.
 */

/** Counted in code points. */
private const val MAX_NAME = 120

/** The longest end, dot and all, kept as the file's type when the name is cut. */
private const val MAX_EXTENSION = 12

/** Controls, the invisible marks that turn text around, halves of a pair, and what Unicode has not given out. */
private val UNSEEN = setOf(
    Character.CONTROL, Character.FORMAT, Character.LINE_SEPARATOR, Character.PARAGRAPH_SEPARATOR,
    Character.SURROGATE, Character.UNASSIGNED, Character.PRIVATE_USE,
).map { it.toInt() }.toSet()

private fun points(text: String): Int = text.codePointCount(0, text.length)

/** The spaces left once the controls and separators are out, as a browser's `trim` takes them. */
private fun trimSpaces(text: String): String =
    text.trim { Character.getType(it) == Character.SPACE_SEPARATOR.toInt() }.toString()

/** The start of the text in at most this many code points, never ending inside a letter. */
private fun cut(text: String, most: Int): String {
    val letters = BreakIterator.getCharacterInstance().apply { setText(text) }
    var end = 0
    var used = 0
    var next = letters.next()
    while (next != BreakIterator.DONE) {
        used += text.codePointCount(end, next)
        if (used > most) break
        end = next
        next = letters.next()
    }
    return text.substring(0, end)
}

/** "" when nothing is left of it: the screen then says what it calls a file with no name. */
fun cleanName(given: String): String {
    // Only the last part: a path from the sender's device is never kept.
    val last = given.substring(maxOf(given.lastIndexOf('/'), given.lastIndexOf('\\')) + 1)
    val seen = StringBuilder()
    var at = 0
    while (at < last.length) {
        val point = last.codePointAt(at)
        if (Character.getType(point) !in UNSEEN) seen.appendCodePoint(point)
        at += Character.charCount(point)
    }
    val clean = trimSpaces(trimSpaces(seen.toString()).trim('.'))
    if (points(clean) <= MAX_NAME) return clean
    // The end is kept, where the type is.
    val dot = clean.lastIndexOf('.')
    val extension = if (dot > 0 && clean.length - dot <= MAX_EXTENSION) clean.substring(dot) else ""
    return cut(clean.substring(0, clean.length - extension.length), MAX_NAME - points(extension)) + extension
}

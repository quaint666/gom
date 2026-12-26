package io.github.quaint666.gom.core.thread

import java.net.URI
import java.net.URISyntaxException

// The addresses in a message's words, as the pages find them (`Scripts/linkify.ts`, MSG-19).

/** A link in a message: the words from [start] to [end] open [url]. */
data class Link(val start: Int, val end: Int, val url: String)

private val CANDIDATE = Regex("""(?:https?://|www\.)[^\s<>"]+""", RegexOption.IGNORE_CASE)
private val SCHEME = Regex("^https?:", RegexOption.IGNORE_CASE)
/** What often follows an address in a sentence but is not part of it. */
private const val TRAILING = ".,;:!?'\"”’»…"
private val BRACKETS = listOf('(' to ')', '[' to ']', '{' to '}')

/** Takes the sentence's own punctuation off the end, and a closing bracket with no opening one inside the address. */
private fun trim(candidate: String): String {
    var text = candidate
    while (true) {
        val before = text
        text = text.trimEnd { it in TRAILING }
        for ((open, close) in BRACKETS) if (text.endsWith(close) && text.count { it == close } > text.count { it == open }) text = text.dropLast(1)
        if (text == before) return text
    }
}

/**
 * The address to open for what was typed, or null when it must not be a link: only http and https, a host with a dot, and nothing
 * with a name or password before the host (a trick to make an address look like another one).
 */
private fun safeUrl(text: String): String? {
    val full = if (text.startsWith("http://", true) || text.startsWith("https://", true)) text else "https://$text"
    val authority = full.substringAfter("://").takeWhile { it !in "/?#\\" }
    if ('@' in authority || '.' !in authority.substringBefore(':')) return null
    return try {
        URI(full.replace(" ", "%20")).toString()
    } catch (_: URISyntaxException) {
        // Characters a browser would take as they are.
        full
    }
}

/** The links of [body], in order; its words are not changed. */
fun links(body: String): List<Link> = CANDIDATE.findAll(body).mapNotNull { found ->
    val start = found.range.first
    // "xwww.example.com" is a word that happens to contain "www.".
    if (start > 0 && body[start - 1].isLetterOrDigit() && !SCHEME.containsMatchIn(found.value)) return@mapNotNull null
    val text = trim(found.value)
    safeUrl(text)?.let { Link(start, start + text.length, it) }
}.toList()

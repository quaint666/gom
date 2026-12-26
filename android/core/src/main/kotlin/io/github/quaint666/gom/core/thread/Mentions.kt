package io.github.quaint666.gom.core.thread

import io.github.quaint666.gom.core.chats.matches
import io.github.quaint666.gom.core.groups.Member

// Mentions in a group (`chat/mentions.tsx`): the "@" being typed, whom it offers, and where the words name someone (MSG-23).

/** How everyone is mentioned. */
const val MENTION_ALL = "@all"

/** The most members the list offers at once. */
private const val MOST = 8

/** An "@" where a word begins, and what has been typed after it, up to the cursor. */
private val TYPED = Regex("""(?:^|[\s(\[\{"'.,;:!?])@([^\s@]{0,30})\z""")

/** The "@" being typed: where it stands, and what follows it. */
data class Typed(val at: Int, val query: String)

fun mentionAt(text: CharSequence, cursor: Int): Typed? {
    val found = TYPED.find(text.substring(0, cursor.coerceIn(0, text.length))) ?: return null
    val query = found.groupValues[1]
    return Typed(cursor - query.length - 1, query)
}

/** One choice of the list; with no [member], everyone. */
data class MentionChoice(val member: Member?) {
    /** What it writes into the words. */
    val written: String get() = member?.let { "@${it.name}" } ?: MENTION_ALL
}

/** Everyone first, then the other members, narrowed by what is typed, accents and capitals aside. */
fun mentionChoices(members: List<Member>, query: String, everyone: String): List<MentionChoice> {
    val all = if (matches("all $everyone", query)) listOf(MentionChoice(null)) else emptyList()
    return all + members.filter { !it.isMe && matches(it.name, query) }.take(MOST).map { MentionChoice(it) }
}

/** A place in the words that names someone; [id] is null for everyone. */
data class Named(val start: Int, val end: Int, val id: String?)

/**
 * Where [body] has one of [names] (each with its "@", mapped to whom it names), not run into the word before or after, capitals
 * aside: as the server counts them.
 */
fun namedIn(body: String, names: Map<String, String?>): List<Named> {
    if (names.isEmpty()) return emptyList()
    val by = names.mapKeys { it.key.lowercase() }
    val any = by.keys.sortedByDescending(String::length).joinToString("|", transform = Regex::escape)
    return Regex("""(?<![\p{L}\p{N}_])(?:$any)(?![\p{L}\p{N}_])""", RegexOption.IGNORE_CASE).findAll(body)
        .mapNotNull { hit ->
            val name = hit.value.lowercase()
            if (name in by) Named(hit.range.first, hit.range.last + 1, by[name]) else null
        }.toList()
}

/** Which of the [chosen] to send as mentioned: the members whose name is still written in the words. */
fun mentionedIds(body: String, chosen: Set<String>, members: List<Member>): List<String> =
    members.filter { it.id in chosen && namedIn(body, mapOf("@${it.name}" to it.id)).isNotEmpty() }.map { it.id }

package io.github.quaint666.gom.core.thread

import io.github.quaint666.gom.shared.Words

// "Is typing" (`chat/typing.tsx`): who is, and how often this phone says that its person is (MSG-22). Nothing of it is kept.

/** How long after the last sign someone is still typing. */
const val TYPING_SHOWN_MS = 5_000L

/** While someone types, their phone says so at most this often (the server allows one about every 2.5 s). */
const val TYPING_REPEAT_MS = 3_000L

/** The most names the typing line gives; the rest are counted. */
private const val TYPING_NAMES = 3

/** Someone typing, until [until] unless they are heard of again. */
data class Typer(val id: String, val name: String, val until: Long)

/** With a sign from [id]: one who was typing keeps their place, so that the line does not shuffle. */
fun List<Typer>.typed(id: String, name: String, until: Long): List<Typer> {
    val now = Typer(id, name, until)
    return if (any { it.id == id }) map { if (it.id == id) now else it } else this + now
}

/** The line that says who is typing, or null for nobody; in a chat of two the header already names them. */
fun typingText(typers: List<Typer>, direct: Boolean, words: Words): String? = when {
    typers.isEmpty() -> null
    direct -> words.chat.typingDirect
    else -> words.chat.typing(typers.take(TYPING_NAMES).joinToString(", ") { it.name }, minOf(typers.size, TYPING_NAMES),
        maxOf(0, typers.size - TYPING_NAMES))
}

/** Whether it is time to say again that this person is typing. */
class TypingPace(private val now: () -> Long) {
    private var said: Long? = null

    fun due(): Boolean {
        val at = now()
        val last = said
        if (last != null && at - last < TYPING_REPEAT_MS) return false
        said = at
        return true
    }
}

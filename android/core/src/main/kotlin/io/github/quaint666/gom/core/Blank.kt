package io.github.quaint666.gom.core

/**
 * Whether nothing of the words shows: only spaces, control and format characters, and the few characters drawn as nothing. Words
 * like that are no words (MSG-70). The server's `PlainText.ShowsNothing` is the same list.
 */
fun showsNothing(words: String): Boolean {
    var at = 0
    while (at < words.length) {
        val rune = words.codePointAt(at)
        val type = Character.getType(rune).toByte()
        val nothing = Character.isWhitespace(rune) || Character.isSpaceChar(rune) || type == Character.CONTROL || type == Character.FORMAT ||
            rune == 0x034F || rune == 0x115F || rune == 0x1160 || rune == 0x17B4 || rune == 0x17B5 || rune in 0x180B..0x180F ||
            rune == 0x2800 || rune == 0x3164 || rune in 0xFE00..0xFE0F || rune == 0xFFA0 || rune in 0xE0100..0xE01EF
        if (!nothing) return false
        at += Character.charCount(rune)
    }
    return true
}

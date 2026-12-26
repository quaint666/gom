package io.github.quaint666.gom.core.thread

/** The most emoji a message may be to be drawn large (MED-12). */
private const val MOST = 3

private const val JOINER = 0x200D
private const val KEYCAP = 0x20E3

/** Where pictures live in Unicode: what a phone draws as an emoji. */
private val PICTURES = listOf(0x00A9..0x00A9, 0x00AE..0x00AE, 0x203C..0x203C, 0x2049..0x2049, 0x2122..0x2122, 0x2139..0x2139,
    0x2194..0x21AA, 0x2300..0x23FF, 0x24C2..0x24C2, 0x25AA..0x25FE, 0x2600..0x27BF, 0x2934..0x2935, 0x2B00..0x2BFF, 0x3030..0x3030,
    0x303D..0x303D, 0x3297..0x3299, 0x1F000..0x1F1E5, 0x1F200..0x1F3FA, 0x1F400..0x1FAFF)
private val FLAG_LETTERS = 0x1F1E6..0x1F1FF

/** What changes the picture before it and is none of its own: a style, a skin tone, a flag's tag. */
private fun extends(point: Int) = point in 0xFE00..0xFE0F || point in 0x1F3FB..0x1F3FF || point in 0xE0020..0xE007F || point == KEYCAP

/** Whether [body] is one to three emoji and nothing else (spaces between them allowed). */
fun onlyEmoji(body: String): Boolean {
    var pictures = 0
    var joining = false
    var halfFlag = false
    var at = 0
    while (at < body.length) {
        val point = body.codePointAt(at)
        at += Character.charCount(point)
        when {
            Character.isWhitespace(point) -> {
                if (joining) return false
                halfFlag = false
            }
            // A flag is two letters drawn as one.
            point in FLAG_LETTERS -> {
                if (!halfFlag) pictures++
                halfFlag = !halfFlag
                joining = false
            }
            PICTURES.any { point in it } -> {
                if (!joining) pictures++
                joining = false
                halfFlag = false
            }
            pictures > 0 && extends(point) -> {}
            pictures > 0 && point == JOINER -> joining = true
            else -> return false
        }
        if (pictures > MOST) return false
    }
    return pictures > 0
}

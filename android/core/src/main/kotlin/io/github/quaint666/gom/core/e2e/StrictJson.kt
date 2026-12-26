package io.github.quaint666.gom.core.e2e

/**
 * The JSON of a sealed message, read and written as a browser's `JSON.parse` and `JSON.stringify` do. Android's own `org.json`
 * takes unquoted words and bytes after the value, writes "/" as "\/", and is another library in a unit test than on a phone.
 * Read values are [Map], [List], [String], [Double], [Boolean] or null.
 */
internal object StrictJson {
    /** No message of Gom's is deeper than a list of files with their small versions; this only keeps the stack safe. */
    private const val MAX_DEPTH = 64
    private val NUMBER = Regex("-?(0|[1-9][0-9]*)(\\.[0-9]+)?([eE][+-]?[0-9]+)?")

    class NotJson : Exception()

    /** Throws [NotJson] for anything that is not exactly one JSON value. */
    fun parse(text: String): Any? {
        val reader = Reader(text)
        val value = reader.value(0)
        reader.space()
        if (reader.at != text.length) throw NotJson()
        return value
    }

    private class Reader(private val text: String) {
        var at = 0

        fun space() {
            while (at < text.length && text[at] in " \t\r\n") at++
        }

        private fun next(): Char = if (at < text.length) text[at++] else throw NotJson()

        private fun took(c: Char): Boolean {
            space()
            if (at >= text.length || text[at] != c) return false
            at++
            return true
        }

        fun value(depth: Int): Any? {
            if (depth > MAX_DEPTH) throw NotJson()
            space()
            return when (if (at < text.length) text[at] else throw NotJson()) {
                '{' -> objectAt(depth)
                '[' -> arrayAt(depth)
                '"' -> string()
                't' -> word("true", true)
                'f' -> word("false", false)
                'n' -> word("null", null)
                else -> number()
            }
        }

        private fun objectAt(depth: Int): Map<String, Any?> {
            at++
            val map = LinkedHashMap<String, Any?>()
            if (took('}')) return map
            do {
                space()
                if (at >= text.length || text[at] != '"') throw NotJson()
                val name = string()
                if (!took(':')) throw NotJson()
                map[name] = value(depth + 1)
            } while (took(','))
            if (!took('}')) throw NotJson()
            return map
        }

        private fun arrayAt(depth: Int): List<Any?> {
            at++
            val list = ArrayList<Any?>()
            if (took(']')) return list
            do list.add(value(depth + 1)) while (took(','))
            if (!took(']')) throw NotJson()
            return list
        }

        private fun string(): String {
            at++
            val out = StringBuilder()
            while (true) {
                val c = next()
                when {
                    c == '"' -> return out.toString()
                    c == '\\' -> out.append(escaped())
                    c < ' ' -> throw NotJson()
                    else -> out.append(c)
                }
            }
        }

        private fun escaped(): Char = when (val c = next()) {
            '"', '\\', '/' -> c
            'b' -> '\b'
            'f' -> '\u000c'
            'n' -> '\n'
            'r' -> '\r'
            't' -> '\t'
            'u' -> {
                if (at + 4 > text.length) throw NotJson()
                var code = 0
                repeat(4) {
                    val digit = Character.digit(next(), 16)
                    if (digit < 0) throw NotJson()
                    code = code * 16 + digit
                }
                code.toChar()
            }
            else -> throw NotJson()
        }

        private fun word(word: String, value: Any?): Any? {
            if (!text.startsWith(word, at)) throw NotJson()
            at += word.length
            return value
        }

        private fun number(): Double {
            val found = NUMBER.matchAt(text, at) ?: throw NotJson()
            at = found.range.last + 1
            return found.value.toDouble()
        }
    }

    /** Takes what [parse] gives, and [Int] and [Long]; an object keeps the order of its map. */
    fun write(value: Any?): String = StringBuilder().also { write(it, value) }.toString()

    private fun write(out: StringBuilder, value: Any?) {
        when (value) {
            null -> out.append("null")
            is String -> quoted(out, value)
            is Boolean, is Int, is Long -> out.append(value)
            is Double -> if (value == Math.rint(value)) out.append(value.toLong()) else out.append(value)
            is Map<*, *> -> {
                out.append('{')
                value.entries.forEachIndexed { i, entry ->
                    if (i > 0) out.append(',')
                    quoted(out, entry.key as String)
                    out.append(':')
                    write(out, entry.value)
                }
                out.append('}')
            }
            is List<*> -> {
                out.append('[')
                value.forEachIndexed { i, one ->
                    if (i > 0) out.append(',')
                    write(out, one)
                }
                out.append(']')
            }
            else -> throw IllegalArgumentException("not a JSON value")
        }
    }

    private fun quoted(out: StringBuilder, text: String) {
        out.append('"')
        var i = 0
        while (i < text.length) {
            val c = text[i]
            when {
                c == '"' -> out.append("\\\"")
                c == '\\' -> out.append("\\\\")
                c == '\b' -> out.append("\\b")
                c == '\u000c' -> out.append("\\f")
                c == '\n' -> out.append("\\n")
                c == '\r' -> out.append("\\r")
                c == '\t' -> out.append("\\t")
                c.isHighSurrogate() && i + 1 < text.length && text[i + 1].isLowSurrogate() -> {
                    out.append(c).append(text[i + 1])
                    i++
                }
                // Controls, and halves of a pair on their own.
                c < ' ' || c.isSurrogate() -> out.append("\\u").append(c.code.toString(16).padStart(4, '0'))
                else -> out.append(c)
            }
            i++
        }
        out.append('"')
    }
}

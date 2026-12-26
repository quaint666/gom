package io.github.quaint666.gom.core

import java.time.OffsetDateTime
import java.time.format.DateTimeParseException
import org.json.JSONArray
import org.json.JSONObject

// Reading what the server sends (PLT-41): a field not known is never looked at, and one that is missing, null or of another kind
// reads as null.

internal fun JSONObject.text(name: String): String? = opt(name) as? String

internal fun JSONObject.number(name: String): Long? = (opt(name) as? Number)?.toLong()

internal fun JSONArray.items(): List<Any> = (0 until length()).map(::get)

/** A time as the server writes one, in milliseconds; null when it is not one. */
internal fun millis(time: String): Long? = try {
    OffsetDateTime.parse(time).toInstant().toEpochMilli()
} catch (_: DateTimeParseException) {
    null
}

package io.github.quaint666.gom.core

import org.json.JSONArray
import org.json.JSONObject

// Reading what the server sends (PLT-41): a field not known is never looked at, and one that is missing, null or of another kind
// reads as null.

internal fun JSONObject.text(name: String): String? = opt(name) as? String

internal fun JSONObject.number(name: String): Long? = (opt(name) as? Number)?.toLong()

internal fun JSONArray.items(): List<Any> = (0 until length()).map(::get)

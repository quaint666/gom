package io.github.quaint666.gom.core

import org.json.JSONException
import org.json.JSONObject

/** The person signed in, as `GET /api/me` says. */
data class Me(val id: String, val gomId: String, val displayName: String) {
    companion object {
        /** Null when [body] is not that answer. */
        fun parse(body: String): Me? = try {
            val me = JSONObject(body)
            Me(me.getString("id"), me.getString("gomId"), me.getString("displayName"))
        } catch (_: JSONException) {
            null
        }
    }
}

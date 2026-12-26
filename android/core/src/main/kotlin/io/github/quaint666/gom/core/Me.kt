package io.github.quaint666.gom.core

import org.json.JSONException
import org.json.JSONObject

/** The person signed in, as `GET /api/me` says: with their language and colour pair, which are the account's (ACC-14, SET-4). */
data class Me(val id: String, val gomId: String, val displayName: String, val language: String? = null, val palette: String? = null,
    /** "member", or for a request to join "pending" or "refused" (ACC-18). */
    val standing: String = "member",
    /** The terms, or their newest words, are still to be accepted (TRM-2). */
    val termsNeeded: Boolean = false,
    /** Who runs this Gom: only they write on the notice board. */
    val owner: Boolean = false,
    /** Two-step sign-in is on; the owner needs it to remove what others wrote (MSG-60). */
    val twoStep: Boolean = false,
    /** Their picture. */
    val avatar: String? = null) {
    companion object {
        /** Null when [body] is not that answer. */
        fun parse(body: String): Me? = try {
            val me = JSONObject(body)
            Me(me.getString("id"), me.getString("gomId"), me.getString("displayName"), me.text("language"), me.text("palette"),
                me.text("standing") ?: "member", me.opt("termsNeeded") == true, me.opt("isOwner") == true, me.opt("twoStep") == true, me.text("avatar"))
        } catch (_: JSONException) {
            null
        }
    }
}

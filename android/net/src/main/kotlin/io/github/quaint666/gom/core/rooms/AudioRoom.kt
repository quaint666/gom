package io.github.quaint666.gom.core.rooms

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** Someone in a room. [youBlocked] and [relayOnly] are known for those already there when you join (THR-9). */
data class RoomPerson(val id: String, val name: String, val avatar: String?, val muted: Boolean,
    val relayOnly: Boolean = false, val youBlocked: Boolean = false) {
    companion object {
        /** The list's and a join's `people`; throws where it is not that. */
        fun parseAll(array: JSONArray): List<RoomPerson> = (0 until array.length()).map { at ->
            val o = array.getJSONObject(at)
            RoomPerson(o.getString("id"), o.getString("displayName"), if (o.isNull("avatar")) null else o.optString("avatar").ifEmpty { null },
                o.optBoolean("muted"), o.optBoolean("relayOnly"), o.optBoolean("youBlocked"))
        }
    }
}

/** One of a group's audio rooms, as the server lists it (`Social/RoomEndpoints.cs`). */
data class AudioRoom(val id: String, val name: String, val createdBy: String, val people: List<RoomPerson>,
    /** Who is sharing their screen in it (THR-10). */
    val sharing: String? = null) {
    companion object {
        /** `GET /api/conversations/{id}/rooms`; null when it is not that. */
        fun parseList(json: String): List<AudioRoom>? = try {
            val rooms = JSONObject(json).getJSONArray("rooms")
            (0 until rooms.length()).map { at ->
                val o = rooms.getJSONObject(at)
                AudioRoom(o.getString("id"), o.getString("name"), o.getString("createdBy"), RoomPerson.parseAll(o.getJSONArray("people")),
                    if (o.isNull("sharing")) null else o.optString("sharing").ifEmpty { null })
            }
        } catch (_: JSONException) { null }
    }
}

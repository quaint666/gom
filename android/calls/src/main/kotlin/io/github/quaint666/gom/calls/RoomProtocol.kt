package io.github.quaint666.gom.calls

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** Audio rooms as the server speaks them (`Social/RoomEndpoints.cs`) and as the page is in one (`Scripts/rooms/room.tsx`). */
object RoomTimes {
    /** A connection that is not up this long after its offer is offered again (`ROOM_RETRY_MS`; a test compares them). */
    const val RETRY_MS = 8_000L
    /** How often the app looks at who is talking (`TALK_EVERY_MS`). */
    const val TALK_EVERY_MS = 200L
    /** Louder than this, 0 to 1, is somebody talking rather than the room's hiss (`TALKING` in `rooms/talking.ts`). */
    const val TALKING = 0.04
}

/** Someone in a room. [youBlocked] and [relayOnly] are known for those already there when you join (THR-9). */
data class RoomPerson(val id: String, val name: String, val avatar: String?, val muted: Boolean,
    val relayOnly: Boolean = false, val youBlocked: Boolean = false)

data class AudioRoom(val id: String, val name: String, val createdBy: String, val people: List<RoomPerson>)

data class RoomJoin(val people: List<RoomPerson>, val iceServers: List<IceServer>, val seconds: Long, val aliveSeconds: Long)

/** What the socket says of rooms (`Frames.Rooms`, `RoomSignal`, `RoomOver` on the server). */
sealed interface RoomFrame {
    data class Changed(val group: String) : RoomFrame
    data class Signal(val room: String, val from: String, val type: String, val sdp: String, val relayOnly: Boolean) : RoomFrame
    /** This device is no longer in; [elsewhere]: another of yours took the place. */
    data class Over(val room: String, val elsewhere: Boolean) : RoomFrame

    companion object {
        /** Null for anything that is not a room's frame, or is malformed. */
        fun parse(text: String): RoomFrame? = try {
            val o = JSONObject(text)
            fun id(key: String) = o.opt(key).let { it as? String }?.takeIf(CallProtocol::isId)
            when (o.opt("t")) {
                "rooms" -> id("c")?.let(::Changed)
                "roomOver" -> id("r")?.let { Over(it, o.opt("why") == "elsewhere") }
                "room" -> {
                    val room = id("r")
                    val from = id("from")
                    val type = o.opt("type") as? String
                    val sdp = o.opt("sdp") as? String
                    if (room == null || from == null || sdp == null || (type != "offer" && type != "answer")) null
                    else Signal(room, from, type, sdp, o.opt("relayOnly") == true)
                }
                else -> null
            }
        } catch (_: JSONException) { null }
    }
}

object RoomAnswers {
    fun rooms(json: String): List<AudioRoom>? = try {
        JSONObject(json).getJSONArray("rooms").objects().map {
            AudioRoom(it.getString("id"), it.getString("name"), it.getString("createdBy"), people(it.getJSONArray("people")))
        }
    } catch (_: JSONException) { null }

    fun join(json: String): RoomJoin? = try {
        val o = JSONObject(json)
        // The relay's servers are written as a call's are.
        val servers = Servers.parse(json)
        servers?.let { RoomJoin(people(o.getJSONArray("people")), it.iceServers, it.seconds, o.getLong("aliveSeconds")) }
    } catch (_: JSONException) { null }

    private fun JSONArray.objects(): List<JSONObject> = (0 until length()).map(::getJSONObject)

    private fun people(array: JSONArray): List<RoomPerson> = array.objects().mapNotNull {
        val id = it.getString("id").takeIf(CallProtocol::isId) ?: return@mapNotNull null
        RoomPerson(id, it.getString("displayName"), if (it.isNull("avatar")) null else it.optString("avatar").takeIf(CallProtocol::isId),
            it.optBoolean("muted"), it.optBoolean("relayOnly"), it.optBoolean("youBlocked"))
    }
}

package io.github.quaint666.gom.calls

import io.github.quaint666.gom.core.GomHttp
import io.github.quaint666.gom.core.rooms.AudioRoom
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** The room steps over HTTPS, as the call's are ([HttpCallServer]): with the app's sign-in, origin and release. */
class HttpRoomServer(private val http: GomHttp) : RoomServer {
    private val client = HttpCallServer.client(http)

    override suspend fun rooms(group: String) = send({ http.request("/api/conversations/$group/rooms").get().build() }, AudioRoom::parseList)
    override suspend fun join(room: String) = post("/api/rooms/$room/join", null, RoomAnswers::join)
    override suspend fun leave(room: String): Reply<Unit> = post("/api/rooms/$room/leave", null) { }
    override suspend fun alive(room: String): Reply<Unit> = post("/api/rooms/$room/alive", null) { }
    override suspend fun relay(room: String) = post("/api/rooms/$room/relay", null, Servers::parse)
    override suspend fun signal(room: String, to: String, type: String, sdp: String): Reply<Unit> =
        post("/api/rooms/$room/signal", JSONObject().put("to", to).put("type", type).put("sdp", sdp)) { }
    override suspend fun muted(room: String, on: Boolean): Reply<Unit> = post("/api/rooms/$room/muted", JSONObject().put("on", on)) { }

    override suspend fun screen(room: String, on: Boolean): Reply<Unit> = post("/api/rooms/$room/screen", JSONObject().put("on", on)) { }

    override suspend fun blocked(): Reply<Set<String>> = send({ http.request("/api/blocks").get().build() }) {
        try {
            val all = JSONArray(it)
            (0 until all.length()).mapNotNull { n -> all.getJSONObject(n).optString("id").takeIf(CallProtocol::isId) }.toSet()
        } catch (_: JSONException) { null }
    }

    private suspend fun <T> post(path: String, body: JSONObject?, read: (String) -> T?): Reply<T> =
        send({ http.request(path).post((body?.toString() ?: "").toRequestBody(json)).build() }, read)

    private suspend fun <T> send(request: () -> Request, read: (String) -> T?): Reply<T> = withContext(Dispatchers.IO) {
        try {
            http.execute(request(), client).use { r ->
                val text = r.body.string()
                if (!r.isSuccessful) HttpCallServer.refusal(text, r.code)
                else (if (r.code == 204) read("{}") else read(text))?.let { Reply.Ok(it) } ?: Reply.Failed(null, r.code)
            }
        } catch (_: IOException) { Reply.Failed(null) }
    }

    private companion object {
        val json = "application/json".toMediaType()
    }
}

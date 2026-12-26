package io.github.quaint666.gom.calls

import io.github.quaint666.gom.core.GomHttp
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONException
import org.json.JSONObject

/** A server's answer: what was asked for, or why not (its error code; null when there was no answer at all). */
sealed interface Reply<out T> {
    data class Ok<T>(val data: T) : Reply<T>
    /** [id]: with `call_waiting`, the call the other person is making to this one. */
    data class Failed(val error: String?, val status: Int = 0, val id: String? = null) : Reply<Nothing>
}

/** The call steps, as the page's `api.ts` makes them (`/api/calls`). Tests put a fake in its place. */
interface CallServer {
    /** The servers for this device's connection: before calling ([conversation]), or for a call ringing or in progress ([call]). */
    suspend fun servers(conversation: String? = null, call: String? = null): Reply<Servers>
    suspend fun start(conversation: String, clientId: String, offer: String, video: Boolean): Reply<CallInfo>
    /** Tells the other side your camera went on or off. */
    suspend fun camera(id: String, on: Boolean): Reply<Unit>
    /** Claims the one turn to share a screen, or gives it back. */
    suspend fun screen(id: String, on: Boolean): Reply<Unit>
    suspend fun get(id: String): Reply<CallInfo>
    suspend fun accept(id: String, answer: String): Reply<CallInfo>
    suspend fun decline(id: String): Reply<Unit>
    suspend fun hangUp(id: String): Reply<Unit>
    /** A mid-call offer or answer; the server numbers it. */
    suspend fun sdp(id: String, type: String, sdp: String): Reply<Int>
    suspend fun alive(id: String): Reply<Unit>
}

/**
 * The call steps over HTTPS as the app's other requests go ([GomHttp]): with its sign-in, so there is no second one (decision 32),
 * Gom's origin for the server's Origin check, and the app's release.
 */
class HttpCallServer(private val http: GomHttp) : CallServer {
    private val client = client(http)

    override suspend fun servers(conversation: String?, call: String?): Reply<Servers> =
        post("/api/calls/relay", JSONObject().apply { conversation?.let { put("conversationId", it) }; call?.let { put("callId", it) } }) {
            Servers.parse(it)
        }

    override suspend fun start(conversation: String, clientId: String, offer: String, video: Boolean): Reply<CallInfo> = post("/api/calls",
        JSONObject().put("conversationId", conversation).put("clientId", clientId).put("sdp", offer).put("v", CallProtocol.VERSION).put("video", video)) { CallInfo.parse(it) }

    override suspend fun get(id: String): Reply<CallInfo> = send({ http.request("/api/calls/$id").get().build() }) { CallInfo.parse(it) }

    override suspend fun accept(id: String, answer: String): Reply<CallInfo> =
        post("/api/calls/$id/accept", JSONObject().put("sdp", answer).put("v", CallProtocol.VERSION)) { CallInfo.parse(it) }

    override suspend fun camera(id: String, on: Boolean): Reply<Unit> = post("/api/calls/$id/camera", JSONObject().put("on", on)) { }
    override suspend fun screen(id: String, on: Boolean): Reply<Unit> = post("/api/calls/$id/screen", JSONObject().put("on", on)) { }
    override suspend fun decline(id: String): Reply<Unit> = post("/api/calls/$id/decline", null) { }
    override suspend fun hangUp(id: String): Reply<Unit> = post("/api/calls/$id/hangup", null) { }

    override suspend fun sdp(id: String, type: String, sdp: String): Reply<Int> =
        post("/api/calls/$id/sdp", JSONObject().put("type", type).put("sdp", sdp)) { JSONObject(it).optInt("rev").takeIf { r -> r > 0 } }

    override suspend fun alive(id: String): Reply<Unit> = post("/api/calls/$id/alive", null) { }

    private suspend fun <T> post(path: String, body: JSONObject?, read: (String) -> T?): Reply<T> =
        send({ http.request(path).post((body?.toString() ?: "").toRequestBody(json)).build() }, read)

    /** [request] is made off the main thread too: reading the sign-in may touch the disk. */
    private suspend fun <T> send(request: () -> Request, read: (String) -> T?): Reply<T> = withContext(Dispatchers.IO) {
        try {
            http.execute(request(), client).use { r -> answer(r, read) }
        } catch (_: IOException) { Reply.Failed(null) }
    }

    private fun <T> answer(r: Response, read: (String) -> T?): Reply<T> {
        val text = r.body.string()
        if (!r.isSuccessful) return refusal(text, r.code)
        val data = (if (r.code == 204) read("{}") else read(text)) ?: return Reply.Failed(null, r.code)
        return Reply.Ok(data)
    }

    companion object {
        private val json = "application/json".toMediaType()

        /** The server's error code (`{"error": "…"}`); null for anything else. */
        fun errorOf(text: String): String? = textOf(text, "error")

        /** A refused request's answer: its error code, and with `call_waiting` the other call's id. */
        fun refusal(text: String, status: Int): Reply.Failed = Reply.Failed(errorOf(text), status, textOf(text, "id"))

        private fun textOf(text: String, key: String): String? = try { JSONObject(text).optString(key).ifEmpty { null } } catch (_: JSONException) { null }

        /** A call's requests and socket: nothing waits for ever on a bad mobile line, and a dead socket is noticed. */
        fun client(http: GomHttp): OkHttpClient = http.client.newBuilder()
            .readTimeout(15, TimeUnit.SECONDS).writeTimeout(15, TimeUnit.SECONDS)
            .pingInterval(20, TimeUnit.SECONDS)
            .build()
    }
}

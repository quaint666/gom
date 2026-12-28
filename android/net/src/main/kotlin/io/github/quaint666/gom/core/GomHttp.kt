package io.github.quaint666.gom.core

import java.io.IOException
import java.util.concurrent.TimeUnit
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody

private const val SLOW_SECONDS = 300L

/**
 * The app's requests to Gom: the server's own `Origin`, as the Origin check asks of every client, the app's [release] (PLT-37), a
 * user agent that names the Android app (ACC-8) and the two cookies, which go to [origin] and nowhere else: no redirect is followed
 * (SEC-29). Nothing is logged. Blocks: never on the main thread.
 */
class GomHttp(origin: String, val release: String, private val androidVersion: String, private val cookies: SessionCookies,
    client: OkHttpClient = OkHttpClient()) {

    private val base: HttpUrl = origin.toHttpUrl().also {
        require(it.isHttps && it.username.isEmpty() && it.password.isEmpty() && it.encodedPath == "/" && it.query == null) {
            "Gom's address must be an https origin"
        }
    }
    private val origin = base.toString().removeSuffix("/")

    /** Follows no redirect and keeps no cookie of its own. A caller that needs other timeouts builds its own from this one. */
    val client: OkHttpClient = client.newBuilder()
        .followRedirects(false).followSslRedirects(false)
        .cookieJar(CookieJar.NO_COOKIES)
        .build()

    /** For the one act that takes the server minutes, a large clean-up (the pages wait as long). */
    private val patient: OkHttpClient by lazy { this.client.newBuilder().readTimeout(SLOW_SECONDS, TimeUnit.SECONDS).build() }

    /**
     * This app is older than the lowest release the server serves: from here on only [served]'s address is asked and the person
     * may sign out; nothing else is sent (PLT-38).
     */
    @Volatile
    var tooOld: Boolean = false
        private set

    /** The server says, in `GET /api/client`, the lowest release it serves. */
    fun served(minApp: String?) {
        tooOld = older(release, minApp)
    }

    fun get(path: String): Answer = send("GET", path, null)

    /** [path] is a path on Gom, such as `/api/me`; [json] the body, where there is one; [headers] what this request alone carries. */
    fun send(method: String, path: String, json: String?, headers: Map<String, String> = emptyMap(), slow: Boolean = false): Answer {
        val built = request(path).method(method, json?.toRequestBody(JSON) ?: EMPTY.takeIf { method == "POST" || method == "PUT" })
        headers.forEach { (name, value) -> built.header(name, value) }
        val request = built.build()
        return try {
            execute(request, if (slow) patient else client).use { Answer(it.code, it.body.string(), it.header("Retry-After")?.toIntOrNull()) }
        } catch (_: IOException) {
            Answer(0, "")
        }
    }

    /** A request to [path] on Gom with the headers and cookies every one of them carries, for [execute]. */
    fun request(path: String): Request.Builder {
        val request = Request.Builder().url(address(path))
        headers().forEach { (name, value) -> request.header(name, value) }
        return request.header("User-Agent", "GomAndroid/$release (Android $androidVersion)").header("Accept", "application/json")
    }

    /** What a request made by something else (Android's download manager) is to carry. */
    fun headers(): Map<String, String> = buildMap {
        put("Origin", origin)
        put(RELEASE_HEADER, release)
        cookies.header()?.let { put("Cookie", it) }
    }

    /**
     * Sends a request of [request]'s, by [using] (built from [client]), and takes the cookies the answer brings. A refused app's is
     * answered here, unsent. Throws when the server is not reached.
     */
    fun execute(request: Request, using: OkHttpClient = client): Response {
        if (!maySend(request.method, request.url.encodedPath)) return refused(request)
        val response = using.newCall(request).execute()
        cookies.take(request.url, response.headers("Set-Cookie"))
        if (response.code == 409 && Answer(409, response.peekBody(PEEK_BYTES).string()).appTooOld) tooOld = true
        return response
    }

    /** The live socket's request: the release goes in the address (PLT-37). Null for a refused app, which opens none. */
    fun socket(): Request? = if (tooOld) null else request("/ws?app=$release").build()

    /** The socket was closed as too old (4426, `app_update_required`). */
    fun refusedAsTooOld() {
        tooOld = true
    }

    private fun address(path: String): HttpUrl {
        require(path.startsWith("/")) { "not a path on Gom" }
        return (origin + path).toHttpUrl()
    }

    private fun maySend(method: String, path: String) =
        !tooOld || (method == "GET" && path == "/api/client") || (method == "DELETE" && path == "/api/session")

    private fun refused(request: Request): Response = Response.Builder().request(request).protocol(Protocol.HTTP_1_1)
        .code(409).message("").body("""{"error":"app_update_required"}""".toResponseBody(JSON)).build()

    private companion object {
        /** Three numbers, as the server reads them (`AppReleases.cs`). */
        val RELEASE = Regex("""^([0-9]{1,9})\.([0-9]{1,9})\.([0-9]{1,9})$""")

        /** Whether [release] is older than [lowest]; false when either cannot be read. */
        fun older(release: String, lowest: String?): Boolean {
            val mine = RELEASE.find(release)?.destructured?.toList()?.map(String::toLong) ?: return false
            val theirs = lowest?.let(RELEASE::find)?.destructured?.toList()?.map(String::toLong) ?: return false
            val (a, b) = mine.zip(theirs).firstOrNull { (a, b) -> a != b } ?: return false
            return a < b
        }

        const val RELEASE_HEADER = "Gom-App-Version"
        const val PEEK_BYTES = 1024L
        val JSON = "application/json; charset=utf-8".toMediaType()
        val EMPTY = ByteArray(0).toRequestBody()
    }
}

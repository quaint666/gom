package io.github.quaint666.gom.core

import java.io.IOException
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

/**
 * The app's requests to Gom: the server's own `Origin`, as the Origin check asks of every client, the app's [release] (PLT-37), a
 * user agent that names the Android app (ACC-8) and the two cookies, which go to [origin] and nowhere else: no redirect is followed
 * (SEC-29). Nothing is logged. Blocks: never on the main thread.
 */
class GomHttp(origin: String, private val release: String, private val androidVersion: String, private val cookies: CookieStore,
    client: OkHttpClient = OkHttpClient()) {

    private val base: HttpUrl = origin.toHttpUrl().also {
        require(it.isHttps && it.username.isEmpty() && it.password.isEmpty() && it.encodedPath == "/" && it.query == null) {
            "Gom's address must be an https origin"
        }
    }
    private val origin = base.toString().removeSuffix("/")

    private val client = client.newBuilder()
        .followRedirects(false).followSslRedirects(false)
        .cookieJar(CookieJar.NO_COOKIES)
        .build()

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

    /** [path] is a path on Gom, such as `/api/me`; [json] the body, where there is one. */
    fun send(method: String, path: String, json: String?): Answer {
        require(path.startsWith("/")) { "not a path on Gom" }
        if (tooOld && !(method == "GET" && path == "/api/client") && !(method == "DELETE" && path == "/api/session")) {
            return Answer(409, """{"error":"app_update_required"}""")
        }
        val url = (origin + path).toHttpUrl()
        val request = Request.Builder().url(url)
            .header("Origin", origin)
            .header("Gom-App-Version", release)
            .header("User-Agent", "GomAndroid/$release (Android $androidVersion)")
            .header("Accept", "application/json")
            .method(method, json?.toRequestBody(JSON) ?: EMPTY.takeIf { method == "POST" || method == "PUT" })
        cookies.header()?.let { request.header("Cookie", it) }
        return try {
            client.newCall(request.build()).execute().use { response ->
                cookies.take(url, response.headers("Set-Cookie"))
                Answer(response.code, response.body.string()).also { if (it.appTooOld) tooOld = true }
            }
        } catch (_: IOException) {
            Answer(0, "")
        }
    }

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

        val JSON = "application/json; charset=utf-8".toMediaType()
        val EMPTY = ByteArray(0).toRequestBody()
    }
}

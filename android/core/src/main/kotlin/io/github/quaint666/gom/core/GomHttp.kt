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

    fun get(path: String): Answer = send("GET", path, null)

    /** [path] is a path on Gom, such as `/api/me`; [json] the body, where there is one. */
    fun send(method: String, path: String, json: String?): Answer {
        require(path.startsWith("/")) { "not a path on Gom" }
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
                Answer(response.code, response.body.string())
            }
        } catch (_: IOException) {
            Answer(0, "")
        }
    }

    private companion object {
        val JSON = "application/json; charset=utf-8".toMediaType()
        val EMPTY = ByteArray(0).toRequestBody()
    }
}

package io.github.quaint666.gom

import android.webkit.CookieManager
import java.net.HttpURLConnection
import java.net.URL

/**
 * A request to Gom made by the app itself (a notification's Reply or "Mark as read", the delivery report), with the web view's cookies: the
 * session, and the `Origin` the server insists on for anything that changes state. A cookie the server sends back (a renewed session) is handed
 * to the web view's jar, so a renewal made here is not lost. Blocks: never on the main thread.
 */
object Requests {
    private const val TIMEOUT_MS = 10_000

    /** The status (0 when the server was not reached) and the answer's body. */
    data class Answer(val status: Int, val body: String) { val ok: Boolean get() = status in 200..299 }

    fun get(path: String): Answer = send(path, null)

    fun post(path: String, json: String): Answer = send(path, json)

    private fun send(path: String, json: String?): Answer {
        val origins = GomApp.origins
        if (!origins.configured) return Answer(0, "")
        return try {
            val connection = URL(origins.origin + path).openConnection() as HttpURLConnection
            try {
                connection.requestMethod = if (json == null) "GET" else "POST"
                connection.connectTimeout = TIMEOUT_MS
                connection.readTimeout = TIMEOUT_MS
                connection.instanceFollowRedirects = false
                if (json != null) connection.setRequestProperty("Content-Type", "application/json")
                connection.setRequestProperty("Accept", "application/json")
                connection.setRequestProperty("Origin", origins.origin)
                val cookies = CookieManager.getInstance()
                cookies.getCookie(origins.origin)?.let { connection.setRequestProperty("Cookie", it) }
                if (json != null) {
                    connection.doOutput = true
                    connection.outputStream.use { it.write(json.toByteArray()) }
                }
                val status = connection.responseCode
                connection.headerFields["Set-Cookie"]?.forEach { cookies.setCookie(origins.origin, it) }
                if (connection.headerFields["Set-Cookie"] != null) cookies.flush()
                val stream = if (status in 200..299) connection.inputStream else connection.errorStream
                Answer(status, stream?.bufferedReader()?.use { it.readText() }.orEmpty())
            } finally { connection.disconnect() }
        } catch (_: java.io.IOException) { Answer(0, "") }
    }
}

package io.github.quaint666.gom

import android.webkit.CookieManager
import io.github.quaint666.gom.core.SessionCookies
import okhttp3.HttpUrl

/**
 * The web view's jar as the source of the app's own requests (decision 32: no second sign-in): the session, and any sign-in in
 * front of the server. A cookie the server sends back (a renewed session) is handed to the jar, so the page has it too.
 */
class WebViewCookies(private val origin: String) : SessionCookies {
    override fun header(): String? = CookieManager.getInstance().getCookie(origin)

    override fun take(url: HttpUrl, setCookies: List<String>) {
        if (setCookies.isEmpty()) return
        val jar = CookieManager.getInstance()
        setCookies.forEach { jar.setCookie(origin, it) }
        jar.flush()
    }
}

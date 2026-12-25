package io.github.quaint666.gom.core

/**
 * Signing out: the server ends the session, then this phone drops its session cookie and whatever the web view still holds, its
 * keys with it (E2E-15). The device cookie stays, as in a browser. A sign-out the server did not take changes nothing. Blocks:
 * never on the main thread.
 */
class SignOut(private val http: GomHttp, private val cookies: CookieStore, private val web: WebViewData) {
    enum class Result { DONE, NO_CONNECTION, SERVER, OTHER }

    fun run(): Result {
        val answer = http.send("DELETE", "/api/session", null)
        // 401: the session is over already.
        if (!answer.ok && answer.status != 401) {
            return when {
                answer.status == 0 -> Result.NO_CONNECTION
                answer.status >= 500 -> Result.SERVER
                else -> Result.OTHER
            }
        }
        cookies.put(SESSION_COOKIE, null)
        web.delete()
        return Result.DONE
    }
}

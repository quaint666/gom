package io.github.quaint666.gom.core

/** What the web-view app left on the phone. */
interface WebViewData {
    /** The cookies it holds for [origin], as `name=value; name=value`; null when it holds none. */
    fun cookies(origin: String): String?
    /** All its cookies and site data. */
    fun delete()
}

/**
 * The first start after the web-view app (ACC-35): its session and device cookies go into [cookies], `GET /api/me` says whether the
 * session still holds, and only then is the web view's data deleted. Run at every start: with nothing left it asks nothing, and
 * after a start that could not finish it goes on. Blocks: never on the main thread.
 */
class CarryOver(private val origin: String, private val web: WebViewData, private val cookies: CookieStore, private val http: GomHttp,
    private val kept: Kept) {
    sealed interface Result {
        /** The web view holds no sign-in: the app goes on with what it has. */
        data object Nothing : Result
        data class SignedIn(val me: Me) : Result
        /** The server refused the session: sign in again. */
        data class SignedOut(val endedByYou: Boolean) : Result
        /** No answer from Gom: everything is kept, and a later start tries again. */
        data object Retry : Result
        /** This app is older than the server serves: everything is kept (PLT-38). */
        data object TooOld : Result
    }

    fun run(): Result {
        val held = web.cookies(origin).orEmpty().split(';').map(String::trim)
            .associate { it.substringBefore('=') to it.substringAfter('=', "") }
        val carried = listOf(SESSION_COOKIE, DEVICE_COOKIE).filter { !held[it].isNullOrEmpty() }
        if (carried.isEmpty()) return Result.Nothing
        // What the app already has is newer than what the web view was left with.
        for (name in carried) if (cookies[name] == null) cookies.put(name, held[name])

        val answer = http.get("/api/me")
        return when {
            answer.appTooOld -> Result.TooOld
            answer.status == 401 -> {
                cookies.put(SESSION_COOKIE, null)
                val ended = answer.endedByYou != null
                // Ended by the person, so what the web view holds goes too, its keys with it (ACC-31). A session that only ran out wipes nothing.
                if (ended) web.delete()
                Result.SignedOut(ended)
            }
            else -> {
                // A page that is not Gom's answer (a network that wants a sign-in of its own) deletes nothing.
                val me = if (answer.ok) Me.parse(answer.body) else null
                if (me == null) return Result.Retry
                kept.language = me.language
                kept.palette = me.palette
                web.delete()
                Result.SignedIn(me)
            }
        }
    }
}

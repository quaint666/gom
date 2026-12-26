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
 * session still holds, and only then is the web view's data deleted. Run by every way into the app, a push too (PLT-54): once
 * nothing is left it says so in [kept] and does not look again, and after a start that could not finish it goes on. Blocks: never
 * on the main thread.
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

    /** Whether nothing of the web view's sign-in is left to take over. */
    val done: Boolean get() = kept.carried

    @Synchronized
    fun run(): Result {
        if (done) return Result.Nothing
        // A web view that cannot be started (Android is updating it): a later start tries again.
        val held = held() ?: return Result.Retry
        val result = carry(held)
        // Whatever could not be deleted is looked for again.
        if (held()?.isEmpty() == true) kept.carried = true
        return result
    }

    /** Gom's cookies in the web view, by name; null when the web view cannot be asked. */
    private fun held(): Map<String, String>? {
        val line = try { web.cookies(origin) } catch (_: RuntimeException) { return null }
        return line.orEmpty().split(';').map(String::trim)
            .associate { it.substringBefore('=') to it.substringAfter('=', "") }
            .filter { (name, value) -> (name == SESSION_COOKIE || name == DEVICE_COOKIE) && value.isNotEmpty() }
    }

    private fun carry(held: Map<String, String>): Result {
        if (held.isEmpty()) return Result.Nothing
        // What the app already has is newer than what the web view was left with.
        for ((name, value) in held) if (cookies[name] == null) cookies.put(name, value)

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

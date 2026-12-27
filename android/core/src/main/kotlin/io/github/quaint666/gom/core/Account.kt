package io.github.quaint666.gom.core

import org.json.JSONObject

/** The person's sign-in as the screens ask for it. Every call blocks: never on the main thread. */
class Account(private val http: GomHttp, private val cookies: CookieStore, private val kept: Kept, private val web: WebViewData,
    private val codes: BackupCodes, private val copies: Copies) {

    /** Also told when what the person had here is removed, by whoever holds more of it (pictures in memory). */
    var onWiped: () -> Unit = {}

    /** Removes everything of the person's from this phone (ACC-41). */
    private fun wipe() {
        copies.wipe()
        codes.saved()
        onWiped()
    }

    /** The account was deleted: the server holds no session of it any more. */
    fun deleted() {
        dropSession()
        web.delete()
        wipe()
    }

    /** How the person stands, as far as this phone and the server know. */
    sealed interface State {
        data object SignedOut : State
        /** Signed in, as far as this phone knows, but Gom did not answer. */
        data class Unreachable(val failure: Failure) : State
        data class SignedIn(val me: Me) : State
    }

    /** Whether this phone holds a sign-in, which the server may still refuse. */
    val signedIn: Boolean get() = session != null

    /** This sign-in, so that what was taken in for it is not given to the next (PLT-32). */
    internal val session: String? get() = cookies[SESSION_COOKIE]

    /** Asks who is signed in. With no session cookie nothing is sent (ACC-36). */
    fun state(): State {
        if (!signedIn) return State.SignedOut
        val answer = http.get("/api/me")
        if (answer.status == 401) {
            cookies.put(SESSION_COOKIE, null)
            // Ended by the person from another device: what this one holds goes with it (ACC-31).
            if (answer.endedByYou != null) {
                web.delete()
                wipe()
            }
            return State.SignedOut
        }
        val me = (if (answer.ok) Me.parse(answer.body) else null) ?: return State.Unreachable(Failure.of(answer))
        kept.language = me.language
        kept.palette = me.palette
        val said = JSONObject(answer.body)
        said.text("pattern")?.let { kept.pattern = it }
        // Another person's copies are not this one's to see.
        copies.belongTo(me.id)
        copies.keepMe(answer.body)
        // Settings reads who this is from here, with no request of its own (PLT-57).
        copies.keepAnswer("/api/me", answer.body)
        return State.SignedIn(me)
    }

    /**
     * Who was signed in when the server last answered, on a phone that still holds a sign-in: a member with nothing left to accept,
     * whose chats may be shown before it is asked again (MSG-62). Null for anyone else.
     */
    fun keptMe(): Me? = if (!signedIn) null else copies.keptMe()?.let(Me::parse)?.takeIf { it.standing == "member" && !it.termsNeeded }

    sealed interface SignIn {
        data object Done : SignIn
        /** The password was right and two-step sign-in is on: ask for the code, and send the password again with it (ACC-11). */
        data object CodeWanted : SignIn
        data class Refused(val failure: Failure) : SignIn
    }

    fun signIn(gomId: String, password: String, code: String? = null): SignIn {
        val body = JSONObject().put("gomId", gomId).put("password", password)
        if (code != null) body.put("code", code)
        if (carriesRecoveryKey(body)) return SignIn.Refused(Failure("recovery_key"))
        val answer = http.send("POST", "/api/session", body.toString())
        if (!answer.ok) return if (answer.error == "code_required") SignIn.CodeWanted else SignIn.Refused(Failure.of(answer))
        // The backup code was used: the one that replaces it is kept before anything else can end the app (ACC-40).
        val signedIn = runCatching { JSONObject(answer.body) }.getOrNull()
        val user = signedIn?.text("id")
        val next = signedIn?.text("backupCode")
        if (user != null && next != null) keepBackupCode(user, next)
        return SignIn.Done
    }

    /** Null when signed out; otherwise why not, with nothing changed. */
    fun signOut(): Failure? = when (signOutResult()) {
        SignOut.Result.DONE -> null
        SignOut.Result.NO_CONNECTION -> Failure("network")
        SignOut.Result.SERVER -> Failure("server")
        SignOut.Result.OTHER -> Failure("unknown")
    }

    /** A sign-out the server took leaves no copy of any chat on the phone; a session that only ran out keeps them. */
    fun signOutResult(): SignOut.Result = SignOut(http, cookies, web).run().also { if (it == SignOut.Result.DONE) wipe() }

    fun backupCode(user: String): String? = codes.of(user)

    /** The code that replaces one just used (ACC-40). */
    internal fun keepBackupCode(user: String, code: String) = codes.keep(user, code)

    /** Drops the session cookie of an account that is no more. */
    internal fun dropSession() = cookies.put(SESSION_COOKIE, null)

    fun backupCodeSaved() = codes.saved()
}

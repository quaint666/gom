package io.github.quaint666.gom.core

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * The ways in other than signing in: an invite, asking to join, a reset link, the terms and a friend's link. An invite's or a reset
 * link's secret goes in a header, never in an address (INV-14, ACC-38). Every call blocks: never on the main thread.
 */
class Doors(private val http: GomHttp, private val account: Account) {
    sealed interface Answered {
        /** [body] is empty where the server says nothing. */
        data class Ok(val body: JSONObject) : Answered
        data class Refused(val failure: Failure) : Answered
    }

    private fun ask(method: String, path: String, body: JSONObject? = null, link: String? = null): Answered {
        if (carriesRecoveryKey(body)) return Answered.Refused(Failure("recovery_key"))
        val answer = http.send(method, path, body?.toString(), if (link == null) emptyMap() else mapOf("Gom-Link" to link))
        if (!answer.ok) return Answered.Refused(Failure.of(answer))
        return Answered.Ok(try { JSONObject(answer.body) } catch (_: JSONException) { JSONObject() })
    }

    /** Who invited, for a link that still works (INV-13). */
    fun invite(token: String): Answered = ask("GET", "/api/join", link = token)

    fun join(token: String, form: NewAccount): Answered = ask("POST", "/api/join", form.body(), link = token)

    /** Whether the owner lets people ask to join; false until the server says so. */
    fun signUpOpen(): Boolean = (ask("GET", "/api/sign-up") as? Answered.Ok)?.body?.opt("open") == true

    fun signUp(form: NewAccount, note: String): Answered = ask("POST", "/api/sign-up", form.body().put("note", note))

    /** Takes a request to join back, and the account with it (ACC-18). */
    fun withdraw(): Answered = ask("DELETE", "/api/sign-up").also { if (it is Answered.Ok) account.dropSession() }

    /** Whose password a reset link is for, and whether saving also takes a code (ACC-23). */
    fun reset(token: String): Answered = ask("GET", "/api/reset", link = token)

    fun savePassword(token: String, password: String, code: String?): Answered {
        val body = JSONObject().put("password", password)
        if (code != null) body.put("code", code)
        return ask("POST", "/api/reset", body, link = token).also {
            val saved = (it as? Answered.Ok)?.body ?: return@also
            val user = saved.text("id")
            val next = saved.text("backupCode")
            if (user != null && next != null) account.keepBackupCode(user, next)
        }
    }

    /** Both ticks, for the words of [version] (TRM-5). */
    fun acceptTerms(version: String): Answered =
        ask("POST", "/api/me/terms", JSONObject().put("version", version).put("acceptTerms", true).put("acceptTransfer", true))

    fun askFriend(gomId: String): Answered = ask("POST", "/api/friends/requests", JSONObject().put("gomId", gomId))

    /** A message to whoever runs this Gom, from the privacy page; [replyTo] may be empty. */
    fun contact(body: String, replyTo: String): Answered =
        ask("POST", "/api/contact", JSONObject().put("body", body).put("replyTo", replyTo).put("website", ""))

    /** The person's groups, by id and title, for the welcome screen; none when the server does not say (INV-11). */
    fun groups(): List<Pair<String, String>> {
        val answer = http.get("/api/conversations")
        if (!answer.ok) return emptyList()
        return try {
            JSONArray(answer.body).items().filterIsInstance<JSONObject>().filter { it.text("kind") == "group" }
                .mapNotNull { chat -> chat.text("id")?.let { it to (chat.text("title") ?: "…") } }
        } catch (_: JSONException) {
            emptyList()
        }
    }
}

/** What joining and asking to join both send. */
data class NewAccount(val gomId: String, val password: String, val displayName: String, val acceptTerms: Boolean,
    val acceptTransfer: Boolean, val termsVersion: String) {
    internal fun body(): JSONObject = JSONObject().put("gomId", gomId).put("password", password).put("displayName", displayName)
        .put("acceptTerms", acceptTerms).put("acceptTransfer", acceptTransfer).put("termsVersion", termsVersion)

    /** Not the password, should anything ever print this. */
    override fun toString(): String = "NewAccount($gomId)"
}

package io.github.quaint666.gom.core.thread

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.Failure
import org.json.JSONArray
import org.json.JSONObject

/**
 * What a person does to a message that is there (`MessageActions.cs`). Each answers null when done, else why not; the change itself
 * comes back through the socket. [send] is a request on Gom: method, path, body. Blocks: never on the main thread.
 */
class MessageActions(private val chat: String, private val send: (String, String, String?) -> Answer) {
    /** Puts [emoji] on the message in place of any other of yours; null takes yours back (MSG-13). */
    fun react(message: String, emoji: String?): Failure? =
        if (emoji == null) ask("DELETE", message, "/reaction") else ask("PUT", message, "/reaction", JSONObject().put("emoji", emoji))

    /** Takes back one of your own for everyone (MSG-10). */
    /** Pins it for everyone, or takes the pin away (MSG-14). */
    fun pin(message: String, on: Boolean) = ask(if (on) "PUT" else "DELETE", message, "/pin")

    fun recall(message: String) = ask("DELETE", message, "")

    /** Deletes it for yourself only (MSG-15). */
    fun hide(message: String) = ask("PUT", message, "/hidden")

    /** Removes someone else's, as a group's leader or the owner may (MSG-60). */
    fun remove(message: String) = ask("POST", message, "/remove")

    /** Changes the words of one of your own, naming [mentions] as a new message would (MSG-11, 23). */
    fun edit(message: String, body: String, mentions: List<String> = emptyList()) = ask("PATCH", message, "",
        JSONObject().put("body", body).apply { if (mentions.isNotEmpty()) put("mentions", JSONArray(mentions)) })

    /** The sealed form of each, for a chat that takes nothing readable. */
    fun reactSealed(message: String, keyNumber: Long, sealed: String, signature: String) =
        ask("PUT", message, "/reaction", JSONObject().put("keyNumber", keyNumber).put("sealed", sealed).put("signature", signature))

    /** Who is named goes beside the sealed words, which the server cannot read (MSG-23). */
    fun editSealed(message: String, keyNumber: Long, ciphertext: String, signature: String, revision: Int,
        mentions: List<String> = emptyList(), all: Boolean = false) =
        ask("PATCH", message, "", JSONObject().put("sealed", JSONObject().put("keyNumber", keyNumber).put("ciphertext", ciphertext)
            .put("signature", signature).put("revision", revision)).apply {
            if (mentions.isNotEmpty()) put("mentions", JSONArray(mentions))
            if (all) put("mentionsAll", true)
        })

    private fun ask(method: String, message: String, what: String, body: JSONObject? = null): Failure? {
        val answer = send(method, "/api/conversations/${safe(chat)}/messages/${safe(message)}$what", body?.toString())
        return if (answer.ok) null else Failure.of(answer)
    }

    private fun safe(id: String) = id.filter { it.isLetterOrDigit() || it == '-' }
}

package io.github.quaint666.gom.core.thread

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.chats.matches
import io.github.quaint666.gom.core.items
import org.json.JSONException
import org.json.JSONObject

/** The most one history request gives. */
private const val AT_ONCE = 100

/** What has been found so far; [reached]: when the oldest message looked at was written, null once the whole chat has been. */
class Searched(val messages: List<ThreadMessage>, val reached: Long?)

/**
 * Searching an encrypted chat (`e2e/search.ts`, E2E-61): the server cannot read it, so the history is read back page by page,
 * newest first, each message opened by [words] and matched here as the server matches (MSG-17). The words searched for are
 * never sent, and nothing is kept. At most [most] are found; [found] hears them after each page, and it stops once [wanted] says
 * no. [ask] is a GET on Gom. Blocks: never on the main thread.
 */
fun searchOpened(ask: (String) -> Answer, chat: String, query: String, most: Int, words: (ThreadMessage) -> String?,
    wanted: () -> Boolean, found: (Searched) -> Unit): Failure? {
    val results = mutableListOf<ThreadMessage>()
    val path = "/api/conversations/${chat.filter { it.isLetterOrDigit() || it == '-' }}/messages?limit=$AT_ONCE"
    var before: Long? = null
    while (wanted()) {
        val answer = ask(if (before == null) path else "$path&before=$before")
        if (!answer.ok) return Failure.of(answer)
        val body = try { JSONObject(answer.body) } catch (_: JSONException) { return Failure.of(answer) }
        val page = body.optJSONArray("messages")?.items()?.filterIsInstance<JSONObject>()?.mapNotNull(ThreadMessage::of)
            ?: return Failure.of(answer)
        val newestFirst = page.sortedByDescending { it.seq }
        var looked = 0
        for (message in newestFirst) {
            if (results.size == most || !wanted()) break
            looked++
            if (message.deleted || message.notice != null) continue
            val said = words(message)
            if (!said.isNullOrEmpty() && matches(said, query)) results.add(message.copy(body = said))
        }
        if (!wanted()) break
        val last = newestFirst.getOrNull(looked - 1)
        val more = body.opt("hasMore") == true
        val whole = !more && looked == newestFirst.size
        found(Searched(results.toList(), if (whole) null else last?.createdAt))
        if (results.size == most || !more || last == null) break
        before = last.seq
    }
    return null
}

package io.github.quaint666.gom.core.notify

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.e2e.Content
import io.github.quaint666.gom.core.e2e.Envelope64
import io.github.quaint666.gom.core.e2e.Opened
import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.text
import io.github.quaint666.gom.core.thread.ThreadMessage
import org.json.JSONException
import org.json.JSONObject

/**
 * What a notification may say of an encrypted message. [words]: empty for a sticker, or one that holds files alone. [direct]:
 * a one-to-one chat, the only kind this app can seal a reply for.
 */
data class SealedNotice(val words: String, val sticker: Boolean, val direct: Boolean)

/**
 * The words of encrypted message [message] of [chat], number [seq], for its notification (`e2e/notice.ts`, E2E-62): only at the
 * level "words", never for a chat whose words are hidden (MSG-51), and only when it opens here with its sender checked. Else
 * null, and the server's plain line stands. [list] is the answer of `GET /api/conversations`; [ask] is a GET on Gom; at most
 * [chars] characters of the words are given (0: all). Blocks.
 */
fun sealedNotice(level: String, chat: String, message: String, seq: Long, chars: Int, list: Answer, ask: (String) -> Answer,
    /** Told when [chat] is a thread, before it is opened: the list kept on the phone may not name it yet. */
    adopt: (thread: String, group: String) -> Unit = { _, _ -> }, open: (ThreadMessage, Envelope64) -> Opened?): SealedNotice? {
    if (!mayReply(level, chat, list)) return null
    val row = rowOf(chat, list) ?: return null
    val group = row.text("id")?.takeIf { it != chat }
    group?.let { adopt(chat, it) }
    val direct = group == null && row.text("kind") == "direct"
    val path = "/api/conversations/${chat.filter { it.isLetterOrDigit() || it == '-' }}/messages?before=${seq + 1}&limit=1"
    val answer = ask(path)
    if (!answer.ok) return null
    val page = try { JSONObject(answer.body).optJSONArray("messages") } catch (_: JSONException) { null } ?: return null
    val found = page.items().filterIsInstance<JSONObject>().mapNotNull(ThreadMessage::of)
        .firstOrNull { it.id == message && !it.deleted } ?: return null
    val opened = found.envelope?.let { open(found, it) }?.takeUnless { it.unchecked } ?: return null
    return when (val content = opened.content) {
        is Content.Sticker -> SealedNotice("", true, direct)
        is Content.Words -> SealedNotice(cut(content.text, chars), false, direct)
    }
}

/** [chars] of [text], never half a character. */
private fun cut(text: String, chars: Int): String =
    if (chars <= 0 || text.length <= chars) text else text.substring(0, if (text[chars - 1].isHighSurrogate()) chars - 1 else chars)

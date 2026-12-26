package io.github.quaint666.gom.core.chats

import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.text
import java.text.Normalizer
import java.util.Locale
import org.json.JSONException
import org.json.JSONObject

/** A friend, as the search shows one who has no conversation with you yet. */
data class Person(val id: String, val gomId: String, val name: String, val avatar: String?)

/** `GET /api/friends`' friends; none when [body] is not that answer. */
fun friendsOf(body: String): List<Person> = try {
    JSONObject(body).optJSONArray("friends")?.items()?.filterIsInstance<JSONObject>()?.mapNotNull { friend ->
        Person(friend.text("id") ?: return@mapNotNull null, friend.text("gomId") ?: return@mapNotNull null,
            friend.text("displayName").orEmpty(), friend.text("avatar"))
    }.orEmpty()
} catch (_: JSONException) {
    emptyList()
}

private val MARKS = Regex("""\p{M}""")

/** Text for comparing: no accents, no capitals ("Đào" and "dao" are the same word for a person typing quickly). */
internal fun fold(text: String): String =
    Normalizer.normalize(text, Normalizer.Form.NFD).replace(MARKS, "").replace('đ', 'd').replace('Đ', 'd').lowercase(Locale.forLanguageTag("vi"))

/** Whether every word typed appears in [text], in any order. */
fun matches(text: String, query: String): Boolean {
    val all = fold(text)
    return fold(query).split(Regex("""\s+""")).filter(String::isNotEmpty).all { it in all }
}

/** What a search of the list finds, in the order it shows them (MSG-28): names only, never messages. */
data class Found(val directs: List<Conversation>, val others: List<Person>, val groups: List<Conversation>, val hidden: List<Conversation>) {
    val nothing: Boolean get() = directs.isEmpty() && others.isEmpty() && groups.isEmpty() && hidden.isEmpty()
}

/** Friends by name or Gom ID, then groups, then hidden conversations. [name] is what a chat is called on screen. */
fun search(query: String, chats: List<Conversation>, friends: List<Person>, name: (Conversation) -> String): Found {
    val (hidden, shown) = chats.partition { it.hidden }
    val found = shown.filter { matches("${name(it)} ${it.peerGomId.orEmpty()}", query) }
    val talkedTo = chats.mapNotNull { it.peerGomId }.toSet()
    return Found(
        found.filter { it.kind == "direct" },
        friends.filter { it.gomId !in talkedTo && matches("${it.name} ${it.gomId}", query) },
        found.filter { it.kind != "direct" },
        hidden.filter { matches(name(it), query) },
    )
}

package io.github.quaint666.gom.core

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** The terms' version and the words asked at it, by language and then by the pages' names for them. */
data class Terms(val version: String, val words: Map<String, Map<String, String>>)

/** `GET /api/client` (PLT-36): what a page reads from its HTML. A limit is a Long, a Boolean, a String or a list of Longs. */
data class ClientFacts(val release: String, val minApp: String?, val source: String?, val limits: Map<String, Any>, val reactions: List<String>, val terms: Terms?) {
    companion object {
        /** Null when [body] is not that answer. */
        fun parse(body: String): ClientFacts? = try {
            val facts = JSONObject(body)
            val release = facts.text("release")
            val limits = facts.optJSONObject("limits")
            if (release == null || limits == null) null else ClientFacts(
                release, facts.text("minApp"), facts.text("source"), limitsOf(limits),
                facts.optJSONArray("reactions")?.items()?.filterIsInstance<String>().orEmpty(),
                facts.optJSONObject("terms")?.let(::termsOf),
            )
        } catch (_: JSONException) {
            null
        }

        private fun limitsOf(limits: JSONObject): Map<String, Any> = buildMap {
            for (name in limits.keys()) {
                when (val value = limits.get(name)) {
                    is Boolean, is String -> put(name, value)
                    is Number -> put(name, value.toLong())
                    is JSONArray -> put(name, value.items().filterIsInstance<Number>().map(Number::toLong))
                }
            }
        }

        private fun termsOf(terms: JSONObject): Terms? {
            val version = terms.text("version") ?: return null
            val words = buildMap {
                // The app's two languages; anything else there is not its to read.
                for (language in listOf("vi", "en")) {
                    val said = terms.optJSONObject(language) ?: continue
                    put(language, buildMap { for (name in said.keys()) said.text(name)?.let { put(name, it) } })
                }
            }
            return Terms(version, words)
        }
    }
}

/**
 * Asks the server what it serves, and keeps the last answer. The app reads it at start and each time its socket connects again. A
 * kept answer that no longer serves this release stops [http] at once (PLT-38). Blocks: never on the main thread.
 */
class ClientAddress(private val http: GomHttp, private val kept: Kept) {
    init {
        kept()?.let { http.served(it.minApp) }
    }

    fun kept(): ClientFacts? = kept.client?.let(ClientFacts::parse)

    private var answered: ClientFacts? = null

    /** For what is asked on opening, by whoever comes first: the server's answer once it has given one (PLT-57). */
    @Synchronized
    fun opening(): ClientFacts? = answered ?: read()

    /** The server's answer now; the kept one when it gives none that can be read. */
    @Synchronized
    fun read(): ClientFacts? {
        val answer = http.get("/api/client")
        val facts = if (answer.ok) ClientFacts.parse(answer.body) else null
        if (facts == null) return kept()
        answered = facts
        kept.client = answer.body
        http.served(facts.minApp)
        return facts
    }
}

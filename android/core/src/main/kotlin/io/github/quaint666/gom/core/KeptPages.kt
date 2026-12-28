package io.github.quaint666.gom.core

import java.io.File
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap

/**
 * The words of the public pages (PLT-56), kept on the phone so that a page is drawn as it opens (UX-21). They change only with a
 * release of the server, so they are asked for once each run of the app, and what is kept is shown meanwhile. Blocks: never on
 * the main thread.
 */
class KeptPages(private val http: GomHttp, private val folder: File) {
    private val held = ConcurrentHashMap<String, String>()
    private val asked = ConcurrentHashMap.newKeySet<String>()

    private fun file(language: String) = File(folder, "pages-$language.json")

    /** The last answer for [language], null where there is none. */
    fun held(language: String): String? = held[language]
        ?: try { file(language).takeIf(File::isFile)?.readText()?.also { held[language] = it } } catch (_: IOException) { null }

    /** The answer's status, its words kept where it gave them. */
    fun ask(language: String): Int {
        val got = http.get("/api/pages/$language")
        if (got.ok) {
            asked.add(language)
            held[language] = got.body
            try { file(language).writeText(got.body) } catch (_: IOException) {}
        }
        return got.status
    }

    /** Asks in advance, once; a failure is tried again the next time. */
    fun ahead(language: String) {
        if (language !in asked) ask(language)
    }
}

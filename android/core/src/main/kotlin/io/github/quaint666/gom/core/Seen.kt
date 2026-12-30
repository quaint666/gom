package io.github.quaint666.gom.core

import java.util.concurrent.ConcurrentHashMap

/** What each page read last, so that it shows at once when opened again (UX-38). In memory alone, and only for one sign-in. */
class Seen(private val session: () -> String?) {
    private val kept = ConcurrentHashMap<String, Any>()
    private var of: String? = null

    /** By a name of each page's own. Another sign-in finds nothing. */
    val pages: MutableMap<String, Any>
        @Synchronized get() {
            val now = session()
            if (now != of) {
                kept.clear()
                of = now
            }
            return kept
        }

    fun forget() = kept.clear()
}

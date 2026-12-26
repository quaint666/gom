package io.github.quaint666.gom.core

import java.net.URI

/** A link of Gom's that opens a screen of the app (ACC-38). */
sealed interface DoorLink {
    data class Join(val token: String) : DoorLink
    data class Reset(val token: String) : DoorLink
    data class Add(val gomId: String) : DoorLink

    companion object {
        /** A token or a Gom ID: nothing that would change the address it goes into. */
        private val PART = Regex("""^[A-Za-z0-9_-]+$""")

        /**
         * What [address] opens, or null. Only [origin]'s own links count. An invite's or a reset link's secret comes after "#"; a
         * link made before has it in the path (INV-14).
         */
        fun of(origin: String, address: String): DoorLink? {
            val at = runCatching { URI(address) }.getOrNull() ?: return null
            val gom = URI(origin)
            if (at.scheme != gom.scheme || at.rawAuthority != gom.rawAuthority) return null
            val parts = at.rawPath.orEmpty().removePrefix("/").split('/')
            val secret = (parts.getOrNull(1)?.takeIf(String::isNotEmpty) ?: at.rawFragment)?.takeIf(PART::matches) ?: return null
            return when (parts[0]) {
                "join" -> Join(secret)
                "reset" -> Reset(secret)
                "add" -> parts.getOrNull(1)?.takeIf(PART::matches)?.let(::Add)
                else -> null
            }
        }
    }
}

package io.github.quaint666.gom.core

import java.io.File
import java.io.IOException

/**
 * A new backup code that its owner has not yet said is saved (ACC-40), so that ending the app does not lose it. It is kept as the
 * cookies are, sealed and where no backup reaches, and given only to the person it was made for.
 */
class BackupCodes(private val file: File, private val seal: Seal) {
    @Synchronized
    fun keep(user: String, code: String) {
        file.writeBytes(seal.seal("$user\n$code".toByteArray()))
    }

    /** [user]'s code still to be saved, or null. */
    @Synchronized
    fun of(user: String): String? {
        val sealed = try { file.readBytes() } catch (_: IOException) { return null }
        val clear = seal.open(sealed) ?: return null
        val (owner, code) = String(clear).split('\n', limit = 2).takeIf { it.size == 2 } ?: return null
        return code.takeIf { owner == user }
    }

    @Synchronized
    fun saved() {
        file.delete()
    }
}

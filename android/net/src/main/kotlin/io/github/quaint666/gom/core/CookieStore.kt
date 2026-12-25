package io.github.quaint666.gom.core

import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import okhttp3.Cookie
import okhttp3.HttpUrl

/** The server's session cookie (`SessionCookie.cs`). */
const val SESSION_COOKIE = "__Host-gom"
/** The server's known-device cookie (`DeviceCookie.cs`). */
const val DEVICE_COOKIE = "__Host-gom_device"

/**
 * Where a request finds the cookies it goes with, and leaves the renewed ones. The web-view app's is the web view's jar; the native
 * app's is [CookieStore].
 */
interface SessionCookies {
    /** The `Cookie` header, or null when there is nothing to send. */
    fun header(): String?

    /** Takes the answer's `Set-Cookie` lines. */
    fun take(url: HttpUrl, setCookies: List<String>)
}

/**
 * Gom's two cookies, and no other, kept in [file] as [seal] writes them (SEC-29). It holds no expiry: the server refuses a session
 * that has run out. A file that cannot be opened holds nothing, which signs the phone out.
 */
class CookieStore(private val file: File, private val seal: Seal) : SessionCookies {
    private val names = listOf(SESSION_COOKIE, DEVICE_COOKIE)

    @Synchronized
    operator fun get(name: String): String? = read()[name]

    /** Keeps [value], or drops the cookie when it is null or empty. A name that is not Gom's is ignored. */
    @Synchronized
    fun put(name: String, value: String?) {
        if (name !in names) return
        val held = read().toMutableMap()
        if (value.isNullOrEmpty()) held.remove(name) else held[name] = value
        write(held)
    }

    @Synchronized
    override fun header(): String? {
        val held = read()
        return names.mapNotNull { name -> held[name]?.let { "$name=$it" } }.joinToString("; ").ifEmpty { null }
    }

    /** A renewed cookie replaces the old one, one the server takes back is dropped. */
    override fun take(url: HttpUrl, setCookies: List<String>) {
        for (line in setCookies) {
            val cookie = Cookie.parse(url, line) ?: continue
            put(cookie.name, cookie.value.takeIf { cookie.expiresAt > System.currentTimeMillis() })
        }
    }

    private fun read(): Map<String, String> {
        val sealed = try { file.readBytes() } catch (_: IOException) { return emptyMap() }
        val clear = seal.open(sealed) ?: return emptyMap()
        return String(clear).lineSequence().filter { '=' in it }.associate { it.substringBefore('=') to it.substringAfter('=') }
    }

    /** Written beside the file and moved over it, so that a stop halfway leaves the old one. */
    private fun write(held: Map<String, String>) {
        val next = File(file.path + ".next")
        next.writeBytes(seal.seal(held.entries.joinToString("\n") { "${it.key}=${it.value}" }.toByteArray()))
        Files.move(next.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE)
    }
}

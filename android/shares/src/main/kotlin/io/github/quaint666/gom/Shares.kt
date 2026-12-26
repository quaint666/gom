package io.github.quaint666.gom

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.UUID

/** One file another app shared, before the app has its own copy: what it is called, what kind it is, and a way to read it. */
class ShareSource(val name: String, val type: String, val open: () -> InputStream?)

/** A file the app copied: [file] is in the app's private storage, and [token] is the only way the released app's page names it. */
class SharedFile(val token: String, val name: String, val type: String, val file: File)

/** What [Shares.receive] made of a share: whether anything is held, and how many files could not be taken. */
data class Received(val kept: Boolean, val leftOut: Int)

/** The share waiting for a conversation. [number] tells one share from the next. */
class Held(val number: Int, val text: String, val files: List<SharedFile>)

/**
 * What another app shared into Gom ("Share" in Gallery, a browser, Files), held until the person has chosen a conversation for it.
 * Android lets the app read a shared file only for a while, so each file is copied into the app's own storage at once (the released
 * app's page reads its copy at `/app-share/<token>`, which only the app answers). A copy goes when it is said to be done, when
 * another share replaces it, after [KEEP_MS] (seen when something asks, or the app comes to the front), and with the app's process (a new one empties the folder). One shared
 * while signed in is that sign-in's only ([session], its cookie): after a sign-out it is not offered to whoever signs in next.
 */
class Shares(private val dir: File, private val session: () -> String? = { null }, private val now: () -> Long = System::currentTimeMillis) {
    private var owner: String? = null
    private var text = ""
    private var files: List<SharedFile> = emptyList()
    private var heldAt = 0L
    private var number = 0

    init { dir.deleteRecursively() }

    /**
     * Copies what was shared (call it off the main thread: a video is large) and holds it in place of any earlier share. A file that
     * cannot be read is left out, and counted. At most [MAX_FILES] are copied, a bound for the app's own cache:
     * what a message takes is for the page to say.
     */
    fun receive(words: String, sources: List<ShareSource>): Received {
        val signedIn = session()
        val folder = File(dir, UUID.randomUUID().toString()).apply { mkdirs() }
        val copied = ArrayList<SharedFile>()
        for (source in sources.take(MAX_FILES)) {
            val token = UUID.randomUUID().toString()
            val copy = File(folder, token)
            try {
                val input = source.open() ?: continue
                input.use { from -> copy.outputStream().use { to -> from.copyTo(to) } }
                copied.add(SharedFile(token, source.name, source.type, copy))
            } catch (_: IOException) { copy.delete() } catch (_: SecurityException) { copy.delete() }
        }
        val kept = words.isNotBlank() || copied.isNotEmpty()
        synchronized(this) {
            val before = files
            text = if (kept) words else ""
            files = copied
            heldAt = if (kept) now() else 0L
            owner = signedIn
            number++
            before.firstOrNull()?.file?.parentFile?.deleteRecursively()
        }
        if (!kept) folder.deleteRecursively()
        return Received(kept, sources.size - copied.size)
    }

    /** The share waiting for a conversation; null when there is none or it is older than [KEEP_MS]. */
    @Synchronized fun held(): Held? {
        if (gone()) { drop(); return null }
        if (heldAt == 0L) return null
        return Held(number, text, files)
    }

    /** One file of the share by its token, for the page to read; null when unknown, or when the share has been dropped or is old. */
    @Synchronized fun open(token: String): SharedFile? {
        if (gone()) { drop(); return null }
        return files.firstOrNull { it.token == token }
    }

    /** A share that is too old, or another sign-in's, goes now (the app came to the front). */
    @Synchronized fun sweep() { if (gone()) drop() }

    /** [held] has been put where it was going: it goes, unless a newer share has taken its place meanwhile. */
    @Synchronized fun taken(held: Held) { if (held.number == number) drop() }

    /** The page took it or the person dismissed it. */
    @Synchronized fun drop() {
        files.firstOrNull()?.file?.parentFile?.deleteRecursively()
        text = ""
        files = emptyList()
        heldAt = 0L
    }

    /** Too old, or the sign-in it was shared into has ended. */
    private fun gone() = heldAt != 0L && (now() - heldAt > KEEP_MS || owner != null && owner != session())

    companion object {
        /** How long a share waits for the person to choose a conversation (or to sign in first). */
        const val KEEP_MS = 15 * 60 * 1000L
        const val MAX_FILES = 50
    }
}

/**
 * Whether another app's shared address may be read: only through another app's content provider. A "file:" address, or one of
 * Gom's own providers, would be read with Gom's own rights and could point at its private files (Android's "confused deputy").
 * [app] is Gom's package; an authority may name a user before an "@".
 */
fun mayShare(scheme: String?, authority: String?, app: String): Boolean {
    val provider = authority?.substringAfterLast('@').orEmpty()
    return scheme == "content" && provider.isNotEmpty() && provider != app && !provider.startsWith("$app.")
}

package io.github.quaint666.gom.core

import java.io.File
import java.io.IOException
import java.io.InputStream

private const val GIGABYTE = 1024L * 1024 * 1024
/** What a person may choose as the most that is kept of files and pictures together (MED-46), the first unless chosen. */
val MEDIA_CHOICES = listOf(GIGABYTE, 2 * GIGABYTE, 5 * GIGABYTE, 10 * GIGABYTE)

/** A file of a message's attachment starts so, and the id follows; anything else kept is a picture of a person or a group. */
private const val ATTACHED = "a~"

/**
 * What was fetched, kept in [folder] so that it is shown again without asking (MED-45): the server's own bytes, an encrypted
 * file still sealed, after one line saying what the server said of them. Never in a backup, as [folder] is none's. Blocks.
 */
class MediaKept(private val folder: File,
    /** The most all of it may take, the oldest used going first. */
    private val most: () -> Long = { MEDIA_CHOICES.first() }) {

    class Kept(val said: String, val bytes: InputStream)

    /** The name of what an attachment's [part] is kept under. */
    fun attached(id: String, part: String) = "$ATTACHED$id~$part"

    @Synchronized
    fun get(name: String): Kept? {
        val file = file(name)
        if (!file.isFile) return null
        return try {
            val bytes = file.inputStream().buffered()
            val said = StringBuilder()
            while (true) {
                val next = bytes.read()
                if (next < 0) throw IOException("cut short")
                if (next == '\n'.code) break
                said.append(next.toChar())
            }
            file.setLastModified(System.currentTimeMillis())
            Kept(said.toString(), bytes)
        } catch (_: IOException) {
            file.delete()
            null
        }
    }

    /** Keeps [bytes], written beside and moved over. False where they are too large to keep, or the phone has no room. */
    fun put(name: String, said: String, bytes: InputStream): Boolean {
        if (!folder.isDirectory && !folder.mkdirs()) return false
        val next = File.createTempFile("next", null, folder)
        try {
            next.outputStream().use { out ->
                out.write((said.replace('\n', ' ') + "\n").encodeToByteArray())
                val part = ByteArray(DEFAULT_BUFFER_SIZE)
                var all = 0L
                while (true) {
                    val read = bytes.read(part)
                    if (read < 0) break
                    all += read
                    if (all > most()) return false
                    out.write(part, 0, read)
                }
            }
            synchronized(this) {
                if (!next.renameTo(file(name))) return false
                trim()
            }
            return true
        } finally {
            next.delete()
        }
    }

    @Synchronized
    fun drop(name: String) {
        file(name).delete()
    }

    /** Lets go of the files of attachments no saved message carries any more. */
    @Synchronized
    fun keepOnly(attachments: Set<String>) {
        for (file in folder.listFiles().orEmpty()) {
            if (file.name.startsWith(ATTACHED) && file.name.removePrefix(ATTACHED).substringBefore('~') !in attachments) file.delete()
        }
    }

    @Synchronized
    fun clear() {
        for (file in folder.listFiles().orEmpty()) file.delete()
    }

    /** What each attachment's kept file takes, by id; a small version is a preview, not the file. */
    @Synchronized
    fun attachments(): Map<String, Long> = folder.listFiles().orEmpty().filter { attachedFile(it.name) }
        .groupingBy { it.name.removePrefix(ATTACHED).substringBefore('~') }.fold(0L) { all, file -> all + file.length() }

    /** What the small previews take: the small versions of pictures and videos, and the pictures of people and groups (MED-47). */
    @Synchronized
    fun previews(): Long = folder.listFiles().orEmpty().filter(::preview).sumOf { it.length() }

    @Synchronized
    fun clearPreviews() {
        for (file in folder.listFiles().orEmpty().filter(::preview)) file.delete()
    }

    /** Lets go of the files of these attachments; their previews stay (MED-48, MED-49). */
    @Synchronized
    fun remove(ids: Set<String>) {
        for (file in folder.listFiles().orEmpty()) {
            if (attachedFile(file.name) && file.name.removePrefix(ATTACHED).substringBefore('~') in ids) file.delete()
        }
    }

    private fun attachedFile(name: String) = name.startsWith(ATTACHED) && !name.endsWith("~thumb")

    private fun preview(file: File) = !file.name.startsWith("next") && !attachedFile(file.name)

    private fun file(name: String) = File(folder, name.map { if (it.isLetterOrDigit() || it == '-' || it == '~') it else '_' }
        .joinToString(""))

    /** How much room what is kept takes. */
    @Synchronized
    fun size(): Long = folder.listFiles().orEmpty().sumOf { it.length() }

    @Synchronized
    fun trim() {
        val files = folder.listFiles().orEmpty().filterNot { it.name.startsWith("next") }.sortedBy { it.lastModified() }
        var all = files.sumOf { it.length() }
        val room = most()
        for (file in files) {
            if (all <= room) return
            all -= file.length()
            file.delete()
        }
    }
}

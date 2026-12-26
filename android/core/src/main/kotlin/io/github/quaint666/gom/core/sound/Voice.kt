package io.github.quaint666.gom.core.sound

import java.io.File
import java.io.IOException
import java.io.OutputStream
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.CopyOnWriteArrayList

/** The microphone: 16-bit samples of one channel. The phone's, and in a test one that is fed by hand. */
interface Mic {
    /** Whether the person has let Gom use it. */
    fun allowed(): Boolean

    /** False when it cannot record. [heard] is given each piece; [lost] when a call rings or something else takes the sound. */
    fun start(heard: (ByteArray, Int) -> Unit, lost: () -> Unit): Boolean
    fun stop()
}

/** A recording of a chat: going on, or stopped and kept, unsent. */
data class Clip(val seconds: Int, val recording: Boolean)

private const val HEADER = 44

/**
 * The voice message being recorded or kept (MSG-48, MED-35), in [folder], a private one that no backup reaches: at most [most]
 * seconds at [rate] samples a second, sent as the same WAV file the pages make. It reads and writes the disk: only [stop], which
 * is short, is called on the main thread.
 */
class Voice(private val folder: File, private val rate: Int, private val most: Int) {
    var mic: Mic? = null

    private class Recording(val file: File, val out: OutputStream) {
        var bytes = 0L
    }

    private var recording: Recording? = null
    private var full: File? = null
    private val listeners = CopyOnWriteArrayList<() -> Unit>()

    fun listen(changed: () -> Unit): AutoCloseable {
        listeners.add(changed)
        return AutoCloseable { listeners.remove(changed) }
    }

    @Synchronized
    fun clip(owner: String, chat: String): Clip? {
        val file = fileOf(owner, chat)
        recording?.takeIf { it.file == file }?.let { return Clip(seconds(it.bytes), true) }
        return if (file.isFile) Clip(seconds(file.length() - HEADER), false) else null
    }

    /** False when the microphone cannot be had. One already kept for this chat stays as it is. */
    fun start(owner: String, chat: String): Boolean {
        stop()
        val mic = mic ?: return false
        val file = fileOf(owner, chat)
        val next = synchronized(this) {
            if (file.isFile) return true
            try {
                folder.mkdirs()
                // Its header is written when it is taken, so that one cut short by the app ending is still a recording.
                Recording(file, file.outputStream().also { it.write(ByteArray(HEADER)) }).also { recording = it }
            } catch (_: IOException) {
                return false
            }
        }
        val started = mic.start({ piece, size -> heard(next, piece, size) }, ::stop)
        if (!started) bin(owner, chat) else tell()
        return started
    }

    /** Stops the microphone and keeps what it heard. */
    fun stop() {
        synchronized(this) {
            val now = recording ?: return
            recording = null
            try {
                now.out.close()
            } catch (_: IOException) {
                now.file.delete()
            }
            if (now.bytes == 0L) now.file.delete()
        }
        mic?.stop()
        tell()
    }

    /** The recording as a WAV file, stopped first; null when nothing came of it. The caller bins it once it has it. */
    fun take(owner: String, chat: String): File? {
        stop()
        synchronized(this) {
            val file = fileOf(owner, chat)
            val data = file.length() - HEADER
            if (data <= 0) return null
            return try {
                RandomAccessFile(file, "rw").use { it.write(header(data.toInt())) }
                file
            } catch (_: IOException) {
                null
            }
        }
    }

    /** True once, when this chat's recording reached the limit: it is sent then. */
    @Synchronized
    fun reachedMost(owner: String, chat: String): Boolean = (full == fileOf(owner, chat)).also { if (it) full = null }

    fun bin(owner: String, chat: String) = drop { it == fileOf(owner, chat) }

    /** Another conversation was opened: what was recorded elsewhere is thrown away (MSG-48). */
    fun openedAnother(owner: String, chat: String) = drop { it != fileOf(owner, chat) }

    /** Only [owner]'s stay. */
    fun belongTo(owner: String) = drop { !it.name.startsWith("${safe(owner)}.") }

    /** Signing out: nothing recorded stays on the phone (ACC-41). */
    fun clear() = drop { true }

    private fun drop(which: (File) -> Boolean) {
        if (synchronized(this) { recording?.file?.let(which) == true }) stop()
        synchronized(this) { folder.listFiles()?.filter(which)?.forEach { it.delete() } }
        tell()
    }

    private fun heard(to: Recording, piece: ByteArray, size: Int) {
        val limit = most.toLong() * rate * 2
        val (second, done) = synchronized(this) {
            if (recording !== to) return
            val before = seconds(to.bytes)
            val fits = minOf(size.toLong(), limit - to.bytes).toInt()
            try {
                to.out.write(piece, 0, fits)
                to.bytes += fits
            } catch (_: IOException) {
                // A full phone: what is there is kept.
                return@synchronized false to true
            }
            if (to.bytes >= limit) full = to.file
            (seconds(to.bytes) != before) to (to.bytes >= limit)
        }
        if (done) stop() else if (second) tell()
    }

    private fun seconds(bytes: Long): Int = (bytes.coerceAtLeast(0) / (rate * 2)).toInt()

    private fun fileOf(owner: String, chat: String) = File(folder, "${safe(owner)}.${safe(chat)}.wav")

    private fun safe(name: String) = name.filter { it.isLetterOrDigit() || it == '-' }

    private fun header(data: Int): ByteArray = ByteBuffer.allocate(HEADER).order(ByteOrder.LITTLE_ENDIAN)
        .put("RIFF".toByteArray()).putInt(36 + data).put("WAVE".toByteArray())
        .put("fmt ".toByteArray()).putInt(16).putShort(1).putShort(1).putInt(rate).putInt(rate * 2).putShort(2).putShort(16)
        .put("data".toByteArray()).putInt(data).array()

    private fun tell() = listeners.forEach { it() }
}

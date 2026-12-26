package io.github.quaint666.gom.core.sound

import io.github.quaint666.gom.shared.Lists
import java.util.concurrent.CopyOnWriteArrayList

/** What plays one sound: the phone's player, and in a test one that only says what it was asked. Times are in milliseconds. */
interface Speaker {
    /** False when it cannot be played here. [ended] at its end; [interrupted] when something else needs the sound (MED-36). */
    fun load(sound: ByteArray, ended: () -> Unit, interrupted: () -> Unit): Boolean

    /** False when the phone does not give the sound now. */
    fun play(speed: Float): Boolean
    fun pause()
    fun seek(ms: Int)
    val position: Int
    val length: Int
    fun release()
}

/** The sound that is loaded, and how far it has got. */
data class Playing(val id: String, val playing: Boolean, val position: Int, val length: Int)

/**
 * Gom's one player of sounds (MED-10): one starting stops any other, each keeps its speed and the one loaded keeps its place while
 * the screen is drawn again. Blocks: [toggle] is never called on the main thread.
 */
class Player {
    var speaker: (() -> Speaker)? = null

    private var loaded: Speaker? = null
    private var id: String? = null
    private var wanted: String? = null
    private var playing = false
    private val speeds = mutableMapOf<String, Float>()
    private val listeners = CopyOnWriteArrayList<() -> Unit>()

    fun listen(changed: () -> Unit): AutoCloseable {
        listeners.add(changed)
        return AutoCloseable { listeners.remove(changed) }
    }

    @Synchronized
    fun now(): Playing? {
        val sound = loaded ?: return null
        return Playing(id ?: return null, playing, sound.position, sound.length)
    }

    @Synchronized
    fun speed(of: String): Float = speeds[of] ?: Lists.soundSpeeds.first()

    /** Plays or pauses [of]; [bytes] is asked for only when it is not the one loaded. False when it cannot be played. */
    fun toggle(of: String, bytes: () -> ByteArray?): Boolean {
        synchronized(this) {
            wanted = of
            if (id == of) {
                if (playing) halt() else start()
                tell()
                return true
            }
            unload()
        }
        tell()
        val sound = bytes() ?: return false
        val done = synchronized(this) {
            // Another one was asked for while this one was on its way.
            if (wanted != of || id == of) return true
            val next = speaker?.invoke() ?: return false
            val ready = next.load(sound, ended = { ended(next) }, interrupted = { interrupted(next) })
            if (ready) {
                loaded = next
                id = of
                start()
            } else next.release()
            ready
        }
        tell()
        return done
    }

    /** To [part] of the loaded sound, from 0 to 1. */
    fun seek(of: String, part: Float) {
        synchronized(this) {
            val sound = loaded?.takeIf { id == of } ?: return
            sound.seek((part.coerceIn(0f, 1f) * sound.length).toInt())
        }
        tell()
    }

    /** The next speed, for this sound. */
    fun faster(of: String) {
        synchronized(this) {
            val speeds = Lists.soundSpeeds
            val next = speeds[(speeds.indexOf(speed(of)) + 1) % speeds.size]
            this.speeds[of] = next
            if (id == of && playing) loaded?.play(next)
        }
        tell()
    }

    fun stop() {
        synchronized(this) {
            wanted = null
            unload()
        }
        tell()
    }

    private fun start() {
        playing = loaded?.play(speed(id.orEmpty())) == true
    }

    private fun halt() {
        loaded?.pause()
        playing = false
    }

    private fun unload() {
        loaded?.release()
        loaded = null
        id = null
        playing = false
    }

    private fun ended(sound: Speaker) {
        synchronized(this) {
            if (loaded !== sound) return
            sound.pause()
            sound.seek(0)
            playing = false
        }
        tell()
    }

    private fun interrupted(sound: Speaker) {
        synchronized(this) {
            if (loaded !== sound) return
            halt()
        }
        tell()
    }

    private fun tell() = listeners.forEach { it() }
}

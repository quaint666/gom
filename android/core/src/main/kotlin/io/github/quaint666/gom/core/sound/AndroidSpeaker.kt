package io.github.quaint666.gom.core.sound

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaDataSource
import android.media.MediaPlayer
import java.io.IOException

/** The phone's own player, fed from memory: nothing of a message is written to the phone to be played (MED-39). */
class AndroidSpeaker(context: Context) : Speaker {
    private val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
    private val player = MediaPlayer()
    private var interrupted: () -> Unit = {}
    private val focus = SoundFocus(context, AudioManager.AUDIOFOCUS_GAIN, attributes) { interrupted() }

    override fun load(sound: ByteArray, ended: () -> Unit, interrupted: () -> Unit): Boolean {
        this.interrupted = interrupted
        return try {
            player.setAudioAttributes(attributes)
            player.setDataSource(object : MediaDataSource() {
                override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
                    if (position >= sound.size) return -1
                    val read = minOf(size.toLong(), sound.size - position).toInt()
                    sound.copyInto(buffer, offset, position.toInt(), position.toInt() + read)
                    return read
                }

                override fun getSize(): Long = sound.size.toLong()
                override fun close() {}
            })
            player.setOnCompletionListener { ended() }
            player.prepare()
            true
        } catch (_: IOException) {
            false
        } catch (_: IllegalStateException) {
            false
        }
    }

    override fun play(speed: Float): Boolean {
        if (!focus.take()) return false
        player.start()
        // Only once it plays: setting the speed of a paused one starts it.
        player.playbackParams = player.playbackParams.setSpeed(speed)
        return true
    }

    override fun pause() {
        if (player.isPlaying) player.pause()
        focus.drop()
    }

    override fun seek(ms: Int) = player.seekTo(ms)

    override val position: Int get() = player.currentPosition
    override val length: Int get() = player.duration

    override fun release() {
        focus.drop()
        player.release()
    }
}

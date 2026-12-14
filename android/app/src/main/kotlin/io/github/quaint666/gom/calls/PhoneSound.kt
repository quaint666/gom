package io.github.quaint666.gom.calls

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.projection.MediaProjection
import android.util.Log
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Adds [other]'s 16-bit samples to [mic]'s first [bytes], in place, held at the loudest rather than wrapping round. */
fun mixInto(mic: ByteBuffer, other: ByteBuffer, bytes: Int) {
    val to = mic.duplicate().order(ByteOrder.LITTLE_ENDIAN)
    val from = other.duplicate().order(ByteOrder.LITTLE_ENDIAN)
    for (at in 0 until bytes - 1 step 2) {
        to.putShort(at, (to.getShort(at) + from.getShort(at)).coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort())
    }
}

/**
 * What the phone plays, captured with the screen's leave (section 2f, point 9): media, games and unnamed sounds of apps that allow
 * it, never a call's voice, so the other person does not hear themselves. In the microphone's own rate and channels.
 */
class PhoneSound(projection: MediaProjection, sampleRate: Int, channels: Int) {
    private val record: AudioRecord = try {
        val shape = AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(sampleRate)
            .setChannelMask(if (channels == 2) AudioFormat.CHANNEL_IN_STEREO else AudioFormat.CHANNEL_IN_MONO).build()
        val what = AudioPlaybackCaptureConfiguration.Builder(projection).addMatchingUsage(AudioAttributes.USAGE_MEDIA)
            .addMatchingUsage(AudioAttributes.USAGE_GAME).addMatchingUsage(AudioAttributes.USAGE_UNKNOWN).build()
        AudioRecord.Builder().setAudioFormat(shape).setAudioPlaybackCaptureConfig(what).build()
    } catch (e: SecurityException) {   // the microphone's permission, or the screen's leave, is gone
        throw IllegalStateException(e)
    }
    private var heard: ByteBuffer = ByteBuffer.allocateDirect(0)

    init {
        try { record.startRecording() } catch (e: IllegalStateException) { record.release(); throw e }
    }

    /** Adds what has been played since last asked, up to [bytes], to the microphone's buffer; never waits for more. */
    fun mixInto(mic: ByteBuffer, bytes: Int) {
        if (heard.capacity() < bytes) heard = ByteBuffer.allocateDirect(bytes)
        val read = record.read(heard, bytes, AudioRecord.READ_NON_BLOCKING)
        if (read > 0) mixInto(mic, heard, read)
    }

    fun close() {
        try { record.stop() } catch (_: IllegalStateException) { }
        record.release()
    }
}

/**
 * The phone's sound for the microphone's buffers, which come on the recording's own thread: nothing until a share gives it a capture
 * ([share]), opened at the next buffer (which says the shape to capture in), gone at [stop]. A capture that cannot start leaves the
 * share without sound.
 */
internal class SoundMix {
    private var projection: MediaProjection? = null
    private var sound: PhoneSound? = null

    @Synchronized fun share(from: MediaProjection) { stop(); projection = from }

    @Synchronized fun stop() {
        sound?.close()
        sound = null
        projection = null
    }

    @Synchronized fun add(mic: ByteBuffer, bytes: Int, sampleRate: Int, channels: Int) {
        val from = projection ?: return
        val open = sound ?: try {
            PhoneSound(from, sampleRate, channels).also { sound = it }
        } catch (e: RuntimeException) {
            Log.w(CallLog.TAG, "the phone's sound not captured: ${e.javaClass.simpleName}")
            projection = null
            return
        }
        open.mixInto(mic, bytes)
    }
}

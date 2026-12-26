package io.github.quaint666.gom.core.sound

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import androidx.core.content.ContextCompat
import kotlin.concurrent.thread

/** The phone's microphone, read on a thread of its own. It asks for no permission: the screen has asked before. */
class AndroidMic(private val context: Context, private val rate: Int) : Mic {
    private var recorder: AudioRecord? = null
    private var reader: Thread? = null

    @Volatile
    private var on = false

    @Volatile
    private var lost: () -> Unit = {}

    private val focus = SoundFocus(context, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE,
        AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()) { lost() }

    override fun allowed(): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    @Synchronized
    override fun start(heard: (ByteArray, Int) -> Unit, lost: () -> Unit): Boolean {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return false
        val least = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        if (least <= 0 || !focus.take()) return false
        val next = AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, rate, AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT, least * 4)
        if (next.state == AudioRecord.STATE_INITIALIZED) next.startRecording()
        if (next.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
            next.release()
            focus.drop()
            return false
        }
        this.lost = lost
        recorder = next
        on = true
        reader = thread {
            val buffer = ByteArray(least)
            while (on) {
                val read = next.read(buffer, 0, buffer.size)
                if (read < 0) break
                if (on && read > 0) heard(buffer, read)
            }
            next.release()
        }
        return true
    }

    override fun stop() {
        val (now, reading) = synchronized(this) {
            on = false
            val pair = recorder to reader
            recorder = null
            reader = null
            pair
        }
        if (now == null) return
        // The reader lets go of the recorder itself, so that it is never released while being read.
        if (reading != Thread.currentThread()) reading?.join()
        focus.drop()
    }
}

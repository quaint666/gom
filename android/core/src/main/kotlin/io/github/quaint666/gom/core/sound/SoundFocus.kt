package io.github.quaint666.gom.core.sound

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import androidx.core.content.ContextCompat

/**
 * The phone's sound, held while something plays or records: [lost] is told when a call rings or another app takes it, and when
 * headphones are pulled out (MED-35, MED-36). [gain] is one of [AudioManager]'s kinds of focus.
 */
class SoundFocus(private val context: Context, gain: Int, attributes: AudioAttributes, private val lost: () -> Unit) {
    private val audio = context.getSystemService(AudioManager::class.java)
    private val request = AudioFocusRequest.Builder(gain).setAudioAttributes(attributes)
        .setOnAudioFocusChangeListener { if (it < 0) lost() }.build()
    private val unplugged = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = lost()
    }
    private var held = false

    /** False when the phone does not give it, as during a call. */
    @Synchronized
    fun take(): Boolean {
        if (held) return true
        if (audio.requestAudioFocus(request) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) return false
        ContextCompat.registerReceiver(context, unplugged, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
            ContextCompat.RECEIVER_NOT_EXPORTED)
        held = true
        return true
    }

    @Synchronized
    fun drop() {
        if (!held) return
        held = false
        context.unregisterReceiver(unplugged)
        audio.abandonAudioFocusRequest(request)
    }
}

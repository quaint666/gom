package io.github.quaint666.gom.core.screens

import android.content.Context
import android.graphics.SurfaceTexture
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.view.Surface
import android.view.TextureView
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.LifecycleResumeEffect
import io.github.quaint666.gom.core.AttachmentPictures
import io.github.quaint666.gom.core.sound.SoundFocus
import io.github.quaint666.gom.core.thread.Attached
import io.github.quaint666.gom.core.video.StreamedVideo
import io.github.quaint666.gom.shared.Colours
import java.io.IOException
import kotlinx.coroutines.delay

// A video playing in the viewer, with Android's own player (MED-36, MED-37).

private const val LOOK_MS = 200L

/** The player of one video while its page is the one shown: what it says is asked for on the main thread. */
private class Playback(context: Context, private val source: StreamedVideo, at: Int, private var wanted: Boolean,
    private val changed: () -> Unit) {
    private val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_MOVIE).build()
    private val player = MediaPlayer()
    // Taking the sound also stops one of Gom's own that was playing.
    private val focus = SoundFocus(context, AudioManager.AUDIOFOCUS_GAIN, attributes) { pause() }
    private var surface: Surface? = null
    var ready = false
        private set
    var failed = false
        private set
    private var start = at

    val playing: Boolean get() = ready && player.isPlaying
    val position: Int get() = if (ready) player.currentPosition else start
    val length: Int get() = if (ready) player.duration else 0

    init {
        try {
            player.setAudioAttributes(attributes)
            player.setDataSource(source)
            player.setOnPreparedListener {
                if (it.videoWidth == 0) fail()
                else {
                    ready = true
                    it.seekTo(start.toLong(), MediaPlayer.SEEK_CLOSEST)
                    if (wanted) play()
                    changed()
                }
            }
            player.setOnCompletionListener {
                it.seekTo(0)
                focus.drop()
                changed()
            }
            player.setOnErrorListener { _, _, _ ->
                fail()
                true
            }
            player.prepareAsync()
        } catch (_: IOException) {
            fail()
        } catch (_: RuntimeException) {
            fail()
        }
    }

    private fun fail() {
        failed = true
        ready = false
        changed()
    }

    fun show(texture: SurfaceTexture?) {
        surface?.release()
        surface = texture?.let(::Surface)
        player.setSurface(surface)
    }

    fun play() {
        wanted = true
        if (!ready || !focus.take()) return
        player.start()
        changed()
    }

    fun pause() {
        wanted = false
        if (playing) player.pause()
        focus.drop()
        changed()
    }

    fun seek(part: Float) {
        if (!ready) return
        start = (part.coerceIn(0f, 1f) * player.duration).toInt()
        player.seekTo(start.toLong(), MediaPlayer.SEEK_CLOSEST)
        changed()
    }

    fun release() {
        focus.drop()
        player.release()
        surface?.release()
        source.close()
    }
}

/**
 * One video of the viewer: it starts when its page is the one shown, keeps its place while the phone turns, and pauses when the app
 * is left, a call rings, another app takes the sound or headphones are pulled out (MED-36). One that cannot be played here says so
 * and can be saved (MED-9).
 */
@Composable
internal fun VideoPage(video: Attached, attachments: AttachmentPictures, active: Boolean) {
    val words = LocalWords.current
    val context = LocalContext.current.applicationContext
    val id = video.id ?: return
    val name = video.name.orEmpty()
    var place by rememberSaveable(id) { mutableIntStateOf(0) }
    var playing by remember(id) { mutableStateOf(false) }
    var length by remember(id) { mutableIntStateOf((video.durationMs ?: 0).toInt()) }
    var failed by remember(id) { mutableStateOf(false) }
    var playback by remember(id) { mutableStateOf<Playback?>(null) }
    var texture by remember(id) { mutableStateOf<SurfaceTexture?>(null) }
    fun read() {
        val now = playback ?: return
        playing = now.playing
        failed = now.failed
        place = now.position
        if (now.length > 0) length = now.length
    }
    DisposableEffect(id, active) {
        if (active) {
            playback = Playback(context, StreamedVideo(attachments, id), place, true) { read() }
            playback?.show(texture)
            // What failed at once was told before there was anything to read.
            read()
        }
        onDispose {
            playback?.release()
            playback = null
            playing = false
        }
    }
    LifecycleResumeEffect(id) { onPauseOrDispose { playback?.pause() } }
    LaunchedEffect(playing) {
        while (playing) {
            delay(LOOK_MS)
            read()
        }
    }

    Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
            if (failed) BasicText(words.chat.videoCannotPlay, Modifier.padding(24.dp), style = style(Colours.onBtn, 15, align = TextAlign.Center))
            else {
                val shape = if (video.width != null && video.height != null && video.width > 0 && video.height > 0) {
                    video.width.toFloat() / video.height
                } else 16f / 9
                AndroidView(factory = { made ->
                    TextureView(made).apply {
                        keepScreenOn = true
                        surfaceTextureListener = object : TextureView.SurfaceTextureListener {
                            override fun onSurfaceTextureAvailable(surface: SurfaceTexture, width: Int, height: Int) {
                                texture = surface
                                playback?.show(surface)
                            }

                            override fun onSurfaceTextureSizeChanged(surface: SurfaceTexture, width: Int, height: Int) = Unit
                            override fun onSurfaceTextureUpdated(surface: SurfaceTexture) = Unit
                            override fun onSurfaceTextureDestroyed(surface: SurfaceTexture): Boolean {
                                texture = null
                                playback?.show(null)
                                return true
                            }
                        }
                    }
                }, modifier = Modifier.aspectRatio(shape))
            }
        }
        if (failed) return@Column
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button) {
                if (playing) playback?.pause() else playback?.play()
            }.semantics { contentDescription = if (playing) words.chat.pauseMoving else words.chat.playSound(name) },
                contentAlignment = Alignment.Center) {
                if (playing) Icon(Color.White, *PAUSE) else Icon(Color.White, PLAY)
            }
            val part = if (length > 0) (place.toFloat() / length).coerceIn(0f, 1f) else 0f
            Box(Modifier.weight(1f).height(48.dp).pointerInput(id) { detectTapGestures { playback?.seek(it.x / size.width) } }
                .semantics {
                    contentDescription = words.chat.videoLabel(name, "")
                    progressBarRangeInfo = ProgressBarRangeInfo(part, 0f..1f)
                    setProgress { playback?.seek(it); true }
                }, contentAlignment = Alignment.CenterStart) {
                Box(Modifier.fillMaxWidth().height(4.dp).background(Color.DarkGray))
                Box(Modifier.fillMaxWidth(part).height(4.dp).background(Color.White))
            }
            BasicText("${timeOf(place / 1000)} / ${timeOf(length / 1000)}", style = style(Colours.onBtn, 12))
        }
    }
}

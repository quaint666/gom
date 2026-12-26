package io.github.quaint666.gom.core.screens

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleStartEffect
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.sound.Clip
import io.github.quaint666.gom.shared.Colours
import io.github.quaint666.gom.shared.Lists
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

// A voice message: the microphone where the send button stands, and the bar that takes the field's place (MSG-48, MED-34, MED-35).

private val BIN = arrayOf("M5 7h14", "M9 7V5h6v2", "M7 7l1 12h8l1-12")
private val PAPER = arrayOf("M4 12l16-8-6 16-3-7z", "M11 13l9-9")

/** What the field needs for a voice message: [record] starts one, [bar] stands in the field's place while there is one. */
class Recorder(val record: () -> Unit, val bar: (@Composable () -> Unit)?, val refused: @Composable () -> Unit)

/** The voice message of [chat]; null on a phone with no microphone to hand. [fileBytes] is the server's limit of a file. */
@Composable
internal fun rememberRecorder(gom: Gom, owner: String, chat: String, fileBytes: Long, say: (String) -> Unit): Recorder? {
    val voice = gom.voice
    val mic = voice.mic ?: return null
    val words = LocalWords.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var clip by remember(owner, chat) { mutableStateOf<Clip?>(null) }
    var refused by remember(chat) { mutableStateOf(false) }

    fun send() {
        scope.launch(Dispatchers.IO) {
            val file = voice.take(owner, chat)
            if (file == null) {
                voice.bin(owner, chat)
                scope.launch { say(words.chat.voiceFailed) }
                return@launch
            }
            // A colon is no good in a file name.
            val name = words.chat.voiceFileName(SimpleDateFormat("yyyy-MM-dd HH.mm.ss", Locale.ROOT).format(Date()))
            // It goes up through the tray, where a failure can be tried again, and is sent once it is up.
            if (file.inputStream().use { gom.tray.add(owner, chat, name, fileBytes, it, voice = true) }) voice.bin(owner, chat)
        }
    }

    DisposableEffect(voice, owner, chat) {
        val listening = voice.listen {
            scope.launch {
                clip = voice.clip(owner, chat)
                if (voice.reachedMost(owner, chat)) send()
            }
        }
        scope.launch(Dispatchers.IO) {
            voice.openedAnother(owner, chat)
            val kept = voice.clip(owner, chat)
            scope.launch { clip = kept }
        }
        onDispose {
            listening.close()
            // Left for the list, or for another screen: the microphone stops and the recording is kept.
            voice.stop()
        }
    }
    // Leaving the app stops it too; a call ringing is told by the microphone itself.
    LifecycleStartEffect(voice) { onStopOrDispose { voice.stop() } }

    fun start() {
        refused = false
        gom.player.stop()
        scope.launch(Dispatchers.IO) { if (!voice.start(owner, chat)) scope.launch { say(words.chat.voiceFailed) } }
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) start() else refused = true
    }
    val now = clip
    val bar: (@Composable () -> Unit)? = if (now == null) null else {
        { VoiceBar(now, bin = { scope.launch(Dispatchers.IO) { voice.bin(owner, chat) } }, send = ::send) }
    }
    return Recorder(
        record = {
            // Asked for at the first recording (MED-34).
            if (mic.allowed()) start()
            else permission.launch(Manifest.permission.RECORD_AUDIO)
        },
        bar = bar,
        refused = {
            if (refused) Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp)) {
                ErrorBox(words.chat.micDenied)
                LinkWords(words.common.settings) {
                    context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.fromParts("package", context.packageName, null)))
                }
            }
        },
    )
}

@Composable
private fun VoiceBar(clip: Clip, bin: () -> Unit, send: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    Row(Modifier.fillMaxWidth().background(look.colour(look.pair.surface)).padding(horizontal = 12.dp, vertical = 6.dp)
        .semantics { contentDescription = words.chat.recordingVoice }, verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button, onClick = bin)
            .semantics { contentDescription = words.chat.discardVoice }, contentAlignment = Alignment.Center) {
            Icon(look.colour(look.pair.muted), *BIN)
        }
        // A red dot only while the microphone is on.
        if (clip.recording) Box(Modifier.size(10.dp).clip(CircleShape).background(look.colour(Colours.errText)))
        BasicText("${timeOf(clip.seconds)} / ${timeOf(Lists.VOICE_SECONDS)}", Modifier.weight(1f), style = style(look.pair.text, 16))
        Box(Modifier.size(48.dp).clip(CircleShape).background(look.colour(look.pair.btn)).clickable(role = Role.Button, onClick = send)
            .semantics { contentDescription = words.chat.sendVoice }, contentAlignment = Alignment.Center) {
            Icon(look.colour(Colours.onBtn), *PAPER)
        }
    }
}

package io.github.quaint666.gom.core.screens

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.shared.Lists
import io.github.quaint666.gom.core.AttachmentPictures
import io.github.quaint666.gom.core.sound.Player
import io.github.quaint666.gom.core.sound.Playing
import io.github.quaint666.gom.core.thread.Attached
import io.github.quaint666.gom.shared.Colours
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// The files of a message: a card for each, and for a sound Gom's player (MED-3, MED-7, MED-10).

internal const val PLAY = "M8 5l11 7-11 7z"
internal val PAUSE = arrayOf("M9 5v14", "M15 5v14")
private const val DOWNLOAD = "M12 4v11M7 11l5 5 5-5M5 20h14"
/** How often a playing sound says where it is. */
private const val LOOK_MS = 200L

/** What the cards need of the conversation; [save] is null for a message that has not gone. */
class Files(val player: Player, val play: (String) -> Unit, val save: (Attached) -> Unit)

/** Whether this one is shown as a card: a picture is drawn, and one that is gone is said in words. */
internal fun Attached.carded(): Boolean = kind == "file" && !removed && !shut && id != null

/** The name the recorder gives a voice message in either language (VoiceBar): the word, then when it was said. */
private val VOICE_NAME = Regex(""" \d{4}-\d{2}-\d{2} \d{2}\.\d{2}\.\d{2}\.wav$""")

internal fun isVoice(name: String): Boolean = VOICE_NAME.containsMatchIn(name)

/** How long a voice message plays, in seconds, from its size alone: a header of 44 bytes, two bytes a sample. */
internal fun voiceSeconds(size: Long): Int = ((size - 44) / (Lists.VOICE_RATE * 2)).toInt().coerceAtLeast(0)

/** A time as a player shows it: "0:07", "3:24", "1:02:03". */
internal fun timeOf(seconds: Int): String {
    val hours = seconds / 3600
    val minutes = seconds % 3600 / 60
    val rest = (seconds % 60).toString().padStart(2, '0')
    return if (hours > 0) "$hours:${minutes.toString().padStart(2, '0')}:$rest" else "$minutes:$rest"
}

@Composable
internal fun FileCards(shown: List<Attached>, files: Files, sent: Boolean, ink: io.github.quaint666.gom.shared.Tone) {
    val words = LocalWords.current
    val look = LocalLook.current
    for (file in shown) {
        val name = cleanName(file.name.orEmpty(), words.chat.fileFallbackName)
        Column(Modifier.widthIn(min = 200.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (file.audio) Sound(file, name, files, ink)
                else Column(Modifier.weight(1f)) {
                    BasicText(name, style = style(ink, 15, FontWeight.SemiBold), maxLines = 2, overflow = TextOverflow.Ellipsis)
                    file.size?.let { BasicText(size(it.toInt(), words.locale), style = style(ink, 12)) }
                }
                // A voice message is saved from its message's menu (MED-54).
                if (sent && !(file.audio && isVoice(name))) Box(Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button) { files.save(file) }
                    .semantics { contentDescription = words.chat.save }, contentAlignment = Alignment.Center) {
                    Icon(look.colour(ink), DOWNLOAD)
                }
            }
            // Everyone in the conversation sees it, the sender too.
            if (isAppFile(name)) BasicText(words.chat.appFileWarning,
                Modifier.clip(RoundedCornerShape(8.dp)).background(look.colour(look.pair.surface)).padding(8.dp),
                style = style(Colours.errText, 13, FontWeight.SemiBold))
        }
    }
}

/** The card's player: play or pause, where it is, and how fast. */
@Composable
private fun androidx.compose.foundation.layout.RowScope.Sound(file: Attached, name: String, files: Files,
    ink: io.github.quaint666.gom.shared.Tone) {
    val words = LocalWords.current
    val look = LocalLook.current
    val id = file.id ?: return
    val player = files.player
    var now by remember(id) { mutableStateOf<Playing?>(null) }
    var speed by remember(id) { mutableFloatStateOf(player.speed(id)) }
    val scope = rememberCoroutineScope()
    fun read() {
        now = player.now()?.takeIf { it.id == id }
        speed = player.speed(id)
    }
    DisposableEffect(player, id) {
        val listening = player.listen { scope.launch { read() } }
        read()
        onDispose { listening.close() }
    }
    LaunchedEffect(now?.playing) {
        while (now?.playing == true) {
            delay(LOOK_MS)
            read()
        }
    }
    val playing = now?.playing == true
    val length = now?.length ?: 0
    val part = if (length > 0) ((now?.position ?: 0).toFloat() / length).coerceIn(0f, 1f) else 0f
    Box(Modifier.size(48.dp).clip(CircleShape).background(look.colour(look.pair.btn))
        .clickable(role = Role.Button) { files.play(id) }.semantics {
            contentDescription = if (playing) words.chat.pauseMoving else words.chat.playSound(name)
        }, contentAlignment = Alignment.Center) {
        if (playing) Icon(look.colour(Colours.onBtn), *PAUSE) else Icon(look.colour(Colours.onBtn), PLAY)
    }
    val voice = isVoice(name)
    Column(Modifier.weight(1f)) {
        if (!voice) BasicText(name, style = style(ink, 14, FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis)
        Box(Modifier.fillMaxWidth().height(24.dp).pointerInput(id) { detectTapGestures { player.seek(id, it.x / size.width) } }
            .pointerInput(id) { detectHorizontalDragGestures { change, _ -> player.seek(id, change.position.x / size.width); change.consume() } }
            .semantics {
                contentDescription = words.chat.soundPosition
                progressBarRangeInfo = ProgressBarRangeInfo(part, 0f..1f)
                setProgress { player.seek(id, it); true }
            }, contentAlignment = Alignment.CenterStart) {
            Box(Modifier.fillMaxWidth().height(4.dp).background(look.colour(look.pair.border)))
            Box(Modifier.fillMaxWidth(part).height(4.dp).background(look.colour(look.pair.link)))
        }
        val at = (now?.position ?: 0) / 1000
        // A voice message says one time: its length, or where it has got to.
        val said = if (voice) timeOf(if (at > 0) at else if (length > 0) length / 1000 else voiceSeconds(file.size ?: 0))
            else if (now != null) "${timeOf(at)} / ${timeOf(length / 1000)}" else file.size?.let { size(it.toInt(), words.locale) }
        said?.let { BasicText(it, style = style(ink, 12)) }
    }
    val times = if (speed == speed.toInt().toFloat()) speed.toInt().toString() else speed.toString()
    // A voice message offers its speed only while it plays.
    if (!voice || playing) Box(Modifier.heightIn(min = 48.dp).width(40.dp).clickable(onClickLabel = words.chat.soundSpeed, role = Role.Button) { player.faster(id) },
        contentAlignment = Alignment.Center) { BasicText("$times×", style = style(ink, 13, FontWeight.SemiBold)) }
}

/** Saves a file of a message into the phone's folders, by its kind (MED-32). Blocks: never on the main thread. */
private fun saveAttached(context: Context, attachments: AttachmentPictures, file: Attached, name: String): Boolean {
    val id = file.id ?: return false
    // A sound is asked for as one that plays, so that the server says which kind of sound it is.
    return attachments.stream(id, play = file.audio) { type, bytes -> saveCopy(context, name, type) { bytes.copyTo(it) } }
}

/**
 * The conversation's cards: [say] shows what happened. An app file is asked about first, and nothing is saved unless a person
 * asked (MED-7, MED-32).
 */
@Composable
internal fun rememberFiles(player: Player, attachments: AttachmentPictures, say: (String) -> Unit): Files {
    val words = LocalWords.current
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    var asking by remember { mutableStateOf<Attached?>(null) }
    fun name(file: Attached) = cleanName(file.name.orEmpty(), words.chat.fileFallbackName)
    fun save(file: Attached) {
        scope.launch {
            val saved = withContext(Dispatchers.IO) { saveAttached(context, attachments, file, name(file)) }
            say(if (saved) words.settings.saved else words.errors.other)
        }
    }
    asking?.let { file ->
        Sheet(words.chat.appFileQ, { asking = null }) {
            Question(words.chat.appFileQ, words.chat.appFileNote, words.chat.appFileYes, words.common.cancel, { asking = null }) {
                asking = null
                save(file)
            }
        }
    }
    DisposableEffect(player) { onDispose { player.stop() } }
    return Files(player,
        play = { id ->
            scope.launch {
                val played = withContext(Dispatchers.IO) { player.toggle(id) { attachments.bytes(id, play = true) } }
                if (!played) say(words.errors.other)
            }
        },
        save = { file -> if (isAppFile(name(file))) asking = file else save(file) })
}

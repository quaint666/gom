package io.github.quaint666.gom.core.screens

import android.net.Uri
import android.view.KeyEvent
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.content.MediaType
import androidx.compose.foundation.content.ReceiveContentListener
import androidx.compose.foundation.content.consume
import androidx.compose.foundation.content.contentReceiver
import androidx.compose.foundation.content.hasMediaType
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.showsNothing
import io.github.quaint666.gom.core.send.Upload
import io.github.quaint666.gom.core.thread.ThreadMessage
import io.github.quaint666.gom.shared.Colours
import kotlinx.coroutines.delay

private val SEND = arrayOf("M4 12l16-8-6 16-3-7z", "M11 13l9-9")
private val CLOSE = arrayOf("M6 6l12 12M18 6L6 18")

private val MIC = arrayOf("M12 4a3 3 0 0 1 3 3v4a3 3 0 0 1 -6 0V7a3 3 0 0 1 3-3z", "M6 11a6 6 0 0 0 12 0", "M12 17v3")

/** How long a tap on the microphone is ignored after it takes the send button's place (MSG-48). */
private const val IGNORE_MS = 500L

/** How many lines the field grows to before it scrolls. */
private const val LINES = 6

/**
 * Whether [event] is Enter on a keyboard with keys, which sends; with Shift it adds a line, and so does the Enter of an on-screen
 * keyboard (MSG-18).
 */
private fun sends(event: KeyEvent): Boolean = event.keyCode in listOf(KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER) &&
    !event.isShiftPressed && event.flags and KeyEvent.FLAG_SOFT_KEYBOARD == 0

/** What answers or changes a message, the field and the send button. The button takes no focus, so that the keyboard stays up. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun Composer(writing: Writing, me: String, upLast: () -> ThreadMessage?, send: (String) -> Unit, attach: Attach? = null,
    recorder: Recorder? = null, smile: Smile? = null,
    /** The "@" list, while one is open. */
    mentioning: Mentioning? = null,
    /** Nothing goes for now: what is typed stays. */
    held: Boolean = false) {
    val words = LocalWords.current
    val look = LocalLook.current
    val draft = writing.draft
    // A change to a message takes no pictures: they are left to the keyboard or the clipboard.
    val receive by rememberUpdatedState(attach?.given.takeIf { writing.editing == null })
    val pictures = remember { pictureReceiver { receive } }
    // Pictures wait for the next new message, not for a change to one; it goes once all of them are up (MED-22).
    val files = if (writing.editing == null) attach?.items.orEmpty().filterNot { it.voice } else emptyList()
    val up = files.all { it.state == Upload.UP }
    val ready = !held && up && (draft.text.isNotBlank() || files.isNotEmpty())
    fun go() {
        val body = draft.text.toString().let { if (showsNothing(it)) "" else it.trim() }
        if (!held && up && (body.isNotEmpty() || files.isNotEmpty())) send(body)
    }
    val reply = writing.reply
    if (writing.editing != null) Bar(words.chat.editing, null, words.chat.cancelEdit, writing::cancel)
    else if (reply != null) {
        val who = if (reply.senderId == me) words.chat.yourself else reply.senderName.orEmpty()
        Bar(words.chat.replyingTo(who), quoted(reply.snippet, reply.sticker, reply.attachment, words), words.chat.cancelReply, writing::cancel)
    }
    if (writing.editing == null) attach?.strip?.invoke()
    recorder?.refused?.invoke()
    recorder?.bar?.let {
        it()
        return
    }
    // The microphone takes the send button's place while there is nothing to send (MSG-48).
    val voice = recorder?.takeIf { writing.editing == null && draft.text.isBlank() && files.isEmpty() }
    // For a moment after what was there has gone, a tap is the send's second one, not a recording.
    var sendable by remember { mutableStateOf(voice == null) }
    var ignored by remember { mutableStateOf(false) }
    LaunchedEffect(voice == null) {
        if (voice != null && sendable) {
            ignored = true
            delay(IGNORE_MS)
        }
        sendable = voice == null
        ignored = false
    }
    Row(Modifier.fillMaxWidth().background(look.colour(look.pair.surface)).padding(horizontal = 12.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
        val shape = RoundedCornerShape(24.dp)
        if (writing.editing == null && attach != null) AddPictures(attach.pick)
        // The field and its face are one box, the face at its end, as on the pages.
        Row(Modifier.weight(1f).clip(shape).background(look.colour(look.pair.bg)).border(1.dp, look.colour(look.pair.edge), shape),
            verticalAlignment = Alignment.Bottom) {
        BasicTextField(
            draft,
            Modifier.weight(1f).heightIn(min = 44.dp).contentReceiver(pictures).onFocusChanged { if (it.isFocused) smile?.typing?.invoke() }
                .onPreviewKeyEvent { pressed ->
                    val event = pressed.nativeKeyEvent
                    val down = event.action == KeyEvent.ACTION_DOWN
                    when {
                        // A word still being composed is left to the keyboard.
                        draft.composition != null -> false
                        mentioning?.takes(event) == true -> true
                        event.keyCode == KeyEvent.KEYCODE_ESCAPE && (writing.editing != null || writing.reply != null) -> {
                            if (down) writing.cancel()
                            true
                        }
                        // Up in an empty field changes the last thing you wrote (MSG-11).
                        event.keyCode == KeyEvent.KEYCODE_DPAD_UP && draft.text.isEmpty() && writing.editing == null -> {
                            val last = upLast()
                            if (down && last != null) writing.edit(last)
                            last != null
                        }
                        sends(event) -> {
                            if (down) go()
                            true
                        }
                        else -> false
                    }
                }
                .semantics { contentDescription = words.chat.typeMessage },
            textStyle = style(look.pair.text, 16),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            lineLimits = TextFieldLineLimits.MultiLine(maxHeightInLines = LINES),
            cursorBrush = SolidColor(look.colour(look.pair.link)),
            decorator = { field ->
                Box(Modifier.padding(horizontal = 16.dp, vertical = 11.dp)) {
                    if (draft.text.isEmpty()) BasicText(words.chat.typeMessage, style = style(look.pair.muted, 16))
                    field()
                }
            },
        )
        if (smile != null) SmileButton(smile)
        }
        if (voice != null) Box(
            Modifier.size(48.dp).clip(CircleShape).background(look.colour(look.pair.btn))
                .clickable(role = Role.Button) { if (!ignored) voice.record() }.semantics { contentDescription = words.chat.recordVoice },
            contentAlignment = Alignment.Center,
        ) { Icon(look.colour(Colours.onBtn), *MIC) }
        else Box(
            Modifier.size(48.dp).alpha(if (ready) 1f else 0.6f).clip(CircleShape).background(look.colour(look.pair.btn))
                .clickable(enabled = ready, role = Role.Button) { go() }.semantics { contentDescription = words.chat.send },
            contentAlignment = Alignment.Center,
        ) { Icon(look.colour(Colours.onBtn), *SEND) }
    }
}

/** Takes the pictures out of what is pasted or given by the keyboard; words are left to the field. */
@OptIn(ExperimentalFoundationApi::class)
private fun pictureReceiver(to: () -> ((List<Uri>) -> Unit)?) = ReceiveContentListener { content ->
    val give = to()
    if (give == null || !content.hasMediaType(MediaType.Image)) content else {
        val given = mutableListOf<Uri>()
        val rest = content.consume { item -> item.uri?.also(given::add) != null }
        if (given.isNotEmpty()) give(given)
        rest
    }
}

/** The line above the field saying what is being answered or changed, with its way out. */
@Composable
private fun Bar(title: String, said: String?, cancel: String, act: () -> Unit) {
    val look = LocalLook.current
    val side = look.colour(look.pair.btn)
    Row(Modifier.fillMaxWidth().background(look.colour(look.pair.surface)).padding(start = 12.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically) {
        // `.rb-text`: a bar in the chat's colour beside what is answered.
        Column(Modifier.weight(1f).drawBehind { drawRect(side, size = Size(3.dp.toPx(), size.height)) }.padding(start = 11.dp)
            .semantics(mergeDescendants = true) {}) {
            BasicText(title, style = style(look.pair.link, 13, FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (said != null) BasicText(said, style = style(look.pair.muted, 13), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Box(Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button, onClick = act).semantics { contentDescription = cancel },
            contentAlignment = Alignment.Center) { Icon(look.colour(look.pair.muted), *CLOSE, size = 18.dp) }
    }
}

/** What stands where the field would be, when nothing can be written here. */
@Composable
fun NoComposer(said: String) {
    val look = LocalLook.current
    BasicText(said, Modifier.fillMaxWidth().background(look.colour(look.pair.surface)).padding(16.dp),
        style = style(look.pair.muted, 14, align = androidx.compose.ui.text.style.TextAlign.Center))
}

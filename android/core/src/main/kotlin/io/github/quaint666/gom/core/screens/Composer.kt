package io.github.quaint666.gom.core.screens

import android.view.KeyEvent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.send.Upload
import io.github.quaint666.gom.core.thread.ThreadMessage
import io.github.quaint666.gom.shared.Colours

private val SEND = arrayOf("M4 12l16-8-6 16-3-7z", "M11 13l9-9")
private val CLOSE = arrayOf("M6 6l12 12M18 6L6 18")

/** How many lines the field grows to before it scrolls. */
private const val LINES = 6

/**
 * Whether [event] is Enter on a keyboard with keys, which sends; with Shift it adds a line, and so does the Enter of an on-screen
 * keyboard (MSG-18).
 */
private fun sends(event: KeyEvent): Boolean = event.keyCode in listOf(KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER) &&
    !event.isShiftPressed && event.flags and KeyEvent.FLAG_SOFT_KEYBOARD == 0

/** What answers or changes a message, the field and the send button. The button takes no focus, so that the keyboard stays up. */
@Composable
fun Composer(writing: Writing, me: String, upLast: () -> ThreadMessage?, send: (String) -> Unit, attach: Attach? = null) {
    val words = LocalWords.current
    val look = LocalLook.current
    val draft = writing.draft
    // Pictures wait for the next new message, not for a change to one; it goes once all of them are up (MED-22).
    val files = if (writing.editing == null) attach?.items.orEmpty() else emptyList()
    val up = files.all { it.state == Upload.UP }
    val ready = up && (draft.text.isNotBlank() || files.isNotEmpty())
    fun go() {
        val body = draft.text.toString().trim()
        if (up && (body.isNotEmpty() || files.isNotEmpty())) send(body)
    }
    val reply = writing.reply
    if (writing.editing != null) Bar(words.chat.editing, null, words.chat.cancelEdit, writing::cancel)
    else if (reply != null) {
        val who = if (reply.senderId == me) words.chat.yourself else reply.senderName.orEmpty()
        Bar(words.chat.replyingTo(who), quoted(reply.snippet, reply.sticker, reply.attachment, words), words.chat.cancelReply, writing::cancel)
    }
    if (writing.editing == null) attach?.strip?.invoke()
    Row(Modifier.fillMaxWidth().background(look.colour(look.pair.surface)).padding(horizontal = 12.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
        val shape = RoundedCornerShape(24.dp)
        if (writing.editing == null && attach != null) AddPictures(attach.pick)
        BasicTextField(
            draft,
            Modifier.weight(1f).heightIn(min = 44.dp).clip(shape).background(look.colour(look.pair.bg))
                .border(1.dp, look.colour(look.pair.edge), shape)
                .onPreviewKeyEvent { pressed ->
                    val event = pressed.nativeKeyEvent
                    val down = event.action == KeyEvent.ACTION_DOWN
                    when {
                        // A word still being composed is left to the keyboard.
                        draft.composition != null -> false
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
        Box(
            Modifier.size(48.dp).alpha(if (ready) 1f else 0.6f).clip(CircleShape).background(look.colour(look.pair.btn))
                .clickable(enabled = ready, role = Role.Button) { go() }.semantics { contentDescription = words.chat.send },
            contentAlignment = Alignment.Center,
        ) { Icon(look.colour(Colours.onBtn), *SEND) }
    }
}

/** The line above the field saying what is being answered or changed, with its way out. */
@Composable
private fun Bar(title: String, said: String?, cancel: String, act: () -> Unit) {
    val look = LocalLook.current
    Row(Modifier.fillMaxWidth().background(look.colour(look.pair.surface)).padding(start = 16.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}) {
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

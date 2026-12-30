package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.chats.listTime
import io.github.quaint666.gom.core.thread.ThreadMessage
import io.github.quaint666.gom.shared.Words
import java.time.ZoneId

// The pinned messages (MSG-14): the newest under the header with a count, and all of them in a list.

/** Those still here: a pin of a message whose time is up goes with it (MSG-46). */
private fun standing(pins: List<ThreadMessage>, now: Long) = pins.filter { it.expiresAt == null || it.expiresAt > now }

private fun pinWords(pin: ThreadMessage, words: Words): String = when {
    pin.sealed -> words.chat.cannotOpen
    pin.sticker != null -> words.common.sticker
    pin.body.isNotEmpty() -> pin.body
    else -> carried(pin, words).joinToString(" ")
}

/** The newest pin under the header; with more than one, their count opens them all. [reveal] goes to a pinned message. */
@Composable
internal fun PinBar(pins: List<ThreadMessage>, me: String, now: Long, reveal: (String) -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    var all by rememberSaveable { mutableStateOf(false) }
    val shown = standing(pins, now)
    val newest = shown.firstOrNull() ?: return
    Column(Modifier.fillMaxWidth().background(look.colour(look.pair.surface)).padding(horizontal = 12.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Column(Modifier.weight(1f).heightIn(min = 48.dp).clickable(role = Role.Button) { reveal(newest.id) },
                verticalArrangement = Arrangement.Center) {
                BasicText(words.chat.pinned, style = style(look.pair.link, 13, FontWeight.SemiBold))
                BasicText(pinWords(newest, words), style = style(look.pair.text, 14), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (shown.size > 1) SmallButton(words.chat.pinCount(shown.size)) { all = !all }
        }
        if (all && shown.size > 1) for (pin in shown) Pin(pin, me, now) { all = false; reveal(pin.id) }
    }
}

/** All of them, in the conversation's information (MSG-58). */
@Composable
internal fun PinRows(pins: List<ThreadMessage>, me: String, now: Long, reveal: (String) -> Unit) {
    val shown = standing(pins, now)
    if (shown.isEmpty()) return
    SectionTitle(LocalWords.current.chat.pinned)
    for (pin in shown) Pin(pin, me, now) { reveal(pin.id) }
}

@Composable
private fun Pin(pin: ThreadMessage, me: String, now: Long, tap: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val who = if (pin.senderId == me) words.common.you else pin.senderName
    Column(Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Button, onClick = tap).padding(vertical = 6.dp)) {
        BasicText("$who · ${listTime(pin.createdAt, now, ZoneId.systemDefault(), words)}", style = style(look.pair.muted, 13))
        BasicText(pinWords(pin, words), style = style(look.pair.text, 15), maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

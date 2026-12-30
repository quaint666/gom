package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Pictures
import io.github.quaint666.gom.core.thread.ThreadMessage
import io.github.quaint666.gom.shared.Colours

/** What a message's menu asks for. */
sealed interface Choose {
    /** [emoji] in place of yours, or with null yours taken back. */
    data class React(val emoji: String?) : Choose
    data object Reply : Choose
    /** A new thread from this message (THR-2). */
    data object Thread : Choose
    data object Copy : Choose
    data object Save : Choose
    data object Forward : Choose
    data object Edit : Choose
    data object Recall : Choose
    data object Hide : Choose
    data object Remove : Choose
    data object Report : Choose
    data class Pin(val on: Boolean) : Choose
}

/** What this person may do with the message, beside copying it. */
class May(val answer: Boolean, val edit: Boolean, val remove: Boolean, val save: Boolean = false, val report: Boolean = false,
    /** Whether it is pinned now; null where pinning is not offered. */
    val pinned: Boolean? = null,
    val forward: Boolean = false, val thread: Boolean = false)

private enum class Asks { CHOICES, OWN, HIDE, REMOVE }

/** The menu of one message (MSG-13, 14, 15, 38, 56, 57, 60). [reactions] are the ones the server takes. */
@Composable
fun MessageMenu(message: ThreadMessage, me: String, reactions: List<String>, may: May, chosen: (Choose) -> Unit, close: () -> Unit) {
    val words = LocalWords.current
    val said = words.chat
    var asks by remember { mutableStateOf(Asks.CHOICES) }
    val mine = message.senderId == me
    Sheet(said.messageOptions, close, menu = true) {
        when (asks) {
            Asks.CHOICES -> {
                val yours = message.reactions.firstOrNull { reaction -> reaction.users.any { it.first == me } }?.emoji
                Emojis(reactions, yours) { chosen(Choose.React(if (it == yours) null else it)) }
                if (may.answer) Choice(said.reply, ICON_REPLY) { chosen(Choose.Reply) }
                if (may.thread) Choice(words.threads.replyInThread, ICON_THREADS) { chosen(Choose.Thread) }
                if (message.body.isNotEmpty()) Choice(said.copy, ICON_COPY) { chosen(Choose.Copy) }
                may.pinned?.let { pinned -> Choice(if (pinned) said.unpin else said.pin, ICON_PIN) { chosen(Choose.Pin(!pinned)) } }
                if (may.forward) Choice(said.forward, ICON_FORWARD) { chosen(Choose.Forward) }
                if (may.save) Choice(said.save, ICON_DOWNLOAD) { chosen(Choose.Save) }
                if (may.edit) Choice(said.edit, ICON_PENCIL) { chosen(Choose.Edit) }
                if (mine) Choice(said.removeMessage, ICON_TRASH, Colours.errText) { asks = Asks.OWN }
                else Choice(said.deleteForMe, ICON_TRASH, Colours.errText) { asks = Asks.HIDE }
                if (may.remove) Choice(said.removeForAll, ICON_TRASH, Colours.errText) { asks = Asks.REMOVE }
                if (may.report) Choice(words.common.report, ICON_ALERT) { chosen(Choose.Report) }
            }
            // Your own offers one "Remove", which then asks which of the two (MSG-38).
            Asks.OWN -> {
                BasicText(said.removeQ, Modifier.padding(8.dp), style = style(LocalLook.current.pair.text, 16, FontWeight.SemiBold))
                Explained(said.recallAll, said.recallAllNote, ICON_UNDO, Colours.errText) { chosen(Choose.Recall) }
                Explained(said.deleteForMe, said.deleteForMeNote, ICON_TRASH) { chosen(Choose.Hide) }
                ButtonRow { Fit { Button(words.common.cancel, secondary = true, act = close) } }
            }
            Asks.HIDE -> Ask(said.hideQ, null, said.deleteForMe, words.common.cancel, close) { chosen(Choose.Hide) }
            Asks.REMOVE -> Ask(said.removeQ, said.removeOtherNote, said.removeForAll, words.common.cancel, close, danger = true) {
                chosen(Choose.Remove)
            }
        }
    }
}

@Composable
private fun Emojis(reactions: List<String>, yours: String?, choose: (String) -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    // In a strip of its own, rounded (`.menu .emoji-row`).
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp).clip(RoundedCornerShape(24.dp)).background(look.colour(look.pair.bg))
        .padding(horizontal = 4.dp, vertical = 6.dp), horizontalArrangement = Arrangement.SpaceEvenly) {
        for (emoji in reactions) {
            val label = words.chat.reactWith(emoji)
            Box(
                Modifier.heightIn(min = 48.dp).widthIn(min = 48.dp).clip(CircleShape)
                    .background(if (emoji == yours) look.colour(look.pair.tint) else Color.Transparent)
                    .selectable(selected = emoji == yours, role = Role.Button) { choose(emoji) }.semantics { contentDescription = label },
                contentAlignment = Alignment.Center,
            ) { BasicText(emoji, style = style(look.pair.text, 26)) }
        }
    }
}

/** Who chose what on a message; your own row takes yours back (MSG-33). */
@Composable
fun Reactors(message: ThreadMessage, me: String, pictures: Pictures, avatarOf: (String) -> String?, remove: () -> Unit,
    close: () -> Unit) {
    val words = LocalWords.current
    Sheet(words.chat.react, close, menu = true) {
        for (reaction in message.reactions) {
            BasicText("${reaction.emoji} ${reaction.users.size}", Modifier.padding(8.dp).semantics { heading() },
                style = style(LocalLook.current.pair.text, 18))
            for ((id, name) in reaction.users) {
                Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    Avatar(name, avatarOf(id), pictures, 32.dp)
                    if (id == me) Choice("${words.common.you} · ${words.chat.tapToRemove}", remove)
                    else BasicText(name, Modifier.padding(horizontal = 8.dp), style = style(LocalLook.current.pair.text, 16))
                }
            }
        }
        Divider()
        Choice(words.common.close, close)
    }
}

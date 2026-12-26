package io.github.quaint666.gom.core.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.chats.ChatActions
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.chats.MuteFor
import io.github.quaint666.gom.shared.Colours
import io.github.quaint666.gom.shared.Tone
import java.time.ZoneId

/** What a menu's choice asks of the server; [hides] for the one that offers "Undo" after it. */
class Act(val hides: Boolean = false, val forgets: Boolean = false, val ask: (ChatActions) -> io.github.quaint666.gom.core.Failure?)

/** What the menu shows: its choices, or one of the questions it asks first. */
private enum class Shows { CHOICES, MUTE, CLEAR, LEAVE, BLOCK }

/**
 * The menu of one conversation, a sheet at the foot: only what the app can do with it, in groups (MSG-47, 59, GRP-16). [pins] are
 * the pinned chats in their order. A press outside it or Back closes it.
 */
@Composable
fun RowMenu(chat: Conversation, pins: List<String>, now: Long, zone: ZoneId, act: (Act) -> Unit, close: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    var shows by remember { mutableStateOf(Shows.CHOICES) }
    BackHandler { close() }
    Box(Modifier.fillMaxSize()) {
        // The shade: a press on it closes; TalkBack has the Close button.
        Box(Modifier.fillMaxSize().background(look.colour(Colours.scrim))
            .clickable(remember { MutableInteractionSource() }, indication = null, onClickLabel = words.common.close, onClick = close))
        Column(
            Modifier.align(Alignment.BottomCenter).fillMaxWidth().clip(RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp))
                .background(look.colour(look.pair.surface)).clickable(remember { MutableInteractionSource() }, indication = null) {}
                .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom + WindowInsetsSides.Horizontal)).verticalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 8.dp)
                .semantics { paneTitle = words.chat.optionsFor(chat.title ?: words.chat.announcements) },
        ) {
            when (shows) {
                Shows.CHOICES -> Choices(chat, pins, act, close) { shows = it }
                Shows.MUTE -> {
                    val said = listOf(MuteFor.HOUR to words.chat.muteFor1h, MuteFor.FOUR_HOURS to words.chat.muteFor4h,
                        MuteFor.TILL_8 to words.chat.muteTill8, MuteFor.ALWAYS to words.chat.muteAlways)
                    for ((length, label) in said) Choice(label) { act(Act { it.mute(chat.id, length.until(now, zone)) }) }
                    Choice(words.common.cancel, close)
                }
                Shows.CLEAR -> Question(words.chat.clearQ, null, words.chat.deleteForMe, words.common.cancel, close) {
                    act(Act(forgets = true) { it.clear(chat.id) })
                }
                Shows.BLOCK -> {
                    val name = chat.title.orEmpty()
                    Question(words.common.blockQ(name), words.common.blockNote(name, chat.peerGomId != null), words.common.block,
                        words.common.cancel, close) { act(Act { it.block(chat.peerId.orEmpty()) }) }
                }
                // A leader with others in the group hands over first: there is nothing to confirm.
                Shows.LEAVE -> if (chat.role == "leader" && chat.memberCount > 1) {
                    Hint(words.chat.leaderMustHandOver)
                    Choice(words.common.close, close)
                } else {
                    Question(words.chat.leaveQ, if (chat.role == "leader") words.chat.lastOneDeletes else words.group.leaveNote,
                        words.common.leaveGroup, words.chat.stay, close) { act(Act(forgets = true) { it.leave(chat.id) }) }
                }
            }
        }
    }
}

@Composable
private fun ColumnScope.Choices(chat: Conversation, pins: List<String>, act: (Act) -> Unit, close: () -> Unit, ask: (Shows) -> Unit) {
    val words = LocalWords.current
    val said = words.chat
    if (!chat.announcements) {
        if (chat.pinned) Choice(said.unpinChat) { act(Act { it.pin(chat.id, false) }) }
        else Choice(said.pinChat) { act(Act { it.pin(chat.id, true) }) }
    }
    val at = pins.indexOf(chat.id)
    fun moved(to: Int) = Act { actions -> actions.order(pins.filterNot { it == chat.id }.toMutableList().apply { add(to, chat.id) }) }
    if (at > 0) Choice(said.moveEarlier) { act(moved(at - 1)) }
    if (at >= 0 && at < pins.lastIndex) Choice(said.moveLater) { act(moved(at + 1)) }
    if (chat.unread > 0 || chat.markedUnread) Choice(said.markRead) { act(Act { it.markRead(chat.id, maxOf(chat.lastSeq, chat.lastReadSeq)) }) }
    else Choice(said.markUnread) { act(Act { it.markUnread(chat.id) }) }
    if (chat.muted) Choice(words.common.unmute) { act(Act { it.unmute(chat.id) }) }
    else Choice(words.common.mute) { ask(Shows.MUTE) }
    // The announcements are the same for everyone: not hidden, cleared or left.
    if (!chat.announcements) {
        Divider()
        Choice(if (chat.wordsHidden) said.showWords else said.hideWords) { act(Act { it.hideWords(chat.id, !chat.wordsHidden) }) }
        if (chat.hidden) Choice(said.unhide) { act(Act { it.hide(chat.id, false) }) }
        else Choice(said.hide) { act(Act(hides = true) { it.hide(chat.id, true) }) }
        Divider()
        if (chat.kind == "direct" && chat.peerId != null) Choice(words.common.block, danger = Colours.errText) { ask(Shows.BLOCK) }
        if (chat.group) Choice(words.common.leaveGroup, danger = Colours.errText) { ask(Shows.LEAVE) }
        Choice(said.clear, danger = Colours.errText) { ask(Shows.CLEAR) }
    }
    Divider()
    Choice(words.common.close, close)
}

@Composable
private fun Question(question: String, note: String?, yes: String, no: String, close: () -> Unit, confirmed: () -> Unit) {
    Column(Modifier.padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        BasicText(question, style = style(LocalLook.current.pair.text, 16, FontWeight.SemiBold))
        note?.let { Hint(it) }
        Button(yes, act = confirmed)
        Button(no, secondary = true, act = close)
    }
}

@Composable
private fun Divider() {
    val look = LocalLook.current
    Box(Modifier.fillMaxWidth().padding(vertical = 4.dp).heightIn(min = 1.dp).background(look.colour(look.pair.border)))
}

@Composable
private fun Choice(label: String, act: () -> Unit) = Choice(label, null, act)

@Composable
private fun Choice(label: String, danger: Tone?, act: () -> Unit) {
    Box(Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button, onClick = act)
        .padding(horizontal = 8.dp, vertical = 8.dp), contentAlignment = Alignment.CenterStart) {
        BasicText(label, style = style(danger ?: LocalLook.current.pair.text, 16))
    }
}

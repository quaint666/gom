package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import io.github.quaint666.gom.core.chats.ChatActions
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.chats.MuteFor
import io.github.quaint666.gom.shared.Colours
import java.time.ZoneId

/** What a menu's choice asks of the server; [hides] for the one that offers "Undo" after it. */
class Act(val hides: Boolean = false, val forgets: Boolean = false, val ask: (ChatActions) -> io.github.quaint666.gom.core.Failure?)

/** What the menu shows: its choices, or one of the questions it asks first. */
private enum class Shows { CHOICES, LOOK, MUTE, CLEAR, LEAVE, BLOCK }

/** The lengths a chat can be muted for, as the menu and the chat's information offer them (NOT-6). */
@Composable
internal fun muteLengths(): List<Pair<MuteFor, String>> {
    val words = LocalWords.current.chat
    return listOf(MuteFor.HOUR to words.muteFor1h, MuteFor.FOUR_HOURS to words.muteFor4h,
        MuteFor.TILL_8 to words.muteTill8, MuteFor.ALWAYS to words.muteAlways)
}

/**
 * The menu of one conversation, a sheet at the foot: only what the app can do with it, in groups (MSG-47, 59, GRP-16). [pins] are
 * the pinned chats in their order. A press outside it or Back closes it.
 */
@Composable
fun RowMenu(chat: Conversation, pins: List<String>, now: Long, zone: ZoneId, act: (Act) -> Unit, newGroup: (String) -> Unit, close: () -> Unit,
    /** Calls the friend of this chat; null where it cannot be called (CAL-39). */
    call: (() -> Unit)? = null) {
    val words = LocalWords.current
    var shows by remember { mutableStateOf(Shows.CHOICES) }
    if (shows == Shows.LOOK) {
        LookSheet(chat, null, false, close) { own, palette, pattern -> act(Act { it.look(chat.id, own, palette, pattern) }) }
        return
    }
    Sheet(words.chat.optionsFor(chat.title ?: words.chat.announcements), close, menu = true) {
        when (shows) {
            Shows.LOOK -> Unit
            Shows.CHOICES -> Choices(chat, pins, call, act, newGroup) { shows = it }
            Shows.MUTE -> {
                LookTitle(words.common.mute, close)
                for ((length, label) in muteLengths()) Choice(label) { act(Act { it.mute(chat.id, length.until(now, zone)) }) }
            }
            Shows.CLEAR -> Ask(words.chat.clearQ, null, words.chat.deleteForMe, words.common.cancel, close) {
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
                ButtonRow { Fit { Button(words.common.close, act = close) } }
            } else {
                Ask(words.chat.leaveQ, if (chat.role == "leader") words.chat.lastOneDeletes else words.group.leaveNote,
                    words.common.leaveGroup, words.chat.stay, close, danger = true) { act(Act(forgets = true) { it.leave(chat.id) }) }
            }
        }
    }
}

@Composable
private fun ColumnScope.Choices(chat: Conversation, pins: List<String>, call: (() -> Unit)?, act: (Act) -> Unit, newGroup: (String) -> Unit,
    ask: (Shows) -> Unit) {
    val words = LocalWords.current
    val said = words.chat
    // In the groups the page's menu has, a line between each (`listmenu.tsx`).
    val friend = chat.peerGomId.takeIf { chat.kind == "direct" && chat.peerId != null }
    call?.let { Choice(words.calls.callShort, ActionIcons.call, act = it) }
    if (friend != null) Choice(said.groupWith(chat.title), ICON_USERS) { newGroup(friend) }
    if (call != null || friend != null) Divider()
    if (!chat.announcements) {
        if (chat.pinned) Choice(said.unpinChat, ICON_PIN) { act(Act { it.pin(chat.id, false) }) }
        else Choice(said.pinChat, ICON_PIN) { act(Act { it.pin(chat.id, true) }) }
    }
    val at = pins.indexOf(chat.id)
    fun moved(to: Int) = Act { actions -> actions.order(pins.filterNot { it == chat.id }.toMutableList().apply { add(to, chat.id) }) }
    if (at > 0) Choice(said.moveEarlier, ICON_BACK) { act(moved(at - 1)) }
    if (at >= 0 && at < pins.lastIndex) Choice(said.moveLater, ICON_CHEVRON) { act(moved(at + 1)) }
    if (chat.unread > 0 || chat.markedUnread) Choice(said.markRead, ICON_CHECKS) { act(Act { it.markRead(chat.id, maxOf(chat.lastSeq, chat.lastReadSeq)) }) }
    else Choice(said.markUnread, ICON_UNREAD) { act(Act { it.markUnread(chat.id) }) }
    if (chat.muted) Choice(words.common.unmute, ICON_BELL) { act(Act { it.unmute(chat.id) }) }
    else Choice(words.common.mute, ICON_BELL_OFF) { ask(Shows.MUTE) }
    // The announcements are the same for everyone: not hidden, cleared or left.
    if (!chat.announcements) {
        Divider()
        Choice(words.chat.look, ICON_PALETTE) { ask(Shows.LOOK) }
        Choice(if (chat.wordsHidden) said.showWords else said.hideWords, if (chat.wordsHidden) ICON_UNLOCK else ICON_LOCK) { act(Act { it.hideWords(chat.id, !chat.wordsHidden) }) }
        if (chat.hidden) Choice(said.unhide, ICON_EYE) { act(Act { it.hide(chat.id, false) }) }
        else Choice(said.hide, ICON_EYE_OFF) { act(Act(hides = true) { it.hide(chat.id, true) }) }
        Divider()
        if (chat.kind == "direct" && chat.peerId != null) Choice(words.common.block, ICON_BLOCK, Colours.errText) { ask(Shows.BLOCK) }
        if (chat.group) Choice(words.common.leaveGroup, ICON_SIGN_OUT, Colours.errText) { ask(Shows.LEAVE) }
        Choice(said.clear, ICON_TRASH, Colours.errText) { ask(Shows.CLEAR) }
    }
}

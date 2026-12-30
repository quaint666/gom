package io.github.quaint666.gom.core.screens

import android.animation.ValueAnimator
import android.widget.ImageView
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.isSecondaryPressed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import io.github.quaint666.gom.core.Pictures
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.chats.Person
import io.github.quaint666.gom.core.chats.avatarTone
import io.github.quaint666.gom.core.chats.initials
import io.github.quaint666.gom.core.chats.listTime
import io.github.quaint666.gom.core.chats.missedBy
import io.github.quaint666.gom.core.chats.preview
import io.github.quaint666.gom.core.stickers.Art
import io.github.quaint666.gom.core.stickers.decodeSticker
import io.github.quaint666.gom.core.stickers.play
import io.github.quaint666.gom.shared.Colours
import io.github.quaint666.gom.shared.Tone
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.time.ZoneId

// The three shapes a conversation takes in the list: the notice board's slim bar, a pinned card and a row (`chat/chatlist.tsx`).

private const val PIN_1 = "M9 3h6l-1 6 3 3v2H7v-2l3-3z"
private const val PIN_2 = "M12 14v7"
private val BELL_OFF = arrayOf("M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z", "M10 21h4", "M4 4l16 16")
private val CALL_IN = arrayOf("M17 7L7 17", "M7 9v8h8")
private val CALL_OUT = arrayOf("M7 17L17 7", "M9 7h8v8")
private val MEGAPHONE = arrayOf("M4 10v4h3l7 4V6L7 10z", "M17.5 9a4 4 0 0 1 0 6")

/** What a row needs beside its conversation. */
class RowContext(val me: String, val now: Long, val zone: ZoneId, val pictures: Pictures, val open: (Conversation) -> Unit,
    val menu: (Conversation) -> Unit,
    /** What is typed and not sent in a chat, by its id (MSG-50). */
    val unsent: (String) -> String = { "" })

/** What is typed and not sent there: not said where the words are hidden. */
private fun draftOf(chat: Conversation, context: RowContext): String =
    if (chat.wordsHidden && !chat.announcements) "" else context.unsent(chat.id).trim()

/** The line under a chat's name: the words typed and not sent, in place of the last message (MSG-50). */
@Composable
private fun line(chat: Conversation, context: RowContext): AnnotatedString {
    val words = LocalWords.current
    val typed = draftOf(chat, context)
    val red = LocalLook.current.colour(Colours.errText)
    return buildAnnotatedString {
        if (typed.isEmpty()) append(preview(chat, context.me, words))
        else {
            withStyle(SpanStyle(color = red, fontWeight = FontWeight.SemiBold)) { append(words.chat.draft) }
            append(" $typed")
        }
    }
}

/** A conversation's name: the announcements have none of their own, each language names them (GRP-16). */
@Composable
fun titleOf(chat: Conversation): String = if (chat.announcements) LocalWords.current.chat.announcements else chat.title ?: "…"

/** A conversation's picture: a megaphone for the announcements, else its picture or initials. */
@Composable
fun Avatar(chat: Conversation, pictures: Pictures, size: Dp, onSurface: Boolean = false, shape: Shape = CircleShape) =
    Avatar(chat.title ?: chat.peerName ?: "?", chat.avatar, pictures, size, onSurface, chat.announcements, shape)

/** The picture, or the initials in the name's own colour. */
@Composable
fun Avatar(name: String, id: String?, pictures: Pictures, size: Dp, onSurface: Boolean = false,
    megaphone: Boolean = false, shape: Shape = CircleShape) {
    val look = LocalLook.current
    val (fill, ink) = if (megaphone || onSurface) look.pair.surface to look.pair.tintText else when (avatarTone(name)) {
        1 -> look.pair.tint to look.pair.tintText
        2 -> Colours.av2Bg to Colours.av2Ink
        3 -> Colours.av3Bg to Colours.av3Ink
        4 -> Colours.av4Bg to Colours.av4Ink
        5 -> Colours.av5Bg to Colours.av5Ink
        else -> Colours.av6Bg to Colours.av6Ink
    }
    // A moving one moves, unless the phone asks for less motion (MED-13).
    val moves = ValueAnimator.areAnimatorsEnabled()
    val picture by produceState(id?.let { pictures.heldFace(it, moves) }, id, moves) {
        if (id != null) value = withContext(Dispatchers.IO) { pictures.face(id, moves) } ?: value
    }
    // Decoration: the name beside it says who it is.
    Box(Modifier.size(size).clip(shape).background(look.colour(fill)).clearAndSetSemantics {}, contentAlignment = Alignment.Center) {
        val shown = picture
        when {
            megaphone -> Icon(look.colour(ink), *MEGAPHONE, size = size / 2)
            shown is Art.Still -> Image(shown.bitmap.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            shown is Art.Moving -> {
                val drawable = remember(shown) { decodeSticker(shown.bytes) }
                // A moving one is kept as sent, so it is cut to the circle here.
                AndroidView({ ImageView(it).apply { scaleType = ImageView.ScaleType.CENTER_CROP } }, Modifier.fillMaxSize(), update = { view ->
                    view.setImageDrawable(drawable)
                    play(drawable)
                })
            }
            else -> BasicText(initials(name), style = style(ink, if (size >= 64.dp) (size.value * 0.36f).toInt() else if (size > 40.dp) 16 else 15, FontWeight.SemiBold), maxLines = 1, softWrap = false)
        }
    }
}

/** How far a finger may move and still be holding (CON-5). */
private val HOLD_SLOP = 10.dp

/**
 * A tap opens the conversation; a finger held on it, or a right click, opens its menu (MSG-59). TalkBack offers both. A finger
 * that moves does neither (CON-5), and takes nothing from the list, which scrolls whichever way the swipe began.
 */
@Composable
private fun Modifier.presses(chat: Conversation, context: RowContext): Modifier {
    val label = LocalWords.current.chat.optionsFor(titleOf(chat))
    val menu by rememberUpdatedState { context.menu(chat) }
    val haptics = LocalHapticFeedback.current
    // Read by the tap and the hold below, and never drawn: a finger that moved, or the other button, is down.
    val strayed = remember(chat.id) { booleanArrayOf(false) }
    return pointerInput(chat.id) {
        val slop = HOLD_SLOP.toPx()
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            if (currentEvent.buttons.isSecondaryPressed) menu()
            strayed[0] = currentEvent.buttons.isSecondaryPressed
            do {
                val event = awaitPointerEvent(PointerEventPass.Initial)
                val moved = event.changes.firstOrNull { it.id == down.id }?.let { it.position - down.position }
                if (moved != null && moved.getDistance() > slop) strayed[0] = true
            } while (event.changes.any { it.pressed })
            // Once the tap has been told of the lift: TalkBack's own press comes with no finger.
            awaitPointerEvent(PointerEventPass.Final)
            strayed[0] = false
        }
    }.combinedClickable(
        role = Role.Button, onLongClickLabel = label, hapticFeedbackEnabled = false,
        onLongClick = {
            if (!strayed[0]) {
                haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                menu()
            }
        },
    ) { if (!strayed[0]) context.open(chat) }
}

/** A friend the search found who has no conversation with you yet: a tap makes it and opens it. */
@Composable
fun FriendRow(friend: Person, pictures: Pictures, start: () -> Unit) {
    val look = LocalLook.current
    Row(
        Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = start).heightIn(min = 72.dp).padding(horizontal = 14.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Avatar(friend.name, friend.avatar, pictures, 48.dp)
        Column(Modifier.weight(1f)) {
            BasicText(friend.name, style = style(look.pair.text, 16, FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis)
            BasicText("@${friend.gomId}", style = style(look.pair.muted, 14), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** The count of unread messages, or the dot of a chat marked unread; grey when muted. */
@Composable
private fun Unread(chat: Conversation, muted: Boolean) {
    val look = LocalLook.current
    val words = LocalWords.current.chat
    val fill = look.colour(if (muted) look.pair.muted else look.pair.badge)
    val count = chat.unread + chat.threadUnread
    if (count > 0) {
        Badge(if (count > 99) "99+" else count.toString(), words.unreadCount(count), fill, Colours.onBtn)
    } else if (chat.markedUnread) {
        Box(Modifier.size(12.dp).clip(CircleShape).background(fill).semantics { contentDescription = words.markUnread })
    }
}

@Composable
private fun Badge(text: String, said: String, fill: androidx.compose.ui.graphics.Color, ink: Tone) {
    Box(
        Modifier.heightIn(min = 22.dp).widthIn(min = 22.dp).clip(RoundedCornerShape(16.dp)).background(fill)
            .clearAndSetSemantics { contentDescription = said }.padding(horizontal = 7.dp),
        contentAlignment = Alignment.Center,
    ) { BasicText(text, style = style(ink, 13, FontWeight.SemiBold, TextAlign.Center)) }
}

/** An icon that says something: TalkBack reads [said]. */
@Composable
private fun Mark(said: String, size: Dp, vararg strokes: String) {
    val look = LocalLook.current
    Box(Modifier.semantics { contentDescription = said }) { Icon(look.colour(look.pair.muted), *strokes, size = size) }
}

@Composable
fun BoardRow(chat: Conversation, context: RowContext) {
    val look = LocalLook.current
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp).clip(RoundedCornerShape(16.dp)).background(look.colour(look.pair.card))
            .presses(chat, context).heightIn(min = 56.dp).padding(horizontal = 14.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Avatar(chat, context.pictures, 36.dp)
        BasicText(titleOf(chat), Modifier.weight(1f), style = style(look.pair.text, 16, FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis)
        Unread(chat, chat.isMuted(context.now))
    }
}

/** A pinned conversation, in its own pair's card colour. */
@Composable
fun PinnedCard(chat: Conversation, context: RowContext, modifier: Modifier) {
    val words = LocalWords.current
    val look = chat.palette?.let { lookFor(it) } ?: LocalLook.current
    val unread = chat.unread > 0 || chat.markedUnread
    val weight = if (unread) FontWeight.SemiBold else FontWeight.Normal
    Box(
        modifier.clip(RoundedCornerShape(16.dp)).background(look.colour(look.pair.card))
            .presses(chat, context).heightIn(min = 112.dp),
    ) {
        Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            // A pinned group's picture is square, its corners rounded (`.hcard-face.sq`).
            Avatar(chat, context.pictures, 40.dp, onSurface = true, shape = if (chat.group) RoundedCornerShape(8.dp) else CircleShape)
            BasicText(titleOf(chat), style = style(look.pair.text, 16, FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis)
            BasicText(line(chat, context), style = style(if (unread) look.pair.text else look.pair.muted, 14, weight),
                maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        Row(Modifier.align(Alignment.TopEnd).padding(10.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            if (chat.isMuted(context.now)) Mark(words.chat.mutedMark, 16.dp, *BELL_OFF)
            if (chat.mentioned) Badge("@", words.chat.mentionedYou, look.colour(Colours.gold), Colours.viewerBar)
            Unread(chat, chat.isMuted(context.now))
        }
    }
}

@Composable
fun ChatRow(chat: Conversation, context: RowContext) {
    val words = LocalWords.current
    val look = LocalLook.current
    val muted = chat.isMuted(context.now)
    val unread = chat.unread > 0 || chat.markedUnread
    val weight = if (unread) FontWeight.SemiBold else FontWeight.Normal
    val typed = draftOf(chat, context)
    val call = chat.lastMessage?.takeUnless { it.deleted }?.call?.takeUnless { chat.wordsHidden || typed.isNotEmpty() }
    Row(
        Modifier.fillMaxWidth().presses(chat, context).heightIn(min = 72.dp).padding(horizontal = 14.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Avatar(chat, context.pictures, 48.dp)
        Column(Modifier.weight(1f).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                if (chat.pinned) Mark(words.chat.pinnedMark, 14.dp, PIN_1, PIN_2)
                Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    BasicText(titleOf(chat), Modifier.weight(1f, fill = false), style = style(look.pair.text, 16, FontWeight.SemiBold),
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                    // `.look-dot`: this chat has a colour of its own.
                    chat.palette?.let { own -> Box(Modifier.size(8.dp).clip(CircleShape).background(lookFor(own).let { it.colour(it.pair.btn) })) }
                }
                chat.lastMessage?.createdAt?.let {
                    BasicText(listTime(it, context.now, context.zone, words), style = style(if (unread) look.pair.link else look.pair.muted, 13, weight))
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                if (call != null) {
                    Icon(look.colour(if (missedBy(context.me, call)) Colours.errText else look.pair.muted),
                        *(if (call.callerId == context.me) CALL_OUT else CALL_IN), size = 16.dp)
                }
                val tone = if (call != null && missedBy(context.me, call)) Colours.errText else if (unread) look.pair.text else look.pair.muted
                BasicText(line(chat, context), Modifier.weight(1f), style = style(tone, 14, weight), maxLines = 1,
                    overflow = TextOverflow.Ellipsis)
                if (muted) Mark(words.chat.mutedMark, 16.dp, *BELL_OFF)
                if (chat.mentioned) Badge("@", words.chat.mentionedYou, look.colour(Colours.gold), Colours.viewerBar)
                Unread(chat, muted)
            }
        }
    }
}

package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Pictures
import io.github.quaint666.gom.core.thread.Quote
import io.github.quaint666.gom.core.thread.SendState
import io.github.quaint666.gom.core.thread.ThreadMessage
import io.github.quaint666.gom.core.thread.ThreadRow
import io.github.quaint666.gom.core.thread.clock
import io.github.quaint666.gom.core.thread.noticeText
import io.github.quaint666.gom.shared.Colours
import io.github.quaint666.gom.shared.Tone
import io.github.quaint666.gom.shared.Words
import java.time.ZoneId

// The rows of a thread as they are drawn (`chat/messages.tsx`, `Styles/30-thread.css`).

/** How far a message of yours has got (MSG-36). */
enum class Tick { SENT, DELIVERED }

/** What the rows need beside their own message. */
class RowsContext(val me: String, val group: Boolean, val zone: ZoneId, val pictures: Pictures, val avatarOf: (String) -> String?,
    val tick: (ThreadMessage) -> Tick?, val retry: (String) -> Unit, val discard: (String) -> Unit, val why: (String) -> String)

private val CHECK = arrayOf("M5 12.5l4.5 4.5L19 7.5")
private val CHECKS = arrayOf("M2 12.5l4.5 4.5L16 7.5", "M12.5 16.5l.5.5 9.5-9.5")
private val CLOCK = arrayOf("M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 7v5l3 2")

/** What a message carried that this app does not show yet, in words. */
private fun carried(message: ThreadMessage, words: Words): List<String> = buildList {
    if (message.sticker != null) add(words.common.sticker)
    for (attached in message.attachments) {
        add(when (attached.kind) {
            "image" -> words.common.picture
            "video" -> words.common.video
            else -> listOfNotNull(words.common.file, attached.name).joinToString(": ")
        })
    }
}

/** What a quote says of the message it answers: its words, or with none, what it carried. */
fun quoted(snippet: String?, sticker: Boolean, attachment: String?, words: Words): String = when {
    !snippet.isNullOrEmpty() -> snippet
    sticker -> words.common.sticker
    attachment == "image" -> words.common.picture
    attachment == "video" -> words.common.video
    attachment == "file" -> words.common.file
    else -> ""
}

/** The line of a message taken back or removed (MSG-10, MSG-61). */
private fun goneLine(row: ThreadRow.Said, group: Boolean, words: Words): String = when {
    row.message.removed -> words.chat.removedLine
    row.mine -> words.chat.recalledByYou
    group -> words.chat.recalledBy(row.message.senderName)
    else -> words.chat.recalled
}

/** One message as TalkBack reads it: who, what and when, as one item (UX-20). */
private fun spoken(row: ThreadRow.Said, context: RowsContext, words: Words, tick: Tick?): String {
    val message = row.message
    val what = when {
        message.deleted -> listOf(goneLine(row, context.group, words))
        message.sealed -> listOf(words.chat.cannotOpen)
        else -> listOfNotNull(message.reply?.let { quoted(it.snippet, it.sticker, it.attachment, words).ifEmpty { null } }) +
            carried(message, words) + message.body + message.reactions.map { "${it.emoji} ${it.users.size}" }
    }
    val state = when (tick) {
        Tick.SENT -> words.chat.sent
        Tick.DELIVERED -> words.chat.delivered
        null -> null
    }
    val who = if (row.mine) words.common.you else message.senderName
    return (listOf(who) + what + listOfNotNull(clock(message.createdAt, context.zone), state)).filter { it.isNotEmpty() }.joinToString(". ")
}

@Composable
fun ThreadRowView(row: ThreadRow, context: RowsContext) {
    val words = LocalWords.current
    when (row) {
        is ThreadRow.Day -> Pill(row.label, LocalLook.current.pair.surface, LocalLook.current.pair.muted)
        is ThreadRow.New -> Pill(words.chat.newMessages(row.count), LocalLook.current.pair.tint, LocalLook.current.pair.tintText)
        is ThreadRow.Notice -> Pill(noticeText(row.message, context.me, context.zone, words), LocalLook.current.pair.bg,
            LocalLook.current.pair.muted)
        is ThreadRow.Said -> Said(row, context)
    }
}

@Composable
private fun Pill(text: String, fill: Tone, ink: Tone) {
    if (text.isEmpty()) return
    val look = LocalLook.current
    Box(Modifier.fillMaxWidth().padding(vertical = 6.dp), contentAlignment = Alignment.Center) {
        BasicText(text, Modifier.clip(RoundedCornerShape(16.dp)).background(look.colour(fill)).padding(horizontal = 12.dp, vertical = 3.dp),
            style = style(ink, 13, FontWeight.SemiBold, TextAlign.Center))
    }
}

/** 16 around, but 6 on the sender's side inside a run. */
private fun bubbleShape(row: ThreadRow.Said): RoundedCornerShape {
    val top = if (row.first) 16.dp else 6.dp
    val bottom = if (row.last) 16.dp else 6.dp
    return if (row.mine) RoundedCornerShape(16.dp, top, bottom, 16.dp) else RoundedCornerShape(top, 16.dp, 16.dp, bottom)
}

@Composable
private fun Said(row: ThreadRow.Said, context: RowsContext) {
    val words = LocalWords.current
    val message = row.message
    val others = context.group && !row.mine
    val tick = context.tick(message)
    val spoken = spoken(row, context, words, tick)
    BoxWithConstraints(
        Modifier.fillMaxWidth().padding(top = if (row.first) 8.dp else 0.dp).semantics(mergeDescendants = true) { contentDescription = spoken },
    ) {
        val most = minOf(maxWidth * 0.78f, 560.dp)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, if (row.mine) Alignment.End else Alignment.Start),
            verticalAlignment = Alignment.Bottom) {
            if (others) {
                if (row.last) Avatar(message.senderName, context.avatarOf(message.senderId), context.pictures, 32.dp) else Spacer(Modifier.width(32.dp))
            }
            Column(Modifier.widthIn(max = most), horizontalAlignment = if (row.mine) Alignment.End else Alignment.Start) {
                Bubble(row, context, tick)
                if (message.reactions.isNotEmpty()) Reactions(message)
                Waiting(message, context)
            }
        }
    }
}

@Composable
private fun Bubble(row: ThreadRow.Said, context: RowsContext, tick: Tick?) {
    val words = LocalWords.current
    val look = LocalLook.current
    val message = row.message
    val shape = bubbleShape(row)
    val plain = message.deleted
    val ink = if (plain) look.pair.muted else if (row.mine) Colours.onBtn else look.pair.text
    val faint = if (plain || !row.mine) look.pair.muted else Colours.glass
    val fill = look.colour(if (row.mine) look.pair.out else look.pair.surface)
    val edge = look.colour(if (plain || !row.mine) look.pair.border else look.pair.out)
    Column(
        Modifier.clip(shape).background(if (plain) look.colour(look.pair.bg) else fill).border(1.dp, edge, shape)
            .padding(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 6.dp).width(IntrinsicSize.Max),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (context.group && !row.mine && row.first) {
            BasicText(message.senderName, style = style(look.pair.tintText, 13, FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        when {
            message.deleted -> BasicText(goneLine(row, context.group, words), style = style(ink, 15).copy(fontStyle = FontStyle.Italic))
            message.sealed -> BasicText(words.chat.cannotOpen, style = style(ink, 15).copy(fontStyle = FontStyle.Italic))
            else -> {
                message.reply?.let { QuoteBox(it, row.mine, context.me) }
                for (line in carried(message, words)) BasicText(line, style = style(ink, 15, FontWeight.SemiBold))
                if (message.body.isNotEmpty()) BasicText(message.body, style = style(ink, 15))
            }
        }
        val edited = message.editedAt != null && !message.deleted
        // The time shows on the last message of a run and on an edited one; the others say it to TalkBack only.
        if (row.last || edited || message.state != null) {
            Row(Modifier.align(Alignment.End).clearAndSetSemantics {}, verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                if (edited) BasicText(words.chat.edited, style = style(faint, 12))
                if (message.state == null) BasicText(clock(message.createdAt, context.zone), style = style(faint, 12))
                else Icon(look.colour(faint), *CLOCK, size = 14.dp)
                if (tick != null) Icon(look.colour(faint), *(if (tick == Tick.SENT) CHECK else CHECKS), size = 14.dp)
            }
        }
    }
}

@Composable
private fun QuoteBox(quote: Quote, mine: Boolean, me: String) {
    val words = LocalWords.current
    val look = LocalLook.current
    val ink = if (mine) Colours.onBtn else look.pair.text
    val faint = if (mine) Colours.glass else look.pair.muted
    val fill = look.colour(if (mine) Colours.shadeSoft else look.pair.tint)
    Column(Modifier.clip(RoundedCornerShape(8.dp)).background(fill).fillMaxWidth().padding(horizontal = 10.dp, vertical = 4.dp)) {
        // With no sender or words the quoted message is not there for this person (MSG-12).
        if (quote.senderId == null || quote.snippet == null) {
            BasicText(words.chat.quoteGone, style = style(faint, 13).copy(fontStyle = FontStyle.Italic))
        } else {
            BasicText(if (quote.senderId == me) words.common.you else quote.senderName.orEmpty(), style = style(ink, 13, FontWeight.SemiBold),
                maxLines = 1, overflow = TextOverflow.Ellipsis)
            BasicText(quoted(quote.snippet, quote.sticker, quote.attachment, words), style = style(faint, 13), maxLines = 2,
                overflow = TextOverflow.Ellipsis)
        }
    }
}

/** How many chose each emoji, under the bubble's corner (MSG-32). */
@Composable
private fun Reactions(message: ThreadMessage) {
    val look = LocalLook.current
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        for (reaction in message.reactions) {
            val shape = RoundedCornerShape(16.dp)
            BasicText("${reaction.emoji} ${reaction.users.size}",
                Modifier.clip(shape).background(look.colour(look.pair.surface)).border(1.dp, look.colour(look.pair.border), shape)
                    .padding(horizontal = 8.dp, vertical = 2.dp),
                style = style(look.pair.text, 13))
        }
    }
}

/** Under a message that has not gone: that it waits, or why it failed, with the two ways on (MSG-7, 8). */
@Composable
private fun Waiting(message: ThreadMessage, context: RowsContext) {
    val words = LocalWords.current
    val look = LocalLook.current
    when (message.state) {
        SendState.QUEUED -> BasicText(if (message.error == null || message.error == "network") words.chat.willSendOnline else words.chat.willRetry,
            style = style(look.pair.muted, 13))
        SendState.FAILED -> Column(horizontalAlignment = Alignment.End) {
            ErrorBox(message.error?.let(context.why) ?: words.chat.notSent)
            Row {
                LinkWords(words.chat.resend) { context.retry(message.clientId) }
                LinkWords(words.chat.discard) { context.discard(message.clientId) }
            }
        }
        else -> {}
    }
}

package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import kotlin.math.roundToInt
import kotlin.math.abs
import io.github.quaint666.gom.core.thread.links
import io.github.quaint666.gom.core.thread.MENTION_ALL
import io.github.quaint666.gom.core.thread.namedIn
import io.github.quaint666.gom.core.thread.onlyEmoji
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.platform.ViewConfiguration
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.runtime.setValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.remember
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.clickable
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
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.layout.layout
import io.github.quaint666.gom.core.AttachmentPictures
import io.github.quaint666.gom.core.Pictures
import io.github.quaint666.gom.core.stickers.StickerArt
import io.github.quaint666.gom.core.stickers.stickerName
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
class RowsContext(val me: String, val group: Boolean, val zone: ZoneId, val pictures: Pictures, val attached: AttachmentPictures,
    val avatarOf: (String) -> String?,
    val tick: (ThreadMessage) -> Tick?, val retry: (String) -> Unit, val discard: (String) -> Unit, val why: (String) -> String,
    val asks: MessageAsks, val files: Files, val stickers: StickerArt, val pack: (String) -> Unit,
    /** Calls them back, as a video call if that was one; null where they cannot be called (CAL-39). */
    val callBack: ((video: Boolean) -> Unit)? = null,
    /** A member's name now, for where a message mentions them; null for one who is not one. */
    val nameOf: (String) -> String? = { null },
    /** The line under your newest message once it is read (MSG-37). */
    val seen: SeenMark? = null)

/** What a message on screen can ask of the conversation; [answerable] where messages can be answered here. */
class MessageAsks(val answerable: Boolean, val menu: (ThreadMessage) -> Unit, val reply: (ThreadMessage) -> Unit,
    val heart: (ThreadMessage) -> Unit, val quote: (String) -> Unit, val reactors: (ThreadMessage) -> Unit, val view: (String) -> Unit,
    /** Someone's card, by their id (CON-10). */
    val person: (String) -> Unit = {})

/** How long a finger is held for a message's menu (MSG-56), and how far a drag goes before it answers (MSG-31). */
private const val HOLD_MS = 450L
private val SWIPE = 60.dp
private val REPLY_ARROW = arrayOf("M10 8L5 12l5 4", "M5 12h9a5 5 0 0 1 5 5v2")

/**
 * A finger held opens the message's menu, a double tap adds a heart, and a drag towards the middle of the screen answers it
 * (MSG-31, 56). A link, a quote and a button take their own taps.
 */
@Composable
private fun Modifier.gestures(message: ThreadMessage, mine: Boolean, asks: MessageAsks): Modifier {
    val now by rememberUpdatedState(message)
    val does by rememberUpdatedState(asks)
    var dragged by remember { mutableFloatStateOf(0f) }
    val far = with(LocalDensity.current) { SWIPE.toPx() }
    // The bubble moves inside what is listened to: moving that too would take the finger's travel away from it.
    return pointerInput(message.key) {
            detectTapGestures(onDoubleTap = { does.heart(now) }, onLongPress = { does.menu(now) })
        }
        .pointerInput(message.key) {
            if (!does.answerable) return@pointerInput
            detectHorizontalDragGestures(
                onDragEnd = {
                    if (abs(dragged) >= far) does.reply(now)
                    dragged = 0f
                },
                onDragCancel = { dragged = 0f },
            ) { change, amount ->
                // Your own goes left, someone else's right, and no further than a little past where it counts.
                dragged = if (mine) (dragged + amount).coerceIn(-far * 1.3f, 0f) else (dragged + amount).coerceIn(0f, far * 1.3f)
                change.consume()
            }
        }
        .offset { IntOffset(dragged.roundToInt(), 0) }
}

internal val CHECK = arrayOf("M5 12.5l4.5 4.5L19 7.5")
internal val CHECKS = arrayOf("M2 12.5l4.5 4.5L16 7.5", "M12.5 16.5l.5.5 9.5-9.5")
internal val CLOCK = arrayOf("M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 7v5l3 2")

/** What a message carried that this app does not show yet, in words. */
internal fun carried(message: ThreadMessage, words: Words): List<String> = buildList {
    message.sticker?.let { add(words.common.stickerNamed(stickerName(it))) }
    for (attached in message.attachments) {
        add(if (attached.shut) words.chat.cannotOpen else when (attached.kind) {
            "image" -> if (attached.removed) words.chat.pictureGone else words.common.picture
            "video" -> if (attached.removed) words.chat.videoGone else words.common.video
            else -> if (attached.removed) words.chat.fileGone else listOfNotNull(words.common.file, attached.name).joinToString(": ")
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
            carried(message, words) + message.body + listOfNotNull(words.chat.unchecked.takeIf { message.unchecked }) +
            message.reactions.map { "${it.emoji} ${it.users.size}" }
    }
    val state = when (tick) {
        Tick.SENT -> words.chat.sent
        Tick.DELIVERED -> words.chat.delivered
        null -> null
    }
    val who = if (row.mine) words.common.you else message.senderName
    val seen = context.seen?.takeIf { it.message == message.id }?.text
    return (listOf(who) + what + listOfNotNull(clock(message.createdAt, context.zone), state, seen)).filter { it.isNotEmpty() }.joinToString(". ")
}

@Composable
fun ThreadRowView(row: ThreadRow, context: RowsContext) {
    val words = LocalWords.current
    when (row) {
        is ThreadRow.Day -> Pill(row.label, LocalLook.current.pair.surface, LocalLook.current.pair.muted)
        is ThreadRow.New -> Pill(words.chat.newMessages(row.count), LocalLook.current.pair.tint, LocalLook.current.pair.tintText)
        is ThreadRow.Line -> Pill(row.text, LocalLook.current.pair.bg, LocalLook.current.pair.muted)
        is ThreadRow.Notice -> {
            val call = row.message.notice?.call
            if (call != null) CallCard(row.message, call, context)
            else Pill(noticeText(row.message, context.me, context.zone, words), LocalLook.current.pair.bg, LocalLook.current.pair.muted)
        }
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
    // Only a message that has arrived and is still there has a menu.
    val live = message.state == null && !message.deleted
    val options = words.chat.messageOptions
    val device = LocalViewConfiguration.current
    val held = remember(device) { object : ViewConfiguration by device { override val longPressTimeoutMillis = HOLD_MS } }
    BoxWithConstraints(
        Modifier.fillMaxWidth().padding(top = if (row.first) 8.dp else 0.dp).semantics(mergeDescendants = true) {
            contentDescription = spoken
            if (live) onLongClick(options) { context.asks.menu(message); true }
        },
    ) {
        val most = minOf(maxWidth * 0.78f, 560.dp)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, if (row.mine) Alignment.End else Alignment.Start),
            verticalAlignment = Alignment.Bottom) {
            if (others) {
                if (row.last) Box(Modifier.clickable(role = Role.Button) { context.asks.person(message.senderId) }
                    .semantics { contentDescription = message.senderName }) {
                    Avatar(message.senderName, context.avatarOf(message.senderId), context.pictures, 32.dp)
                } else Spacer(Modifier.width(32.dp))
            }
            Column(Modifier.widthIn(max = most), horizontalAlignment = if (row.mine) Alignment.End else Alignment.Start) {
                CompositionLocalProvider(LocalViewConfiguration provides held) {
                    Box(if (live) Modifier.gestures(message, row.mine, context.asks) else Modifier) {
                        val sticker = message.sticker?.takeUnless { message.deleted || message.sealed }
                        if (sticker != null) StickerMessage(row, sticker, context, tick) else Bubble(row, context, tick)
                    }
                }
                if (message.reactions.isNotEmpty()) {
                    // The left corner of your own, the right of another's: on the corner of a bubble, else below the time (MSG-32).
                    Box(Modifier.align(if (row.mine) Alignment.Start else Alignment.End).padding(horizontal = 10.dp)
                        .then(if (bare(message)) Modifier else Modifier.raised(OVERLAP))) { Reactions(message, context) }
                }
                Waiting(message, context)
                context.seen?.takeIf { it.message == message.id }?.let { SeenLine(it, context.pictures) }
            }
        }
    }
}

/** How far a reaction stands up over its bubble's corner, and the room a bubble leaves under its time for that. */
private val OVERLAP = 8.dp
private val UNDER_REACTION = 14.dp

/** A sticker or pictures alone: nothing may stand over the time under them (MSG-32). */
private fun bare(message: ThreadMessage): Boolean = !message.deleted && !message.sealed &&
    (large(message) || message.sticker != null ||
        (message.body.isEmpty() && message.attachments.isNotEmpty() && message.attachments.all { it.drawn() }))

/** One to three emoji and nothing else, drawn large (MED-12). */
private fun large(message: ThreadMessage): Boolean =
    !message.deleted && !message.sealed && message.reply == null && message.attachments.isEmpty() && onlyEmoji(message.body)

/** Drawn [by] higher than its place, taking that much less room. */
private fun Modifier.raised(by: Dp): Modifier = layout { measurable, constraints ->
    val placed = measurable.measure(constraints)
    val up = by.roundToPx()
    layout(placed.width, (placed.height - up).coerceAtLeast(0)) { placed.place(0, -up) }
}

@Composable
private fun Bubble(row: ThreadRow.Said, context: RowsContext, tick: Tick?) {
    val words = LocalWords.current
    val look = LocalLook.current
    val message = row.message
    val shape = bubbleShape(row)
    val plain = message.deleted
    // One to three emoji and nothing else: large, with no bubble, the time on the wall under them (MED-12).
    val large = large(message)
    val ink = if (plain) look.pair.muted else if (row.mine && !large) Colours.onBtn else look.pair.text
    val faint = if (plain || !row.mine || large) look.pair.muted else Colours.glass
    val fill = look.colour(if (row.mine) look.pair.out else look.pair.surface)
    // A message that names you is ringed (MSG-23).
    val mentioned = !row.mine && !plain && (message.mentionsAll || context.me in message.mentions)
    val edge = look.colour(if (mentioned) look.pair.btn else if (plain || !row.mine) look.pair.border else look.pair.out)
    Column(
        (if (large) Modifier else Modifier.clip(shape).background(if (plain) look.colour(look.pair.bg) else fill)
            .border(if (mentioned) 2.dp else 1.dp, edge, shape).padding(start = 12.dp, end = 12.dp, top = 8.dp,
                bottom = if (message.reactions.isNotEmpty() && !bare(message)) UNDER_REACTION else 6.dp))
            .width(IntrinsicSize.Max),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (context.group && !row.mine && row.first) {
            BasicText(message.senderName, Modifier.clickable(role = Role.Button) { context.asks.person(message.senderId) },
                style = style(look.pair.tintText, 13, FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        when {
            message.deleted -> BasicText(goneLine(row, context.group, words), style = style(ink, 15).copy(fontStyle = FontStyle.Italic))
            message.sealed -> BasicText(words.chat.cannotOpen, style = style(ink, 15).copy(fontStyle = FontStyle.Italic))
            else -> {
                message.reply?.let { QuoteBox(it, row.mine, context.me, context.asks.quote) }
                val drawn = message.attachments.filter { it.drawn() }
                if (drawn.isNotEmpty()) {
                    PictureGrid(drawn, context.attached, context.asks.view) { if (message.state == null) context.asks.menu(message) }
                }
                val cards = message.attachments.filter { it.carded() }
                if (cards.isNotEmpty()) FileCards(cards, context.files, sent = message.state == null, ink)
                for (line in carried(message.copy(attachments = message.attachments - drawn.toSet() - cards.toSet()), words)) {
                    BasicText(line, style = style(ink, 15, FontWeight.SemiBold))
                }
                if (message.body.isNotEmpty()) {
                    BasicText(linked(message, row.mine, context), style = style(ink, if (large) 44 else 15))
                }
                // Only the server vouches for whoever sent it (E2E-63).
                if (message.unchecked) BasicText(words.chat.unchecked, style = style(faint, 13).copy(fontStyle = FontStyle.Italic))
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
internal fun QuoteBox(quote: Quote, mine: Boolean, me: String, go: (String) -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val ink = if (mine) Colours.onBtn else look.pair.text
    val faint = if (mine) Colours.glass else look.pair.muted
    val fill = look.colour(if (mine) Colours.shadeSoft else look.pair.tint)
    val there = quote.senderId != null && quote.snippet != null
    val goes = if (there) Modifier.clickable(onClickLabel = words.chat.goToMessage, role = Role.Button) { go(quote.id) } else Modifier
    Column(Modifier.clip(RoundedCornerShape(8.dp)).background(fill).fillMaxWidth().then(goes).padding(horizontal = 10.dp, vertical = 4.dp)) {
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

/**
 * A message's words with their addresses made links, which open outside the app (MSG-19), and whom it mentions marked: you and
 * everyone lit, another member a name that opens their card (MSG-23).
 */
@Composable
private fun linked(message: ThreadMessage, mine: Boolean, context: RowsContext): AnnotatedString {
    val look = LocalLook.current
    val lit = SpanStyle(fontWeight = FontWeight.SemiBold, background = look.colour(if (mine) Colours.shadeSoft else look.pair.tint),
        color = look.colour(if (mine) Colours.onBtn else look.pair.tintText))
    val other = SpanStyle(fontWeight = FontWeight.SemiBold, color = look.colour(if (mine) Colours.onBtn else look.pair.link))
    val names = buildMap<String, String?> {
        if (message.mentionsAll) put(MENTION_ALL, null)
        for (id in message.mentions) context.nameOf(id)?.let { put("@$it", id) }
    }
    return buildAnnotatedString {
        append(message.body)
        for (link in links(message.body)) {
            addLink(LinkAnnotation.Url(link.url, TextLinkStyles(SpanStyle(textDecoration = TextDecoration.Underline))), link.start, link.end)
        }
        for (named in namedIn(message.body, names)) {
            val id = named.id
            if (id == null || id == context.me) addStyle(lit, named.start, named.end)
            else addLink(LinkAnnotation.Clickable(id, TextLinkStyles(other)) { context.asks.person(id) }, named.start, named.end)
        }
    }
}

/** How many chose each emoji, under the bubble's corner, yours marked (MSG-32); a tap names them (MSG-33). */
@Composable
private fun Reactions(message: ThreadMessage, context: RowsContext) {
    val words = LocalWords.current
    val look = LocalLook.current
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        for (reaction in message.reactions) {
            val shape = RoundedCornerShape(16.dp)
            val mine = reaction.users.any { it.first == context.me }
            val names = reaction.users.joinToString(", ") { if (it.first == context.me) words.common.you else it.second }
            Box(
                Modifier.heightIn(min = 32.dp).widthIn(min = 44.dp).clip(shape)
                    .background(look.colour(if (mine) look.pair.tint else look.pair.surface)).border(1.dp, look.colour(look.pair.border), shape)
                    .clickable(role = Role.Button) { context.asks.reactors(message) }
                    .semantics { contentDescription = "${reaction.emoji}: $names" }.padding(horizontal = 8.dp),
                contentAlignment = Alignment.Center,
            ) { BasicText("${reaction.emoji} ${reaction.users.size}", style = style(look.pair.text, 13)) }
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

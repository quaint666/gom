package io.github.quaint666.gom.core.screens

import android.widget.ImageView
import androidx.compose.foundation.Image
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import io.github.quaint666.gom.core.stickers.Art
import io.github.quaint666.gom.core.stickers.StickerArt
import io.github.quaint666.gom.core.stickers.decodeSticker
import io.github.quaint666.gom.core.stickers.isCustomSticker
import io.github.quaint666.gom.core.stickers.play
import io.github.quaint666.gom.core.thread.ThreadRow
import io.github.quaint666.gom.core.thread.clock
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** How large a sticker is in a message (`30-thread.css`). */
private val IN_MESSAGE = 120.dp

/** A sticker's picture once it is here; null until then. */
@Composable
internal fun stickerArt(stickers: StickerArt, code: String, size: Dp): Art? {
    val px = with(LocalDensity.current) { size.roundToPx() }
    val art by produceState(stickers.held(code, px), code, px) {
        value = stickers.held(code, px) ?: withContext(Dispatchers.IO) { stickers.load(code, px) }
        withContext(Dispatchers.IO) { stickers.check(code) }?.let { value = it }
    }
    return art
}

/** [art] in a square of [size], which it has before it is here, so that nothing moves when it comes. */
@Composable
internal fun StickerPicture(art: Art?, size: Dp, modifier: Modifier = Modifier) {
    Box(modifier.size(size)) {
        when (art) {
            is Art.Still -> Image(art.bitmap.asImageBitmap(), null, Modifier.fillMaxSize())
            is Art.Moving -> {
                val drawable = remember(art) { decodeSticker(art.bytes) }
                AndroidView({ ImageView(it) }, Modifier.fillMaxSize().clearAndSetSemantics {}, update = { view ->
                    view.setImageDrawable(drawable)
                    play(drawable)
                })
            }
            else -> {}
        }
    }
}

/**
 * A sticker as a message: the picture alone, with no bubble, and the time under it (`chat/messages.tsx`). One of someone's own
 * making opens its pack at a tap (MED-16); where that pack was removed, it says so.
 */
@Composable
internal fun StickerMessage(row: ThreadRow.Said, code: String, context: RowsContext, tick: Tick?) {
    val words = LocalWords.current
    val look = LocalLook.current
    val message = row.message
    val art = stickerArt(context.stickers, code, IN_MESSAGE)
    val side = if (row.mine) Alignment.End else Alignment.Start
    Column(Modifier.width(IntrinsicSize.Max), horizontalAlignment = side, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (context.group && !row.mine && row.first) {
            BasicText(message.senderName, style = style(look.pair.tintText, 13, FontWeight.SemiBold), maxLines = 1,
                overflow = TextOverflow.Ellipsis)
        }
        // It lies on the pale ground, so the quote takes the colours of another's.
        message.reply?.let { QuoteBox(it, false, context.me, context.asks.quote) }
        if (art == Art.Gone) {
            BasicText(words.stickers.removed, style = style(look.pair.muted, 15).copy(fontStyle = FontStyle.Italic))
        } else {
            val pack = if (!isCustomSticker(code) || message.state != null) Modifier else Modifier
                .combinedClickable(role = Role.Button, onLongClick = { context.asks.menu(message) },
                    onDoubleClick = { context.asks.heart(message) }) { context.pack(code) }
                .semantics { contentDescription = words.stickers.viewPack }
            StickerPicture(art, IN_MESSAGE, pack)
        }
        if (row.last || message.state != null) {
            Row(Modifier.clearAndSetSemantics {}, verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                if (message.state == null) BasicText(clock(message.createdAt, context.zone), style = style(look.pair.muted, 12))
                else Icon(look.colour(look.pair.muted), *CLOCK, size = 14.dp)
                if (tick != null) Icon(look.colour(look.pair.muted), *(if (tick == Tick.SENT) CHECK else CHECKS), size = 14.dp)
            }
        }
    }
}

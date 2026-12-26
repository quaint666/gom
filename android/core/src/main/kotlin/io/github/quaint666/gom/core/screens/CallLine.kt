package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.chats.CallLine
import io.github.quaint666.gom.core.chats.callLength
import io.github.quaint666.gom.core.chats.callTitle
import io.github.quaint666.gom.core.chats.missedBy
import io.github.quaint666.gom.core.thread.Call
import io.github.quaint666.gom.core.thread.ThreadMessage
import io.github.quaint666.gom.core.thread.clock
import io.github.quaint666.gom.shared.Colours

private val VIDEO = arrayOf("M4 7h11v10H4z", "M15 11l5-3v8l-5-3")

/**
 * A call's line (`chat/messages.tsx`, `callCard`): a card on the side of whoever called, worded for the reader; a missed one in
 * red, with the way to call back for the one who missed it (CAL-7).
 */
@Composable
internal fun CallCard(message: ThreadMessage, call: Call, context: RowsContext) {
    val words = LocalWords.current
    val look = LocalLook.current
    val line = CallLine(call.callerId, call.outcome, call.video, call.seconds)
    val mine = call.callerId == context.me
    val missed = missedBy(context.me, line)
    val shape = RoundedCornerShape(16.dp)
    Box(Modifier.fillMaxWidth().padding(vertical = 4.dp), contentAlignment = if (mine) Alignment.CenterEnd else Alignment.CenterStart) {
        Row(
            Modifier.widthIn(min = 200.dp, max = 320.dp).clip(shape).background(look.colour(if (mine) look.pair.out else look.pair.surface))
                .border(1.dp, look.colour(if (mine) look.pair.out else look.pair.border), shape)
                .padding(start = 8.dp, end = 14.dp, top = 8.dp, bottom = 8.dp).semantics(mergeDescendants = true) {},
            horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.size(40.dp).clip(CircleShape).background(look.colour(if (missed) Colours.errBg else look.pair.tint)),
                contentAlignment = Alignment.Center) {
                val tint = look.colour(if (missed) Colours.errText else look.pair.tintText)
                if (call.video) Icon(tint, *VIDEO) else Icon(tint, PHONE)
            }
            Column {
                // A missed one is never your own: it lies on the surface, where red can be read.
                val ink = if (mine) Colours.onBtn else if (missed) Colours.errText else look.pair.text
                BasicText(callTitle(line, context.me, words), style = style(ink, 15, FontWeight.SemiBold))
                val time = clock(call.startedAt ?: message.createdAt, context.zone)
                val length = if (call.outcome == "completed") "${callLength(call.seconds)} · " else ""
                val way = if (mine) words.calls.outgoing else words.calls.incoming
                BasicText("$way · $length$time", style = style(if (mine) Colours.glass else look.pair.muted, 13))
                val back = context.callBack
                // Only a missed call offers to call back, and only to the one who missed it.
                if (back != null && missed) LinkWords(words.calls.callBack, strong = true) { back(call.video) }
            }
        }
    }
}

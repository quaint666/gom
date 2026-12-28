package io.github.quaint666.gom.core.screens

import androidx.compose.animation.core.StartOffset
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.thread.TypingPace
import io.github.quaint666.gom.core.thread.typingText
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.drop

/** Who is typing, over the room kept under the newest message, so that showing it moves nothing (MSG-22). */
@Composable
fun TypingLine(open: OpenThread, direct: Boolean, modifier: Modifier) {
    val words = LocalWords.current
    val look = LocalLook.current
    val typers = open.typers
    LaunchedEffect(typers) {
        val next = typers.minOfOrNull { it.until } ?: return@LaunchedEffect
        delay((next - System.currentTimeMillis()).coerceAtLeast(0) + 1)
        open.stopTyping(System.currentTimeMillis())
    }
    // Nothing of another's typing is shown to someone who hides their own (MSG-20).
    val text = typingText(typers.takeIf { open.reads.enabled }.orEmpty(), direct, words) ?: return
    Row(
        modifier.padding(start = 8.dp, end = 80.dp, bottom = 2.dp).clip(RoundedCornerShape(8.dp)).background(look.colour(look.pair.bg))
            .padding(horizontal = 8.dp, vertical = 2.dp).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
        horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        TypingDots()
        BasicText(text, style = style(look.pair.muted, 13), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** How long one rise of a dot takes, and how far behind the one before each starts (`50-motion.css`). */
private const val BEAT = 1200
private const val LAG = 150

/** Three dots that rise in turn; they sit still where the phone asks for less motion, as Compose then runs none. */
@Composable
private fun TypingDots() {
    val look = LocalLook.current
    val beat = rememberInfiniteTransition(label = "typing")
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        repeat(3) { n ->
            val up by beat.animateFloat(0f, 0f, infiniteRepeatable(keyframes {
                durationMillis = BEAT
                0f at 0
                1f at BEAT * 3 / 10
                0f at BEAT * 6 / 10
            }, initialStartOffset = StartOffset(n * LAG)), label = "dot")
            Box(Modifier.size(6.dp).graphicsLayer { translationY = -3.dp.toPx() * up; alpha = 0.35f + 0.65f * up }
                .clip(CircleShape).background(look.colour(look.pair.muted)))
        }
    }
}

/** Calls [say] as this person writes a new message in [writing], at most every few seconds, while [allowed] (MSG-22). */
@Composable
fun SayTyping(writing: Writing, chat: String, allowed: Boolean, say: () -> Unit) {
    val may by rememberUpdatedState(allowed)
    val tell by rememberUpdatedState(say)
    val pace = remember(chat) { TypingPace(System::currentTimeMillis) }
    LaunchedEffect(writing) {
        // What was already in the field says nothing: only what is written from now on.
        snapshotFlow { writing.draft.text.toString() }.drop(1).collect { text ->
            if (may && writing.editing == null && text.isNotBlank() && pace.due()) tell()
        }
    }
}

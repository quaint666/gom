package io.github.quaint666.gom.core.screens

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

/** How far a list is pulled before letting go fetches it again. */
private val ENOUGH = 72.dp
/** The finger moves this much for each step of the circle. */
private const val DRAG = 0.5f
/** The circle turns at least this long, so that a quick answer is still seen (MSG-64). */
const val PULL_SHOWN_MS = 500L

/** The test tag of the circle. */
const val PULL_CIRCLE = "pull-circle"

/**
 * [content], a list that scrolls: pulled down from its top and let go, it is fetched again (MSG-64). A circle with no words follows
 * the pull and turns while [refreshing]. [label] names the same act in TalkBack's menu, for who cannot pull.
 */
@Composable
fun PullDown(refreshing: Boolean, refresh: () -> Unit, label: String, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val enough = with(LocalDensity.current) { ENOUGH.toPx() }
    val pulled = remember { mutableFloatStateOf(0f) }
    var asked by remember { mutableIntStateOf(0) }
    var held by remember { mutableStateOf(false) }
    LaunchedEffect(asked) {
        if (asked == 0) return@LaunchedEffect
        held = true
        delay(PULL_SHOWN_MS)
        held = false
    }
    val latest by rememberUpdatedState({ asked++; refresh() })
    val felt by rememberUpdatedState(LocalHapticFeedback.current)
    val pull = remember(enough) {
        object : NestedScrollConnection {
            var distance by pulled
            /** This finger has already moved the list, so it is scrolling and does not pull. */
            private var scrolled = false

            // Pushing back up takes the circle back before the list moves.
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (source != NestedScrollSource.UserInput || available.y >= 0 || distance <= 0) return Offset.Zero
                val taken = maxOf(available.y, -distance / DRAG)
                distance = maxOf(0f, distance + taken * DRAG)
                return Offset(0f, taken)
            }

            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                if (source != NestedScrollSource.UserInput) return Offset.Zero
                if (consumed.y != 0f && distance == 0f) scrolled = true
                if (available.y <= 0 || scrolled) return Offset.Zero
                val was = distance
                distance = minOf(enough * 1.5f, distance + available.y * DRAG)
                // A tick where letting go would now fetch.
                if (was < enough && distance >= enough) felt.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate)
                return Offset(0f, available.y)
            }

            override suspend fun onPreFling(available: Velocity): Velocity {
                val far = distance >= enough
                distance = 0f
                scrolled = false
                if (far) latest()
                return Velocity.Zero
            }
        }
    }
    Box(
        modifier.nestedScroll(pull).semantics { customActions = listOf(CustomAccessibilityAction(label) { latest(); true }) },
    ) {
        content()
        val turning = refreshing || held
        if (turning || pulled.floatValue > 0) Circle(turning, pulled.floatValue / enough, Modifier.align(Alignment.TopCenter))
    }
}

@Composable
private fun Circle(turning: Boolean, pulled: Float, modifier: Modifier) {
    val look = LocalLook.current
    val spin = if (turning) {
        val angle by rememberInfiniteTransition(label = "pull").animateFloat(
            0f, 360f, infiniteRepeatable(tween(800, easing = LinearEasing), RepeatMode.Restart), label = "turn",
        )
        angle
    } else {
        pulled * 270f
    }
    val tint = look.colour(look.pair.link)
    Box(
        modifier.offset { IntOffset(0, (minOf(1f, if (turning) 1f else pulled) * 24.dp.toPx()).toInt()) }.testTag(PULL_CIRCLE)
            .shadow(4.dp, CircleShape).clip(CircleShape).background(look.colour(look.pair.surface)).padding(8.dp),
    ) {
        Canvas(Modifier.size(20.dp)) {
            // The ring closes as the pull nears enough: a whole ring means letting go fetches.
            val sweep = if (turning) 270f else 360f * minOf(1f, pulled)
            drawArc(tint, startAngle = spin - 90, sweepAngle = sweep, useCenter = false, style = Stroke(width = 2.5.dp.toPx(), cap = StrokeCap.Round))
        }
    }
}

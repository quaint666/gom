package io.github.quaint666.gom.core.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp

/** As long as the pages' (Scripts/motion.ts). */
private const val UNFOLD_MS = 150

/**
 * What opens in place: it rises a little as it fades in, and leaves the same way backwards (UX-43). With the phone's animations
 * off, Compose does both at once.
 */
@Composable
internal fun Unfold(open: Boolean, content: @Composable () -> Unit) {
    val rise = with(LocalDensity.current) { 6.dp.roundToPx() }
    AnimatedVisibility(open,
        enter = fadeIn(tween(UNFOLD_MS)) + slideInVertically(tween(UNFOLD_MS)) { rise },
        exit = fadeOut(tween(UNFOLD_MS)) + slideOutVertically(tween(UNFOLD_MS)) { rise },
    ) { Column { content() } }
}

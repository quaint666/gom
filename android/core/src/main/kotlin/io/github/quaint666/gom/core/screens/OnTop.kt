package io.github.quaint666.gom.core.screens

import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.lifecycle.compose.LifecycleResumeEffect
import io.github.quaint666.gom.core.Gom

/**
 * Whether this window is the one on top. A window with a bubble open over it is not paused, so being resumed does not say this;
 * each activity provides it from Android's word.
 */
val LocalOnTop = compositionLocalOf { true }

/** Says that [chat] is looked at while this window is in front and on top (NOT-9). */
@Composable
internal fun Watches(gom: Gom, chat: String?) {
    val window = remember { Any() }
    val onTop = LocalOnTop.current
    LifecycleResumeEffect(chat, onTop) {
        if (onTop) gom.watching.look(window, chat) else gom.watching.away(window)
        onPauseOrDispose { gom.watching.away(window) }
    }
}

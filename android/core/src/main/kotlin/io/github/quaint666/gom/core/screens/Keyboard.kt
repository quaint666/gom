package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalFocusManager

/** A press that nothing under it takes, on an empty part of a screen, closes the keyboard (UX-20). */
@Composable
internal fun Modifier.emptyPressClosesKeyboard(): Modifier {
    val focus = LocalFocusManager.current
    return pointerInput(focus) { detectTapGestures { focus.clearFocus() } }
}

/** Any press in here closes the keyboard, also one that something takes (a message); a drag does not (UX-20). */
@Composable
internal fun Modifier.anyPressClosesKeyboard(): Modifier {
    val focus = LocalFocusManager.current
    return pointerInput(focus) {
        awaitEachGesture {
            awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            // Looked at before those under it, and nothing is taken, so they still hear the press.
            if (waitForUpOrCancellation(PointerEventPass.Initial) != null) focus.clearFocus()
        }
    }
}

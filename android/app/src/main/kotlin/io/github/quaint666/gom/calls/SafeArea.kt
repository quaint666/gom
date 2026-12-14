package io.github.quaint666.gom.calls

import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.statusBarsIgnoringVisibility
import androidx.compose.foundation.layout.union
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection

/**
 * What a call screen keeps clear of Android's bars and the camera cutout, on the given [sides]. The numbers are read here, as the screen
 * is composed: Compose's own insets paddings read them as the screen is measured, and on Android 16 they were then not measured again
 * when the bars went or came back with the sideways view, leaving the upright screen under them. [underStatusBar]: the status bar's
 * height is kept clear also while the app asks for it to be away.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun safeArea(sides: WindowInsetsSides = WindowInsetsSides.Horizontal + WindowInsetsSides.Vertical,
    underStatusBar: Boolean = false): PaddingValues {
    val density = LocalDensity.current
    val direction = LocalLayoutDirection.current
    val drawing = WindowInsets.safeDrawing
    val safe = (if (underStatusBar) drawing.union(WindowInsets.statusBarsIgnoringVisibility) else drawing).only(sides)
    return with(density) {
        PaddingValues.Absolute(safe.getLeft(density, direction).toDp(), safe.getTop(density).toDp(),
            safe.getRight(density, direction).toDp(), safe.getBottom(density).toDp())
    }
}

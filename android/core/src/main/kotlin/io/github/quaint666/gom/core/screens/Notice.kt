package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

/** As long as the pages' (Scripts/view/notice.tsx). */
internal const val NOTICE_MS = 4000L

/** Says a sentence at the foot of the screen. */
internal val LocalNotice = staticCompositionLocalOf<(String) -> Unit> { {} }

/** The sentence itself, gone by itself (UX-40). */
@Composable
internal fun Notice(said: String, modifier: Modifier, gone: () -> Unit) {
    val look = LocalLook.current
    val done by rememberUpdatedState(gone)
    LaunchedEffect(said) {
        delay(NOTICE_MS)
        done()
    }
    Box(modifier.padding(12.dp).fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(look.colour(look.pair.text))
        .padding(horizontal = 16.dp, vertical = 12.dp).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }) {
        BasicText(said, style = style(look.pair.surface, 14))
    }
}

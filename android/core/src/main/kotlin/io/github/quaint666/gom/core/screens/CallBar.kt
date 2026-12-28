package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.calls.PhoneCalls
import io.github.quaint666.gom.core.calls.ShrunkCall
import io.github.quaint666.gom.core.chats.callLength
import io.github.quaint666.gom.shared.Colours
import kotlinx.coroutines.delay

/** A handset, as the pages' (`view/icons.tsx`), and a microphone crossed out. */
internal const val PHONE = "M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1 -2 2A16 16 0 0 1 3 6a2 2 0 0 1 2 -2z"
private val MIC_OFF = arrayOf("M12 3a3 3 0 0 0 -3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0 -3 -3z", "M5 11a7 7 0 0 0 14 0", "M12 18v3", "M3 3l18 18")

/** [content] with the bar of a shrunk call above it, on every screen (CAL-35, CAL-40). */
@Composable
internal fun WithCallBar(calls: PhoneCalls, content: @Composable () -> Unit) {
    val call by remember(calls) { calls.shrunk }.collectAsState(null)
    Column(Modifier.fillMaxSize()) {
        call?.let { CallBar(it, calls::back) }
        // The bar stands under the status bar, so the screen below leaves no room for that a second time.
        Box(Modifier.weight(1f).fillMaxWidth().then(if (call == null) Modifier else Modifier.consumeWindowInsets(WindowInsets.statusBars))) {
            content()
        }
    }
}

/** Who the call is with, how long it has gone on, your microphone when off, and the way back: one tap anywhere on it. */
@Composable
private fun CallBar(call: ShrunkCall, back: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val seconds by produceState(0L, call.connectedAt) {
        val from = call.connectedAt ?: return@produceState
        while (true) {
            value = ((System.currentTimeMillis() - from) / 1000).coerceAtLeast(0)
            delay(1_000)
        }
    }
    Row(
        Modifier.fillMaxWidth().background(look.colour(look.pair.btn)).statusBarsPadding().clickable(role = Role.Button, onClick = back)
            .heightIn(min = 48.dp).padding(horizontal = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        val time = if (call.connectedAt == null) words.calls.calling else callLength(seconds)
        BasicText("${call.name} · $time", Modifier.weight(1f), style = style(Colours.onBtn, 14, FontWeight.SemiBold), maxLines = 1,
            overflow = TextOverflow.Ellipsis)
        if (call.muted) Box(Modifier.semantics { contentDescription = words.calls.mute }) {
            Icon(look.colour(Colours.onBtn), *MIC_OFF, size = 20.dp)
        }
        BasicText(words.calls.returnToCall, style = style(Colours.onBtn, 14, FontWeight.SemiBold))
    }
}

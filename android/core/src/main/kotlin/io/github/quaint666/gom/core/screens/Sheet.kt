package io.github.quaint666.gom.core.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.shared.Colours
import io.github.quaint666.gom.shared.Tone

// A menu as the phone shows one (`.menu`), and what stands in it: the chat list's and a message's.

/** As the pages' `.scrim` and `.menu` (50-motion.css). */
private const val SHADE_MS = 150
private const val RISE_MS = 200

/**
 * A sheet at the foot, over a shade, named [title] for TalkBack. A press outside it or Back closes it. It rises a little as
 * the shade fades in, unless [rises] is false: the menu of a held message is there at once (UX-29).
 */
@Composable
fun Sheet(title: String, close: () -> Unit, rises: Boolean = true, content: @Composable ColumnScope.() -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    BackHandler { close() }
    Box(Modifier.fillMaxSize()) {
        // The shade: a press on it closes, and TalkBack finds it by its name.
        Box(Modifier.fillMaxSize().comesIn(rises, SHADE_MS).background(look.colour(Colours.scrim))
            .clickable(remember { MutableInteractionSource() }, indication = null, onClickLabel = words.common.close, onClick = close)
            .semantics { contentDescription = words.common.close })
        Column(
            Modifier.align(Alignment.BottomCenter).fillMaxWidth().comesIn(rises, RISE_MS, from = 24.dp).clip(RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp))
                .background(look.colour(look.pair.surface)).clickable(remember { MutableInteractionSource() }, indication = null) {}
                .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom + WindowInsetsSides.Horizontal))
                .verticalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 8.dp).semantics { paneTitle = title },
        ) {
            Box(Modifier.align(Alignment.CenterHorizontally).padding(bottom = 8.dp).size(width = 32.dp, height = 4.dp).clip(RoundedCornerShape(2.dp))
                .background(look.colour(look.pair.border)))
            content()
        }
    }
}

/** What a menu asks before something that cannot be taken back (UX-10). */
@Composable
internal fun Question(question: String, note: String?, yes: String, no: String, close: () -> Unit, confirmed: () -> Unit) {
    Column(Modifier.padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        BasicText(question, style = style(LocalLook.current.pair.text, 16, FontWeight.SemiBold))
        note?.let { Hint(it) }
        DangerButton(yes, solid = true, act = confirmed)
        Button(no, secondary = true, act = close)
    }
}

@Composable
internal fun Divider() {
    val look = LocalLook.current
    Box(Modifier.fillMaxWidth().padding(vertical = 4.dp).heightIn(min = 1.dp).background(look.colour(look.pair.border)))
}

/** A choice with no icon, its action given in place. */
@Composable
internal fun Choice(label: String, act: () -> Unit) = Choice(label, null, null, act)

@Composable
internal fun Choice(label: String, icon: Array<out String>? = null, danger: Tone? = null, act: () -> Unit) {
    val look = LocalLook.current
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button, onClick = act)
        .padding(horizontal = 8.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
        // The picture is only for the eye: the words beside it say what the row does.
        icon?.let { Icon(look.colour(danger ?: look.pair.link), *it) }
        BasicText(label, style = style(danger ?: look.pair.text, 16))
    }
}

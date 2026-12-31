package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Terms
import io.github.quaint666.gom.shared.Colours

/** A box to tick, with its sentence; the whole row ticks it. */
@Composable
internal fun Tick(sentence: String, ticked: Boolean, picture: (@Composable () -> Unit)? = null, set: (Boolean) -> Unit) {
    val look = LocalLook.current
    val shape = RoundedCornerShape(5.dp)
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(value = ticked, role = Role.Checkbox, onValueChange = set).padding(vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        // Beside a picture the words stand level with it; a long sentence alone starts level with the box.
        verticalAlignment = if (picture == null) Alignment.Top else Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(22.dp).clip(shape).background(look.colour(if (ticked) look.pair.btn else look.pair.surface))
                .border(1.5.dp, look.colour(if (ticked) look.pair.btn else look.pair.edge), shape),
            contentAlignment = Alignment.Center,
        ) { if (ticked) Icon(look.colour(Colours.onBtn), "M5 12.5l4.5 4.5L19 7.5", size = 16.dp) }
        picture?.invoke()
        BasicText(sentence, style = style(look.pair.text, 14))
    }
}

/** One setting on or off, as the pages' switch: the words first, the whole row turns it. */
@Composable
internal fun Toggle(sentence: String, on: Boolean, set: (Boolean) -> Unit) {
    val look = LocalLook.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).toggleable(value = on, role = Role.Switch, onValueChange = set).padding(vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        BasicText(sentence, Modifier.weight(1f), style = style(look.pair.text, 16))
        Box(
            Modifier.size(width = 48.dp, height = 28.dp).clip(CircleShape).background(look.colour(if (on) look.pair.btn else look.pair.edge)).padding(3.dp),
            contentAlignment = if (on) Alignment.CenterEnd else Alignment.CenterStart,
        ) {
            Box(Modifier.size(22.dp).clip(CircleShape).background(look.colour(Colours.onBtn)), contentAlignment = Alignment.Center) {
                if (on) Icon(look.colour(look.pair.btn), "M5 12.5l4.5 4.5L19 7.5", size = 16.dp)
            }
        }
    }
}

/**
 * The two ticks asked at joining and of those already here: the terms (with the age), and data leaving Vietnam (TRM-1). The words
 * are the server's, those of the version they are accepted as (PLT-36, TRM-5).
 */
@Composable
fun AcceptTicks(
    terms: Terms, both: Pair<Boolean, Boolean>, set: (Pair<Boolean, Boolean>) -> Unit, read: (() -> Unit)? = null,
) {
    val said = terms.words[LocalLanguage.current].orEmpty()
    Tick(said["agree"].orEmpty(), both.first) { set(it to both.second) }
    if (read != null) LinkWords(said["read"].orEmpty(), act = read)
    Tick(said["transfer"].orEmpty(), both.second) { set(both.first to it) }
}

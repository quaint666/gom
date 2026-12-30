package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.shared.Colours

/**
 * A button only as wide as its words (`.btn.small`): [primary] filled, else outlined. [named] says more than the words to a screen
 * reader where several rows carry the same ones.
 */
@Composable
internal fun SmallButton(label: String, modifier: Modifier = Modifier, primary: Boolean = false, named: String? = null, act: () -> Unit) {
    val look = LocalLook.current
    val shape = RoundedCornerShape(8.dp)
    Box(
        modifier.heightIn(min = 44.dp).clip(shape).background(look.colour(if (primary) look.pair.btn else look.pair.surface))
            .border(1.dp, look.colour(if (primary) look.pair.btn else look.pair.border), shape)
            .clickable(role = Role.Button, onClick = act).padding(horizontal = 12.dp)
            .then(if (named == null) Modifier else Modifier.semantics { contentDescription = named }),
        contentAlignment = Alignment.Center,
    ) {
        // Where it is named, the name alone is read.
        BasicText(label, if (named == null) Modifier else Modifier.clearAndSetSemantics {},
            style = style(if (primary) Colours.onBtn else look.pair.text, 14, FontWeight.SemiBold))
    }
}

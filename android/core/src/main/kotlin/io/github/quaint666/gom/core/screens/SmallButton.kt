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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

/** A button only as wide as its words (`.btn.secondary.small`). */
@Composable
internal fun SmallButton(label: String, act: () -> Unit) {
    val look = LocalLook.current
    val shape = RoundedCornerShape(8.dp)
    Box(
        Modifier.heightIn(min = 44.dp).clip(shape).background(look.colour(look.pair.surface)).border(1.dp, look.colour(look.pair.border), shape)
            .clickable(role = Role.Button, onClick = act).padding(horizontal = 12.dp),
        contentAlignment = Alignment.Center,
    ) { BasicText(label, style = style(look.pair.text, 14, FontWeight.SemiBold)) }
}

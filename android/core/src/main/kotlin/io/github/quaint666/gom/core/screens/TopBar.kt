package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

/** The bar at the top of a screen, as the pages draw theirs: a line in the pair's colour over it and a hairline under it. */
@Composable
internal fun Modifier.topBar(): Modifier {
    val look = LocalLook.current
    val over = look.colour(look.pair.btn)
    val under = look.colour(look.pair.border)
    return fillMaxWidth().heightIn(min = 62.dp).background(look.colour(look.pair.surface)).drawBehind {
        drawRect(over, size = Size(size.width, 3.dp.toPx()))
        drawRect(under, topLeft = Offset(0f, size.height - 1.dp.toPx()), size = Size(size.width, 1.dp.toPx()))
    }
}

/** A screen's name in its bar. */
@Composable
internal fun barTitle(): TextStyle = style(LocalLook.current.pair.text, 17, FontWeight.SemiBold)

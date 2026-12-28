package io.github.quaint666.gom.core.screens

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** The web's curve for what comes in (`--ease`, `Styles/50-motion.css`). */
private val EASE = CubicBezierEasing(0.2f, 0.7f, 0.2f, 1f)

/**
 * Comes in once, where [play] says so when first drawn: from [from] lower and from [small] of its size, clear at first. A phone
 * with animations off shows it at once (Compose scales the time to nothing).
 */
@Composable
internal fun Modifier.comesIn(play: Boolean, millis: Int, from: Dp = 0.dp, small: Float = 1f): Modifier {
    val first = remember { play }
    if (!first) return this
    val at = remember { Animatable(0f) }
    LaunchedEffect(Unit) { at.animateTo(1f, tween(millis, easing = EASE)) }
    return graphicsLayer {
        alpha = at.value
        translationY = (1f - at.value) * from.toPx()
        scaleX = small + (1f - small) * at.value
        scaleY = scaleX
    }
}

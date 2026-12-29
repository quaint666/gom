package io.github.quaint666.gom.shared

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.IndicationNodeFactory
import androidx.compose.foundation.interaction.FocusInteraction
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.PressInteraction
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.node.DelegatableNode
import androidx.compose.ui.node.DrawModifierNode
import androidx.compose.ui.node.invalidateDraw
import kotlinx.coroutines.launch

/** How strong the tint is under a finger, as the pages' `--press` is over what it lies on. */
private const val TINT = .12f
private const val IN_MS = 60
private const val OUT_MS = 150

/**
 * What a press looks like, everywhere in the app (UX-28): a soft tint of [colour] that comes and goes quickly. Without it
 * Compose draws its debugging default, a dark box.
 * The focus of a keyboard is tinted the same. A phone with animations off shows both at once.
 */
data class Press(private val colour: Color) : IndicationNodeFactory {
    override fun create(interactionSource: InteractionSource): DelegatableNode = Node(interactionSource, colour)

    private class Node(private val source: InteractionSource, private val colour: Color) : Modifier.Node(), DrawModifierNode {
        private val held = Animatable(0f)
        private var focused = false

        override fun onAttach() {
            coroutineScope.launch {
                var pressed = 0
                source.interactions.collect { what ->
                    when (what) {
                        is PressInteraction.Press -> pressed++
                        is PressInteraction.Release, is PressInteraction.Cancel -> pressed--
                        is FocusInteraction.Focus -> focused = true
                        is FocusInteraction.Unfocus -> focused = false
                    }
                    val on = pressed > 0 || focused
                    launch { held.animateTo(if (on) 1f else 0f, tween(if (on) IN_MS else OUT_MS)) { invalidateDraw() } }
                }
            }
        }

        override fun ContentDrawScope.draw() {
            drawContent()
            if (held.value > 0f) drawRect(colour, alpha = TINT * held.value)
        }
    }
}
